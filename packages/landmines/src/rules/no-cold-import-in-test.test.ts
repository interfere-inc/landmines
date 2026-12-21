import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Linter } from "eslint";
import type { ESLint } from "eslint";
import { afterAll, expect, test } from "vitest";
import { noColdImportInTest } from "./no-cold-import-in-test";
import { lintBatch, ruleConfiguration } from "./rule.test-utils";

const directory = mkdtempSync(join(tmpdir(), "no-cold-import-in-test-"));

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const linter = new Linter();

const config: Linter.Config = {
  files: ["**/*.{js,ts}"],
  languageOptions: { ecmaVersion: "latest", sourceType: "module" },
  plugins: {
    testing: {
      rules: { cold: noColdImportInTest },
    } as unknown as ESLint.Plugin,
  },
  rules: { "testing/cold": "error" },
};

function messages(code: string, filename = "fixture.js") {
  return linter
    .verify(code, config, { filename })
    .map(({ messageId }) => messageId);
}

test.each([
  'test("x", async () => { await import("./instrumentation.js"); });',
  'test.each([1])("x", async () => { await Promise.all([1].map(async () => import("./server.js"))); });',
  'it("x", async () => { await import(`./client.js`); });',
  'async function load() { vi.resetModules(); return import("./instrumentation.js"); } test("x", async () => { await load(); });',
  'const load = async () => import("./instrumentation.js"); test("x", async () => { await load(); });',
  'async function boot() { return import("./a.js"); } async function load() { return boot(); } test("x", async () => { await load(); });',
  'test("x", async () => { await load(); }); async function load() { return import("./a.js"); }',
  'describe("d", () => { test("x", async () => { await import("./a.js"); }); });',
])("reports a cold dynamic import only a test reaches: %s", (code) => {
  expect(messages(code)).toStrictEqual(["cold"]);
});

test.each([
  'beforeAll(async () => { await import("./instrumentation.js"); }); test("x", async () => { await import("./instrumentation.js"); });',
  'describe("d", () => { beforeAll(async () => { await import("./a.js"); }); test("x", async () => { await import("./a.js"); }); });',
  'test.beforeAll(async () => { await import("./a.js"); }); test("x", async () => { await import("./a.js"); });',
  'beforeEach(async () => { await import("./a.js"); }); test("x", () => { expect(1).toBe(1); });',
  'afterEach(async () => { await import("./a.js"); });',
  'test("x", async () => { onTestFinished(async () => { await import("./a.js"); }); });',
])(
  "reports the first cold import a hook makes directly, under its own message: %s",
  (code) => {
    expect(messages(code)).toStrictEqual(["coldHook"]);
  },
);

test("reports a hook's own cold import and a different one a test reaches", () => {
  const code =
    'beforeAll(async () => { await import("./b.js"); }); test("x", async () => { await import("./a.js"); });';

  expect(messages(code)).toStrictEqual(["coldHook", "cold"]);
});

test.each([
  'await import("./instrumentation.js"); test("x", async () => { await import("./instrumentation.js"); });',
  'import { register } from "./instrumentation.js"; test("x", async () => { await import("./instrumentation.js"); });',
  'import "./instrumentation"; test("x", async () => { await import("./instrumentation.js"); });',
  'async function load() { vi.resetModules(); return import("./a.js"); } beforeAll(async () => { await load(); }); test("x", async () => { await load(); });',
  'async function load() { return import("./a.js"); } await load(); test("x", async () => { await load(); });',
  'test("x", async ({ name }) => { await import(name); });',
  'async function load() { return import("./a.js"); } export const loaded = load;',
])("allows warm, hook and non-test imports: %s", (code) => {
  expect(messages(code)).toStrictEqual([]);
});

test.each([
  'router.beforeEach(async () => { await import("./auth.js"); });',
  'router.afterEach(async () => { await import("./auth.js"); });',
  'router.beforeAll(async () => { await import("./auth.js"); });',
  'api.extend(async () => { await import("./auth.js"); });',
])("allows a hook name on a non-test object in production: %s", (code) => {
  expect(messages(code, "src/router.ts")).toStrictEqual([]);
});

test.each([
  [
    "src/router.ts",
    'test.beforeEach(async () => { await import("./a.js"); });',
  ],
  [
    "src/page.test.ts",
    'base.extend("page", async () => { await import("./a.js"); });',
  ],
  [
    "e2e/fixtures.ts",
    'base.extend("page", async () => { await import("./a.js"); });',
  ],
])("reports a test API or test support hook in %s: %s", (filename, code) => {
  expect(messages(code, filename)).toStrictEqual(["coldHook"]);
});

test("enforces the exact allowlisted count", () => {
  const code = 'test("x", async () => { await import("./a.js"); });';

  const options = {
    ...config,
    rules: { "testing/cold": ["error", { allow: { "fixture.js": 1 } }] },
  } satisfies Linter.Config;

  expect(
    linter.verify(code, options, { filename: "fixture.js" }),
  ).toStrictEqual([]);

  expect(
    linter
      .verify("", options, { filename: "fixture.js" })
      .map(({ messageId }) => messageId),
  ).toStrictEqual(["stale"]);
});

const configuration = ruleConfiguration(
  directory,
  "testing/no-cold-import-in-test",
);

test.each(
  lintBatch(
    [
      'import type { Data } from "./a.js"; test("x", async () => { await import("./a.js"); });',
      'import { type Data } from "./a.js"; test("x", async () => { await import("./a.js"); });',
      'import { type Data, type Row } from "./a.js"; test("x", async () => { await import("./a.js"); });',
    ],
    false,
    "testing",
    configuration,
    "fixture.test.ts",
  ),
)(
  "reports a load that only an erased type import precedes: %s",
  (_, result) => {
    expect(result.status).toBe(1);
    expect(result.output).toContain("no-cold-import-in-test");
  },
);

test.each(
  lintBatch(
    [
      'import { type Data, load } from "./a.js"; test("x", async () => { await import("./a.js"); });',
      'import "./a.js"; test("x", async () => { await import("./a.js"); });',
    ],
    false,
    "testing",
    configuration,
    "fixture.test.ts",
  ),
)("keeps a type import that also loads a value warm: %s", (_, result) => {
  expect(result.status).toBe(0);
});
