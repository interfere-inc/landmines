import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";

import { lint, lintBatch, ruleConfiguration } from "./rule.test-utils";

const directory = mkdtempSync(join(tmpdir(), "workerd-optimizer-"));
const rule = "testing/require-workerd-optimizer";
const config = ruleConfiguration(directory, rule, {
  presets: [{ from: "./shared", name: "includes" }],
  factories: [{ from: "./shared", name: "workerProject" }],
  exemptProjects: ["small"],
});

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const imports = `
import { cloudflareTest as worker } from "@cloudflare/vitest-plugin";
import { defineProject } from "vitest/config";
import { includes as shared, workerProject as project } from "./shared";
`;
const plugins = "plugins: [worker({ remoteBindings: false })]";
const bare = `{ ${plugins}, test: { include: ["**/*.native.test.ts"] } }`;
const raw = `${imports} export const native = defineProject(${bare});`;

function optimized(options: string) {
  return `${imports} export default defineProject({
    ${plugins}, test: { deps: { optimizer: { ssr: { ${options} } } } }
  });`;
}

test.each(
  lintBatch(
    [
      raw,
      optimized('enabled: true, include: ["validation-lib"]'),
      optimized("enabled: true, include: []"),
      `${imports} export default { ${plugins}, test: { name: 'small-extra' } };`,
      `${imports} export default { ${plugins}, test: { name: 'native' }, note: 'small' };`,
      optimized("include: [...shared], enabled: false"),
      optimized("include: [...shared]"),
      optimized("enabled: true, include: [...shared], include: []"),
      optimized("enabled: true, include: [shared]"),
      optimized("enabled: true, include: [...shared]").replace(
        'from "./shared"',
        'from "./other"',
      ),
      `${imports} export default { ${plugins}, test: { include: [...shared] } };`,
      `${imports} export default { test: { projects: [${bare}, project(${bare})] } };`,
      `${imports} export function test(project) { return project(${bare}); }`,
      `import * as cf from "@cloudflare/vitest-plugin"; export default { plugins: [cf.cloudflareTest({})], test: {} };`,
    ],
    false,
    "testing",
    config,
    "vitest.worker.config.ts",
  ),
)("reports a missing shared optimizer in %s", (_, result) => {
  expect(result.status).toBe(1);
  expect(result.output).toContain("landmines(require-workerd-optimizer)");
  expect(result.output).toContain("optimizer.ssr.include");
});

test.each(
  lintBatch(
    [
      optimized("enabled: true, include: [...shared, 'extra']"),
      optimized("enabled: true, include: shared"),
      optimized("enabled: true, include: [...shared] as const"),
      optimized("enabled: true, include: [...shared]").replace(
        "plugins: [worker({ remoteBindings: false })]",
        "plugins: [worker({})] as const",
      ),
      optimized("enabled: true, include: [...policy.includes]").replace(
        "import { includes as shared, workerProject as project }",
        "import * as policy",
      ),
      `${imports} export const native = project({ ...base, ${plugins}, test: {} });`,
      `${imports} export default project(${bare});`,
      `${imports} export default { ${plugins}, test: { name: "small" } };`,
      `${imports} export default { ${plugins}, test: { deps: { optimizer: { ssr: { enabled: true } } } }, ssr: { optimizeDeps: { include: [...shared] } } };`,
      `${imports} export function test(worker) { return defineProject(${bare}); }`,
      raw.replace("@cloudflare/vitest-plugin", "unrelated-plugin"),
      `${imports} export default { test: { name: 'native' } };`,
      'import { cloudflareTest } from "@cloudflare/vitest-plugin"; cloudflareTest({});',
    ],
    false,
    "testing",
    config,
    "vitest.config.ts",
  ),
)(
  "allows shared policy, measured exemptions and unrelated objects in %s",
  (_, result) => {
    expect(result.status).toBe(0);
  },
);

test("does not impose a repository-specific preset by default", () => {
  expect(lint(raw, false, rule).status).toBe(0);
});

test("a compliant sibling cannot cover a raw project", () => {
  const { output, status } = lint(
    `${imports} export default { test: { projects: [project(${bare}), ${bare}] } };`,
    false,
    "testing",
    config,
    "vitest.config.ts",
  );
  expect(status).toBe(1);
  expect(output).toContain("1 error");
});
