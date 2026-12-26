import { mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Linter } from "eslint";
import type { ESLint } from "eslint";
import { afterAll, expect, test } from "vitest";
import { noColdImportInTest } from "./no-cold-import-in-test";
import { lintBatch, ruleConfiguration } from "./rule.test-utils";

const directory = mkdtempSync(join(tmpdir(), "no-cold-import-in-test-"));

const modules = realpathSync(
  mkdtempSync(join(tmpdir(), "no-cold-import-in-test-modules-")),
);

afterAll(() => {
  rmSync(directory, { recursive: true, force: true });
  rmSync(modules, { recursive: true, force: true });
});

for (const [name, code] of Object.entries({
  "report.ts": "export function build() {\n  return { rows: [] };\n}\n",
  "chart.ts": "export const chart = 1;\n",
  "worker.ts":
    'export default {\n  async fetch(request: Request) {\n    const { pathname } = new URL(request.url);\n\n    if (pathname === "/report") {\n      const { build } = await import("./report");\n\n      return Response.json(build());\n    }\n\n    return new Response("ok");\n  },\n  ping() {\n    return "pong";\n  },\n} satisfies ExportedHandler;\n',
  "lazy.ts":
    'async function inner() {\n  return import("./chart.ts");\n}\n\nexport async function load() {\n  return import("./report");\n}\n\nexport const draw = () => inner();\n\nexport const handlers = {\n  report: async () => import(`./report`),\n};\n\nexport function missing() {\n  return import("./missing");\n}\n',
  "generic.ts":
    'export const identity = <T>(value: T) => value;\n\nexport async function load() {\n  return import("./report");\n}\n',
  "eager.ts":
    'import { build } from "./report";\n\nexport default {\n  async fetch() {\n    const { build: lazy } = await import("./report");\n\n    return lazy === build;\n  },\n};\n',
})) {
  writeFileSync(join(modules, name), code);
}

const moduleLinter = new Linter({ cwd: modules });

function moduleMessages(code: string) {
  return moduleLinter
    .verify(code, config, { filename: join(modules, "worker.test.js") })
    .map(({ messageId }) => messageId);
}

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
  'describe("a", () => { const load = () => import("./a.js"); beforeAll(() => load()); test("x", async () => { await load(); }); }); describe("b", () => { const load = () => import("./b.js"); test("y", async () => { await load(); }); });',
  'const load = () => import("./a.js"); describe("a", () => { test("x", async () => { await load(); }); }); describe("b", () => { beforeAll(load); test("y", async () => { await load(); }); });',
  'describe("a", () => { test("x", async () => { await import("./a.js"); }); }); describe("b", () => { beforeAll(async () => { await warm(); }); }); async function warm() { return import("./a.js"); }',
  'async function body() { await import("./a.js"); } it("case", body);',
  'import { it as check } from "vitest"; check("x", async () => { await import("./a.js"); });',
  'import * as vitest from "vitest"; vitest.test("x", async () => { await import("./a.js"); });',
  'import "./a.ts"; test("x", async () => { await import("./a.js"); });',
  'vi.unmock(import("./a.js")); test("x", async () => { await import("./a.js"); });',
  'import { vi as mocks } from "vitest"; mocks.mock(import("./a.js"), () => ({})); test("x", async () => { await import("./a.js"); });',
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
  'describe("a", () => { beforeAll(async () => { await import("./a.js"); }); }); describe("b", () => { test("y", async () => { await import("./a.js"); }); });',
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
  'const load = () => import("./a.js"); beforeAll(load); test("x", async () => { await load(); });',
  'const load = () => import("./a.js"); describe("a", () => { beforeAll(load); test("x", async () => { await load(); }); }); test("y", async () => { await load(); });',
  'async function body() { await import("./a.js"); } describe("d", body); test("x", async () => { await import("./a.js"); });',
  'import "./a"; test("x", async () => { await import("./a.ts"); });',
])("allows warm, hook and non-test imports: %s", (code) => {
  expect(messages(code)).toStrictEqual([]);
});

test.each([
  'router.beforeEach(async () => { await import("./auth.js"); });',
  'router.afterEach(async () => { await import("./auth.js"); });',
  'router.beforeAll(async () => { await import("./auth.js"); });',
  'api.extend(async () => { await import("./auth.js"); });',
  'function it(name, run) { return run(); } it("x", async () => import("./auth.js"));',
  'const test = (name, run) => run(); test("x", async () => import("./auth.js"));',
])(
  "allows a hook name on a non-test object or a locally defined test API in production: %s",
  (code) => {
    expect(messages(code, "src/router.ts")).toStrictEqual([]);
  },
);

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

const request = 'new Request("https://example.test/report")';

test.each([
  `import worker from "./worker"; test("x", async () => { await worker.fetch(${request}); });`,
  'import { load } from "./lazy"; test("x", async () => { await load(); });',
  'import { load } from "./generic.ts"; test("x", async () => { await load(); });',
  'import * as lazy from "./lazy.ts"; test("x", async () => { await lazy.load(); });',
  'import { draw } from "./lazy"; test("x", async () => { await draw(); });',
  'import { handlers } from "./lazy"; test("x", async () => { await handlers.report(); });',
  'import { load } from "./lazy"; async function run() { return load(); } test("x", async () => { await run(); });',
  'import { load } from "./lazy"; import "./chart"; test("x", async () => { await load(); });',
  `import worker from "./worker"; beforeEach(async () => { await worker.fetch(${request}); }); test("x", async () => { await worker.fetch(${request}); });`,
])("reports a test call into a local module's cold import: %s", (code) => {
  expect(moduleMessages(code)).toStrictEqual(["coldCall"]);
});

test.each([
  `import "./report"; import worker from "./worker"; test("x", async () => { await worker.fetch(${request}); });`,
  'import { build } from "./report.ts"; import { load } from "./lazy"; test("x", async () => { await load(); });',
  `await import("./report"); import worker from "./worker"; test("x", async () => { await worker.fetch(${request}); });`,
  `import worker from "./worker"; beforeAll(async () => { await worker.fetch(${request}); }); test("x", async () => { await worker.fetch(${request}); });`,
  'import { load } from "./lazy"; describe("d", () => { load(); test("x", async () => { await load(); }); });',
  `import worker from "./eager"; test("x", async () => { await worker.fetch(${request}); });`,
  'import worker from "./worker"; test("x", () => { worker.ping(); });',
  'import { missing } from "./lazy"; test("x", async () => { await missing(); });',
  `import worker from "@acme/worker"; test("x", async () => { await worker.fetch(${request}); });`,
  `import worker from "./worker"; await worker.fetch(${request});`,
  `import worker from "./worker"; afterEach(async () => { await worker.fetch(${request}); });`,
])("allows warmed, eager and unresolved local module calls: %s", (code) => {
  expect(moduleMessages(code)).toStrictEqual([]);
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
