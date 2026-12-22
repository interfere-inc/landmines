import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";

import { lintBatch, ruleConfiguration } from "./rule.test-utils";

const directory = mkdtempSync(join(tmpdir(), "no-unit-infra-import-"));

const rule = "testing/no-unit-infra-import";

const configuration = ruleConfiguration(directory, rule);

function custom(options: Readonly<Record<string, unknown>>) {
  return ruleConfiguration(directory, rule, options);
}

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const infrastructure = [
  'import { execFileSync } from "node:child_process";',
  'import { GenericContainer } from "testcontainers";',
  'import { PostgreSqlContainer } from "@testcontainers/postgresql";',
  'import { Pool } from "pg";',
  'import postgres from "postgres";',
  'import { chromium } from "playwright";',
  'import { execa } from "execa";',
  'import { Miniflare } from "miniflare";',
  'import { env } from "wrangler";',
];

const safe = [
  'import { Pool } from "./pg";',
  'import { describe, expect, test } from "vitest";',
  'import { total } from "./orders";',
  'import type { Pool } from "pg";',
  'const module = await import("pg");',
];

test.each(
  lintBatch(infrastructure, false, rule, configuration, "orders.test.ts"),
)("reports infrastructure imported by a unit test: %s", (_, result) => {
  expect(result.status).toBe(1);
  expect(result.output).toContain("landmines(no-unit-infra-import)");
  expect(result.output).toContain("infrastructure class");
});

test.each(lintBatch(safe, false, rule, configuration, "orders.test.ts"))(
  "accepts imports a unit test may make: %s",
  (_, result) => {
    expect(result.status).toBe(0);
  },
);

test.each([
  "orders.integration.test.ts",
  "orders.worker.test.ts",
  "orders.browser.test.ts",
  "orders.chromium.test.ts",
  "orders.e2e.test.ts",
])("leaves infrastructure-class files alone: %s", (filename) => {
  const [result] = lintBatch(
    ['import { Pool } from "pg";'],
    false,
    rule,
    configuration,
    filename,
  ).map(([, outcome]) => outcome);

  expect(result?.status).toBe(0);
});

test("leaves non-test files alone", () => {
  const [result] = lintBatch(
    ['import { Pool } from "pg";'],
    false,
    rule,
    configuration,
    "orders.ts",
  ).map(([, outcome]) => outcome);

  expect(result?.status).toBe(0);
});

test("accepts additional classes", () => {
  const [result] = lintBatch(
    ['import { Pool } from "pg";'],
    false,
    rule,
    custom({ classes: ["infra"] }),
    "orders.infra.test.ts",
  ).map(([, outcome]) => outcome);

  expect(result?.status).toBe(0);
});

test("reports configured extra modules and their subpaths", () => {
  const results = lintBatch(
    [
      'import { lease } from "@acme/harness/postgres";',
      'import { lease } from "@acme/harness";',
      'import { pool } from "./harness";',
    ],
    false,
    rule,
    custom({ modules: ["@acme/harness"] }),
    "orders.test.ts",
  );

  expect(results.map(([, outcome]) => outcome.status)).toStrictEqual([1, 1, 0]);
});

test("honours per-file allow counts", () => {
  const code = [
    'import { Pool } from "pg";',
    'import { execa } from "execa";',
  ].join("\n");
  const allowed = custom({ allow: { "orders.test.ts": 2 } });
  const exceeded = custom({ allow: { "orders.test.ts": 1 } });

  const [clean] = lintBatch(
    [code],
    false,
    rule,
    allowed,
    "orders.test.ts",
  ).map(([, outcome]) => outcome);
  const [reported] = lintBatch(
    [code],
    false,
    rule,
    exceeded,
    "orders.test.ts",
  ).map(([, outcome]) => outcome);

  expect(clean?.status).toBe(0);
  expect(reported?.status).toBe(1);
});
