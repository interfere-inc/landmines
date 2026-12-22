import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";

import { lintBatch, ruleConfiguration } from "./rule.test-utils";

const directory = mkdtempSync(join(tmpdir(), "no-quota-exhaustion-loop-"));
const rule = "testing/no-quota-exhaustion-loop";
const configuration = ruleConfiguration(directory, rule);
const custom = ruleConfiguration(directory, rule, { methods: ["exportOnce"] });

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const prime =
  "for (let i = 0; i < 100; i += 1) { await limiter.limit({ key: 'example' }); }";
const rejected = "expect((await exportExample()).status).toBe(429);";

function inTest(body: string) {
  return `test('rejects an export over quota', async () => { ${body} });`;
}

const reported = [
  inTest(`${prime} ${rejected}`),
  `it.each(plans)('%s', async (plan) => { ${prime} ${rejected} });`,
  inTest(`for (const _ of calls) { await limiter.limit(key); } ${rejected}`),
  inTest(`for (const _ in calls) { await limiter.limit(key); } ${rejected}`),
  inTest(
    `let i = 0; while (i++ < 9) { await limiter.limit(key); } ${rejected}`,
  ),
  inTest(
    `let i = 0; do { await limiter.limit(key); } while (++i < 9); ${rejected}`,
  ),
  inTest(
    `for (const _ of calls) await env.LIMITER.limit({ key }); ${rejected}`,
  ),
  inTest(`${prime} expect(response).toMatchObject({ status: 429 });`),
  inTest(`${prime} expect(response).toHaveProperty('status', 429);`),
  inTest(`${prime} expect.soft(response.status).toStrictEqual(429);`),
  inTest(`${prime} expect((await limiter.limit(key)).success).toBe(false);`),
  inTest(
    `${prime} const { success } = await limiter.limit(key); expect(success).toBe(false);`,
  ),
  inTest(
    `${prime} const result = await limiter.limit(key); expect(result.success).toBeFalsy();`,
  ),
  inTest(
    `${prime} expect(await limiter.limit(key)).toMatchObject({ success: false });`,
  ),
  inTest(
    "for (const _ of calls) { await limiter.consume(key); } await expect(limiter.consume(key)).rejects.toThrow();",
  ),
  inTest(
    `for (const _ of calls) { await expect(limiter.consume(key)).resolves.toBeDefined(); } ${rejected}`,
  ),
  inTest(
    `for (const _ of calls) { const { success } = await limiter.limit(key); expect(success).toBe(true); } ${rejected}`,
  ),
  inTest(`vi.useFakeTimers({ toFake: ['setTimeout'] }); ${prime} ${rejected}`),
  inTest(`vi.useFakeTimers(); vi.useRealTimers(); ${prime} ${rejected}`),
  inTest(`vi.setSystemTime(0); vi.useRealTimers(); ${prime} ${rejected}`),
  inTest(
    `for (const _ of calls) { expect(await limiter.limit(key)).toMatchObject({ success: true }); } ${rejected}`,
  ),
  inTest(
    `for (const _ of calls) { expect(await limiter.limit(key)).toEqual(expect.objectContaining({ success: true })); } ${rejected}`,
  ),
  inTest(
    "let result; for (const _ of calls) { result = await limiter.limit(key); } expect(result.success).toBe(false);",
  ),
  inTest(`${prime} expect((await limiter.limit(key)).success).not.toBe(true);`),
  inTest(`const limiter = createLimiter({ quota: 100 }); ${prime} ${rejected}`),
  inTest(
    `const limiter = createLimiter({ now: Date.now }); ${prime} ${rejected}`,
  ),
  inTest(
    `for (const _ of calls) { await env.LIMITER!.limit({ key }); } ${rejected}`,
  ),
  `test('fake', () => { vi.useFakeTimers(); }); ${inTest(`${prime} ${rejected}`)}`,
];

