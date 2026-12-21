import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";

import { lint, lintBatch, ruleConfiguration } from "./rule.test-utils";

const directory = mkdtempSync(join(tmpdir(), "no-unsettled-promise-all-"));

afterAll(() => rmSync(directory, { recursive: true, force: true }));

function configuration(allow?: Record<string, number>) {
  return ruleConfiguration(
    directory,
    "testing/no-unsettled-promise-all",
    allow && { allow },
  );
}

const unsettled = [
  "export async function readDashboard(id: string) { const [summary, events, owners] = await Promise.all([fetchJson('/summary/' + id), fetchJson('/events/' + id), fetchJson('/owners/' + id)]); return { summary, events, owners }; }",
  "const [a, b] = await Promise.all([fetch(first), fetch(second)]);",
  "await Promise.all([fetch(first).then((response) => response.json()), fetch(second).then((response) => response.json())]);",
  "const users = fetch(first); const orders = fetch(second); await Promise.all([users.then((r) => r.json()), orders.then((r) => r.json())]);",
  "await Promise.all([api.get('/users'), api.post('/audit', body)]);",
  "await Promise.all([api?.get('/users'), api?.post('/audit', body)]);",
  'await Promise["all"]([api["get"]("/users"), api["post"]("/audit", body)]);',
  "await Promise.all([db.query(users), pool.execute(orders)]);",
  "await Promise.all([env.USERS.fetch(request), env.ORDERS.fetch(request)]);",
  "const users = fetch(first); const orders = fetch(second); await Promise.all([users, orders]);",
  "const reads = [fetch(first), fetch(second)] as const; await Promise.all(reads);",
  "await Promise.all([fetch(first) as Promise<Response>, fetch(second) as Promise<Response>]);",
  "await Promise.all([fetch(first), fetch(second)]).then(([a, b]) => ({ a, b }));",
  "async function load() { const reads = [fetch(first), fetch(second)]; return await Promise.all(reads); }",
  "async function load() { const reads = [fetch(first), fetch(second)]; const results = await Promise.all(reads); await Promise.allSettled(reads); return results; }",
  "async function load() { const reads = [fetch(first), fetch(second)]; try { return await Promise.all(reads); } finally { void Promise.allSettled(reads); } }",
  "async function load() { const reads = [fetch(first), fetch(second)]; try { return await Promise.all(reads); } finally { const defer = async () => { await Promise.allSettled(reads); }; void defer; } }",
  "async function load() { const reads = [fetch(first), fetch(second)]; return await Promise.all(reads).finally(() => { Promise.allSettled(reads); }); }",
  "async function load() { const reads = [fetch(first), fetch(second)]; const other = [fetch(third)]; try { return await Promise.all(reads); } finally { await Promise.allSettled(other); } }",
  "async function load() { const users = fetch(first); const orders = fetch(second); try { return await Promise.all([users, orders]); } finally { await Promise.allSettled([users]); } }",
  "await Promise.all([fetch(first, { signal: AbortSignal.timeout(1000) }), fetch(second, { signal: AbortSignal.timeout(1000) })]);",
  "const signal = AbortSignal.timeout(1000); await Promise.all([fetch(first, { signal }), fetch(second, { signal })]);",
  "await Promise.all([fetch(first, { signal: undefined }), fetch(second, { signal: undefined })]);",
  "await Promise.all([fetch(first, { signal: new AbortController().signal }), fetch(second, { signal: new AbortController().signal })]);",
  "await Promise.all([fetch(first, { signal: createController().signal }), fetch(second, { signal: createController().signal })]);",
  "async function load(options?: { signal?: AbortSignal }) { return await Promise.all([fetch(first, { signal: options?.signal }), fetch(second, { signal: options?.signal })]); }",
  "const controller = new AbortController(); const init = { signal: controller.signal }; await Promise.all([fetch(first, { ...init, signal: undefined }), fetch(second, { ...init, signal: undefined })]);",
  "const firstCall = fetch(first, { signal }); { const signal = other.signal; const secondCall = fetch(second, { signal }); await Promise.all([firstCall, secondCall]); }",
  "await Promise.all([fetch(first, { signal: one.signal }), fetch(second, { signal: two.signal })]);",
  "await Promise.all([fetch(first, { signal: controller.signal }), fetch(second)]);",
];

