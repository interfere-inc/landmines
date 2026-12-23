import { Linter } from "eslint";
import type { ESLint } from "eslint";
import { expect, test } from "vitest";
import { noTestOwnedInfra } from "./no-test-owned-infra";

const linter = new Linter();

const plugins = {
  testing: { rules: { infra: noTestOwnedInfra } } as unknown as ESLint.Plugin,
};

const config = (options?: object) =>
  ({
    files: ["**/*.js"],
    plugins,
    languageOptions: { sourceType: "module" },
    rules: { "testing/infra": options ? ["error", options] : "error" },
  }) satisfies Linter.Config;

const messages = (
  code: string,
  filename = "orders.integration.test.js",
  options?: object,
) =>
  linter
    .verify(code, config(options), { filename })
    .map(({ messageId, message }) => messageId ?? message);

test("reports each resource the issue's test file owns", () => {
  expect(
    messages(`
      import { GenericContainer } from "testcontainers";
      import { Miniflare } from "miniflare";
      import { Pool } from "pg";
      let container, pool, runtime;
      beforeAll(async () => {
        container = await new GenericContainer("postgres:17").start();
        pool = new Pool({ connectionString: url(container) });
        runtime = new Miniflare({ scriptPath: "dist/worker.js", d1Persist: ".state/d1" });
      });
    `),
  ).toStrictEqual(["owned", "owned", "owned", "persist"]);
});

test.each([
  'import { PostgreSqlContainer } from "@testcontainers/postgresql";',
  'import "testcontainers";',
  'const { GenericContainer } = await import("testcontainers");',
  'import * as mf from "miniflare"; new mf.Miniflare({});',
  'import { Miniflare as Runtime } from "miniflare"; new Runtime({});',
  'import { unstable_startWorker } from "wrangler"; await unstable_startWorker({});',
  'import * as wrangler from "wrangler"; await wrangler.unstable_dev("src/index.ts");',
  'import { Client } from "pg"; new Client();',
  'import { Pool as Connections } from "pg"; new Connections();',
  'import pg from "pg"; new pg.Pool();',
  'import * as pg from "pg"; new pg.Client();',
])("reports a resource started by the test file: %s", (code) => {
  expect(messages(code)).toStrictEqual(["owned"]);
});

test.each([
  'const options = { persistTo: ".wrangler/state" };',
  "const options = { r2Persist: `state/r2` };",
  'const options = { "kvPersist": "state/kv" };',
])("reports a literal persist path: %s", (code) => {
  expect(messages(code)).toStrictEqual(["persist"]);
});

test.each([
  "const options = { d1Persist: false, kvPersist: true };",
  "const options = { d1Persist: await temporaryDirectory() };",
  "const options = { [d1Persist]: '.state' };",
  "const { d1Persist = '.state' } = options;",
  'const store = { persist: "local" };',
  'import { Pool } from "./pool"; new Pool();',
  'import { Pool } from "undici"; new Pool("http://localhost");',
  'import { types } from "pg"; types.setTypeParser(20, Number);',
  'import { Log } from "miniflare"; new Log();',
  'import { getPlatformProxy } from "wrangler"; await getPlatformProxy();',
  'import { Pool } from "pg"; function run(Pool) { return new Pool(); }',
])("allows %s", (code) => {
  expect(messages(code)).toStrictEqual([]);
});

const pool = 'import { Pool } from "pg"; new Pool();';

test.each([
  "orders.test.js",
  "orders.spec.js",
  "orders.fixture.js",
  "orders.test-utils.js",
  "vitest.setup.js",
  "test/database.js",
  "tests/database.js",
  "fixtures/database.js",
])("checks %s", (filename) => {
  expect(messages(pool, filename)).toStrictEqual(["owned"]);
});

test.each(["src/database.js", "src/setup.js", "src/fixtures-list.js"])(
  "leaves %s alone",
  (filename) => {
    expect(messages(pool, filename)).toStrictEqual([]);
  },
);

test("allows construction inside the configured harness", () => {
  const options = { harness: ["test/harness/"] };

  expect(messages(pool, "test/harness/postgres.js", options)).toStrictEqual([]);
  expect(messages(pool, "test/orders.js", options)).toStrictEqual(["owned"]);
});

test("adds constructors to the defaults", () => {
  const options = { constructors: { "my-db": ["Client"], pg: ["Query"] } };
  const code = `
    import { Client, connect } from "my-db";
    import { Pool, Query } from "pg";
    new Client(); connect(); new Pool(); new Query();
  `;

  expect(messages(code, undefined, options)).toStrictEqual([
    "owned",
    "owned",
    "owned",
  ]);
});

test("holds a file to its exact allowance", () => {
  const allow = (count: number) => ({
    allow: { "src/legacy/orders.test.js": count },
  });

  expect(messages(pool, "src/legacy/orders.test.js", allow(1))).toStrictEqual(
    [],
  );
  expect(messages(pool, "src/legacy/orders.test.js", allow(2))).toStrictEqual([
    "stale",
  ]);
});