const accepted = [
  inTest(prime),
  inTest(`${rejected} ${prime}`),
  inTest(`${prime} expect((await exportExample()).status).toBe(200);`),
  inTest(`${prime} expect((await exportExample()).status).not.toBe(429);`),
  inTest(`${prime} expect((await exportExample()).ready).toBe(false);`),
  inTest(`${prime} expect(response.status).toBeLessThan(429);`),
  inTest(`${prime} expect((await limiter.limit(key)).limited).toBe(false);`),
  inTest(`${prime} expect((await limiter.limit(key)).blocked).not.toBe(true);`),
  inTest(
    `${prime} const { error } = await limiter.limit(key); expect(error).toBeFalsy();`,
  ),
  inTest(`const limiter = RateLimiter.create({ clock }); ${prime} ${rejected}`),
  inTest(
    `const options = { now: () => 0 }; const limiter = createLimiter(options); ${prime} ${rejected}`,
  ),
  inTest(
    `${prime} const { success } = await limiter.limit(key); const other = await load(); expect(other.success).toBe(false);`,
  ),
  inTest(
    "for (const id of ids) { await db.select().from(users).limit(1); } const rows = await db.select().from(users).limit(10); expect(rows.some((row) => row.deleted)).toBe(false);",
  ),
  inTest(
    "for (const message of messages) { await queue.consume(message); } await expect(queue.consume(last)).rejects.toThrow();",
  ),
  inTest(`setSystemTime(new Date(0)); ${prime} ${rejected}`),
  inTest(`sinon.useFakeTimers(); ${prime} ${rejected}`),
  inTest(
    `const limiter = createLimiter({ now: () => now }); ${prime} ${rejected}`,
  ),
  `const limiter = new RateLimiter({ clock }); ${inTest(`${prime} ${rejected}`)}`,
  inTest(
    `for (let i = 0; i < 9; i += 1) { const { success } = await limiter.limit(key); expect(success === i < 8).toBe(true); } ${rejected}`,
  ),
  inTest(`await limiter.limit(key); ${rejected}`),
  inTest(`for (const _ of calls) { limiter.reset(key); } ${rejected}`),
  inTest(`for (const _ of await limiter.limit(key)) { visit(); } ${rejected}`),
  inTest(
    `for (let left = await limiter.limit(key); left > 0; left -= 1) { visit(); } ${rejected}`,
  ),
  inTest(`for (const _ of calls) { limiter.limit(key); } ${rejected}`),
  `for (const plan of plans) { test(plan, async () => { await limiter.limit(plan); ${rejected} }); }`,
  `${inTest(prime)} ${inTest(rejected)}`,
  inTest(`vi.useFakeTimers(); ${prime} ${rejected}`),
  inTest(`vi.setSystemTime(59_000); ${prime} ${rejected}`),
  inTest(`jest.useFakeTimers({ now: 0 }); ${prime} ${rejected}`),
  inTest(`vi.useFakeTimers({ toFake: ['Date'] }); ${prime} ${rejected}`),
  `beforeEach(() => { vi.useFakeTimers(); }); ${inTest(`${prime} ${rejected}`)}`,
  `describe('quota', () => { beforeEach(() => { vi.useFakeTimers(); }); ${inTest(`${prime} ${rejected}`)} });`,
  inTest(
    `for (let i = 0; i < 9; i += 1) { const { remaining } = await limiter.limit(key); expect(remaining).toBe(8 - i); } ${rejected}`,
  ),
  inTest(
    "for (let i = 0; i < 9; i += 1) { expect((await limiter.limit(key)).success).toBe(i < 8); }",
  ),
];

test.each(lintBatch(reported, false, rule, configuration, "fixture.test.ts"))(
  "reports a quota used up on the real clock: %s",
  (_, result) => {
    expect(result.status).toBe(1);
    expect(result.output).toContain("landmines(no-quota-exhaustion-loop)");
  },
);

test.each(lintBatch(accepted, false, rule, configuration, "fixture.test.ts"))(
  "accepts controlled clocks and unrelated loops: %s",
  (_, result) => {
    expect(result.status).toBe(0);
  },
);

test.each(lintBatch(reported, false, rule, configuration, "fixture.ts"))(
  "leaves non-test files alone: %s",
  (_, result) => {
    expect(result.status).toBe(0);
  },
);

test("methods replaces the default limiter names", () => {
  const results = lintBatch(
    [
      inTest(`for (const _ of calls) { await exportOnce(); } ${rejected}`),
      inTest(`for (const _ of calls) { await api.exportOnce(); } ${rejected}`),
      inTest(`${prime} ${rejected}`),
    ],
    false,
    rule,
    custom,
    "fixture.test.ts",
  );

  expect(results.map(([, { status }]) => status)).toStrictEqual([1, 1, 0]);
});