const settled = [
  "async function load() { const reads = [fetchJson(first), fetchJson(second)]; try { return await Promise.all(reads); } finally { await Promise.allSettled(reads); } }",
  "async function load() { const reads = [fetch(first), fetch(second)] as const; try { return await Promise.all(reads); } finally { await Promise.allSettled(reads); } }",
  "async function load() { const reads = [fetch(first), fetch(second)]; try { return await Promise.all(reads); } catch (error) { await Promise.allSettled(reads); throw error; } }",
  "async function load() { const reads = [fetch(first), fetch(second)]; try { return await Promise.all(reads); } catch { return Promise.allSettled(reads); } }",
  "async function load() { const reads = [fetch(first), fetch(second)]; return await Promise.all(reads).finally(() => Promise.allSettled(reads)); }",
  "async function load() { const reads = [fetch(first), fetch(second)]; return await Promise.all(reads).finally(async () => { await Promise.allSettled(reads); }); }",
  "async function load() { const users = fetch(first); const orders = fetch(second); try { return await Promise.all([users, orders]); } finally { await Promise.allSettled([users, orders]); } }",
  "async function load() { const users = fetch(first); const orders = fetch(second); const reads = [users, orders]; try { return await Promise.all(reads); } finally { await Promise.allSettled([users, orders]); } }",
  "async function load() { const users = fetch(first); const orders = fetch(second); const reads = [users, orders]; try { return await Promise.all([users, orders]); } finally { await Promise.allSettled(reads); } }",
  "const controller = new AbortController(); await Promise.all([fetch(first, { signal: controller.signal }), fetch(second, { signal: controller.signal })]);",
  "const controller = new AbortController(); const signal = controller.signal; await Promise.all([fetch(first, { signal }), fetch(second, { signal: controller.signal })]);",
  "const controller = new AbortController(); const init = { signal: controller.signal }; await Promise.all([fetch(first, init), fetch(second, { ...init, method: 'POST' })]);",
  "const controller = new AbortController(); const signal = AbortSignal.any([parentSignal, controller.signal]); await Promise.all([fetch(first, { signal }), fetch(second, { signal })]);",
  "async function load(signal: AbortSignal) { return await Promise.all([fetch(first, { signal }), fetch(second, { ...init, signal })]); }",
  "await Promise.allSettled([fetch(first), fetch(second)]);",
  "await Promise.all([fetch(first)]);",
  "await Promise.all([fetch(first), compute(second)]);",
  "await Promise.all([readConfig(), parse(text)]);",
  "await Promise.all([page.waitForResponse('**/api'), page.click('button')]);",
  "await Promise.all([prefetch(first), refetch(second)]);",
];

test.each(
  lintBatch(unsettled, false, "testing", configuration(), "dashboard.ts"),
)(
  "rejects Promise.all over I/O that leaves siblings running: %s",
  (_, result) => {
    expect(result.status).toBe(1);
    expect(result.output).toContain("landmines(no-unsettled-promise-all)");
    expect(result.output).toContain("sibling requests keep running");
  },
);

test.each(
  lintBatch(settled, false, "testing", configuration(), "dashboard.ts"),
)("allows settled, cancelled and non-I/O Promise.all: %s", (_, result) => {
  expect(result.status).toBe(0);
});

test("accepts a file exactly at its allowlisted count", () => {
  expect(
    lint(
      "await Promise.all([fetch(a), fetch(b)]); await Promise.all([fetch(c), fetch(d)]);",
      false,
      "testing",
      configuration({ "0/dashboard.ts": 2 }),
      "dashboard.ts",
    ).status,
  ).toBe(0);
});

test("reports when a file exceeds its allowlisted count", () => {
  const result = lint(
    "await Promise.all([fetch(a), fetch(b)]); await Promise.all([fetch(c), fetch(d)]); await Promise.all([fetch(e), fetch(f)]);",
    false,
    "testing",
    configuration({ "0/dashboard.ts": 2 }),
    "dashboard.ts",
  );

  expect(result.status).toBe(1);
  expect(result.output).toContain("landmines(no-unsettled-promise-all)");
});

test("asks to lower an allowlist entry once its file has fewer unsettled calls", () => {
  const result = lint(
    "await Promise.all([fetch(a), fetch(b)]);",
    false,
    "testing",
    configuration({ "0/dashboard.ts": 2 }),
    "dashboard.ts",
  );

  expect(result.status).toBe(1);
  expect(result.output).toContain("This file now has 1 unsettled Promise.all");
});
