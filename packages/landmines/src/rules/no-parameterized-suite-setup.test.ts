import { Linter } from "eslint";
import type { ESLint } from "eslint";
import { expect, test } from "vitest";
import { noParameterizedSuiteSetup } from "./no-parameterized-suite-setup";

const linter = new Linter();

const builders = [
  { from: "./fixture", name: "packedApp" },
  { from: "./fixture", name: "PackedApp" },
  { from: "@acme/fixtures", name: "default" },
];

const configured = { builders };

function verify(code: string, settings: object = configured) {
  return linter
    .verify(code, {
      plugins: {
        testing: {
          rules: { setup: noParameterizedSuiteSetup },
        } as unknown as ESLint.Plugin,
      },
      rules: { "testing/setup": ["error", settings] },
    })
    .map(({ messageId }) => messageId);
}

const imports = 'import { packedApp, PackedApp } from "./fixture";\n';

test.each([
  'describe.each(["a", "b"])("%s", (mode) => { beforeAll(async () => { const app = await packedApp(); await app.build(mode); }); test("serves", async () => {}); });',
  'describe.for(["a"])("%s", () => { beforeEach(async () => { await packedApp(); }); });',
  'describe.skip.each(["a"])("%s", () => { beforeAll(() => packedApp()); });',
  'describe.each`a`("%s", () => { beforeAll(() => packedApp()); });',
  'describe.each(["a"])("%s", () => { describe("inner", () => { beforeAll(() => packedApp()); }); });',
  'describe.each(["a"])("%s", () => { beforeAll(packedApp); });',
  'describe.each(["a"])("%s", () => { beforeAll(() => new PackedApp()); });',
  'describe.each(["a"])("%s", () => { test.beforeAll(() => packedApp()); });',
])("reports preparation repeated per case in process: %s", (code) => {
  expect(verify(imports + code)).toStrictEqual(["repeated"]);
});

test.each([
  'import * as fixtures from "./fixture";\ndescribe.each(["a"])("%s", () => { beforeAll(() => fixtures.packedApp()); });',
  'import install from "@acme/fixtures";\ndescribe.each(["a"])("%s", () => { beforeAll(() => install()); });',
  'import { packedApp as app } from "./fixture";\nimport { describe as group, beforeAll as before } from "vitest";\ngroup.each(["a"])("%s", () => { before(() => app()); });',
])("follows the builder's import binding in process: %s", (code) => {
  expect(verify(code)).toStrictEqual(["repeated"]);
});

test.each([
  'describe("app", () => { beforeAll(() => packedApp()); });',
  "beforeAll(() => packedApp());",
  'beforeAll(() => packedApp()); describe.each(["a"])("%s", () => { test("serves", () => {}); });',
  'describe.each(["a"])("%s", () => { test("serves", () => packedApp()); });',
  'describe.each(["a"])("%s", () => { afterAll(() => packedApp()); });',
  'describe.each(["a"])("%s", () => { beforeAll(() => cheapApp()); });',
  'test.each(["a"])("%s", () => { packedApp(); });',
])("accepts preparation that runs once or elsewhere in process: %s", (code) => {
  expect(verify(imports + code)).toStrictEqual([]);
});

test("ignores a same-named export of another module in process", () => {
  expect(
    verify(
      'import { packedApp } from "./other";\ndescribe.each(["a"])("%s", () => { beforeAll(() => packedApp()); });',
    ),
  ).toStrictEqual([]);
});

const repeated = `${imports}describe.each(["a"])("%s", () => { beforeAll(() => packedApp()); });`;

test("reports nothing until builders are configured in process", () => {
  expect(verify(repeated, {})).toStrictEqual([]);
});

test("honours an exact per-file allowlist in process", () => {
  expect(verify(repeated, { builders, allow: { "<input>": 1 } })).toStrictEqual(
    [],
  );
  expect(verify(repeated, { builders, allow: { "<input>": 2 } })).toStrictEqual(
    ["stale"],
  );
});
