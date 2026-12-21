import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterAll, expect, test } from "vitest";

import { lint, lintBatch, ruleConfiguration } from "./rule.test-utils";

const directory = mkdtempSync(join(tmpdir(), "no-fixed-sleep-"));

afterAll(() => rmSync(directory, { recursive: true, force: true }));

function configuration(allow?: Record<string, number>) {
  return ruleConfiguration(
    directory,
    "testing/no-fixed-sleep",
    allow && { allow },
  );
}

const sleeps = [
  "test('x', () => new Promise((resolve) => setTimeout(resolve, 20)));",
  "test('x', function () { return new Promise((resolve) => setTimeout(resolve, 20)); });",
  'import { setTimeout as sleep } from "node:timers/promises"; beforeEach(() => sleep(20));',
  "afterEach(() => { return scheduler.wait(20); });",
  "it('x', () => Bun.sleep(20));",
  "test('x', () => act(() => scheduler.wait(20)));",
  "test('x', () => load().then(() => { return scheduler.wait(20); }));",
  "test.each([1])('x %s', () => scheduler.wait(20));",
  "test('x', async () => { await new Promise((resolve) => { setTimeout(resolve, 250); }); });",
  "test('x', async () => { await new Promise((resolve) => setTimeout(resolve, 0)); });",
  "test('x', async () => { await new Promise<void>((done) => globalThis.setTimeout(() => done(), 31_000)); });",
  "it('x', async () => { await new Promise((resolve) => window.setTimeout(resolve, 600)); });",
  'import { setTimeout as sleep } from "node:timers/promises"; test("x", async () => { await sleep(500); });',
  'import { setTimeout } from "timers/promises"; afterEach(async () => { await setTimeout(20); });',
  'import * as timers from "node:timers/promises"; test("x", async () => { await timers.setTimeout(20); });',
  'import timers from "timers/promises"; test("x", async () => { await timers.setTimeout(20); });',
  'import * as timers from "timers/promises"; afterEach(async () => { await timers["setTimeout"](20); });',
  'import { scheduler as timerScheduler } from "node:timers/promises"; test("x", async () => { await timerScheduler.wait(20); });',
  'import * as timers from "node:timers/promises"; test("x", async () => { await timers.scheduler.wait(20); });',
  'import timers from "timers/promises"; test("x", async () => { await timers["scheduler"]["wait"](20); });',
  'import { "setTimeout" as sleep } from "node:timers/promises"; test("x", async () => { await sleep(20); });',
  "beforeEach(async () => { await scheduler.wait(10); });",
  "test('x', async () => { await Bun.sleep(100); });",
  "test('x', () => { Bun.sleepSync(100); });",
  "beforeEach(() => { Bun.sleepSync(20); });",
  "test('x', () => { act(() => { Bun.sleepSync(10); }); });",
  "test('x', () => { vi.useFakeTimers(); Bun.sleepSync(100); });",
  "test.each([1])('x %s', async () => { await scheduler.wait(1); });",
  "test.concurrent('x', async () => { await scheduler.wait(1); });",
  "it.skipIf(ci)('x', async function () { await scheduler.wait(1); });",
  "test('x', async () => { await new Promise((resolve) => setTimeout(() => { resolve(); }, 100)); });",
  "test('x', async () => { await new Promise((resolve) => setTimeout(function () { resolve(); }, 100)); });",
  "it('x', async () => { await act(async () => { release(); await new Promise((resolve) => setTimeout(resolve, 50)); }); });",
  "it('x', () => act(async () => { await scheduler.wait(1); }));",
  "test('x', async () => { await React.act(async () => { await act(async () => { await scheduler.wait(1); }); }); });",
  "test('x', async () => { await waitFor(async () => { await scheduler.wait(1); expect(ready).toBe(true); }); });",
  "test('x', async () => { await load().then(async () => { await Bun.sleep(5); }); });",
  "beforeEach(() => load().catch(async () => { await scheduler.wait(1); }));",
  "afterEach(() => load().finally(async () => { await scheduler.wait(1); }));",
  "test('x', async () => { await act(() => load().then(async () => { await scheduler.wait(1); })); });",
  "test('x', async () => { await test.step('open', async () => { await scheduler.wait(1); }); });",
  "const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)); test('x', async () => { await sleep(200); });",
  "test('x', async () => { await pause(200); }); function pause(ms) { return new Promise((resolve) => { setTimeout(resolve, ms); }); }",
  "const nap = function (ms) { return Bun.sleep(ms); }; beforeEach(async () => { await nap(5); });",
  'import { setTimeout as wait } from "node:timers/promises"; const sleep = (ms) => wait(ms); test("x", async () => { await sleep(5); });',
  "test('x', async () => { jest.useRealTimers(); await scheduler.wait(1); });",
  "async function backoff(attempt) { await scheduler.wait(2 ** attempt); } test('x', async () => { await backoff(1); });",
  "async function localSleep() { await new Promise((resolve) => setTimeout(resolve, 50)); } test('local async sleep', async () => { await localSleep(); });",
  "const settle = async () => { const { promise, resolve } = Promise.withResolvers<undefined>(); setTimeout(() => resolve(undefined), 50); await promise; }; test('x', async () => { await settle(); });",
  "async function settle() { const ready = Promise.withResolvers(); setTimeout(ready.resolve, 50); await ready.promise; } beforeEach(async () => { await settle(); });",
  "test('x', async () => { const { promise, resolve } = Promise.withResolvers(); setTimeout(resolve, 50); await promise; });",
];

const signals = [
  "test('x', () => operation());",
  "test('x', () => { return operation(); });",
  "test('x', () => { scheduler.wait(20); });",
  "test('x', () => { vi.useFakeTimers(); return new Promise((resolve) => setTimeout(resolve, 20)); });",
  "test('x', () => serve(() => scheduler.wait(20)));",
  "test('x', () => { function delayed() { return scheduler.wait(20); } return run(delayed); });",
  "const delayed = () => scheduler.wait(20); test('x', () => run(delayed));",
  "test('x', async () => { await operation(); });",
  "test('x', async () => { const ready = Promise.withResolvers(); await ready.promise; });",
  "test('x', async () => { vi.useFakeTimers(); await new Promise((resolve) => { setTimeout(resolve, 250); }); });",
  "test('x', async () => { serve(async () => { await scheduler.wait(10); return new Response(); }); });",
  "test('x', async () => { await Promise.race([work, new Promise((resolve) => { setTimeout(() => resolve('pending'), 0); })]); });",
  "test('x', async () => { await new Promise((resolve) => { setTimeout(resolve, 10); queueMicrotask(resolve); }); });",
  "test('x', async () => { await new Promise((resolve) => { emitter.once('done', resolve); }); });",
  'import { setImmediate } from "node:timers/promises"; test("x", async () => { await setImmediate(); });',
  'import * as timers from "node:timers/promises"; test("x", async () => { await timers.setImmediate(); });',
  'import * as timers from "./timers"; test("x", async () => { await timers.setTimeout(20); });',
  'import { setTimeout as sleep } from "node:timers/promises"; test("x", async (sleep) => { await sleep(20); });',
  'import * as timers from "node:timers/promises"; test("x", async (timers) => { await timers.setTimeout(20); });',
  'const scheduler = { wait: operation }; test("x", async () => { await scheduler.wait(20); });',
  "test('x', async () => { const timer = setTimeout(cancel, 10); await work(); clearTimeout(timer); });",
  "test('x', async ({ page }) => { await page.route(url, async (route) => { await scheduler.wait(300); await route.fulfill({ status: 200 }); }); });",
  "test('x', async () => { await server.listen(async () => { await scheduler.wait(10); }); });",
  "beforeEach(async () => { await run(async () => { await scheduler.wait(10); }); });",
  "test('x', async () => { await act(async () => { serve(async () => { await scheduler.wait(10); return new Response(); }); }); });",
  "async function settle() { await act(async () => { await scheduler.wait(1); }); } test('x', async () => { await settle(); });",
  "async function opened() { const { promise, resolve } = Promise.withResolvers(); emitter.once('open', resolve); await promise; } test('x', async () => { await opened(); });",
  "async function settle() { const first = Promise.withResolvers(); const second = Promise.withResolvers(); setTimeout(first.resolve, 50); await second.promise; } test('x', async () => { await settle(); });",
  "test('x', async () => { const { promise, resolve } = Promise.withResolvers(); server.on('listening', resolve); await promise; });",
  "test('x', async () => { const pause = async () => { await scheduler.wait(1); }; { const pause = async () => {}; await pause(); } });",
  "act(async () => { await scheduler.wait(1); });",
  'import { expect, jest, test } from "@jest/globals"; test("x", async () => { jest.useFakeTimers({ advanceTimers: true }); await new Promise((resolve) => setTimeout(resolve, 200)); expect(1).toBe(1); });',
  'import { jest, test } from "bun:test"; test("x", async () => { jest.useFakeTimers(); await new Promise((resolve) => setTimeout(resolve, 200)); });',
  "const load = (id) => fetch(id); test('x', async () => { await load('a'); });",
  "const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)); export async function retry() { await sleep(5); }",
  "export function waitSync() { Bun.sleepSync(10); }",
  "test('x', () => { serve(() => { Bun.sleepSync(10); return new Response(); }); });",
  "export const player = { play: async () => { await Bun.sleep(10); } };",
];

test.each(
  lintBatch(sleeps, false, "testing", configuration(), "fixture.test.ts"),
)("rejects a fixed sleep in a test or hook body: %s", (_, result) => {
  expect(result.status).toBe(1);
  expect(result.output).toContain("landmines(no-fixed-sleep)");
  expect(result.output).toContain("Replace this fixed sleep with a signal");
});

test.each(
  lintBatch(signals, false, "testing", configuration(), "fixture.test.ts"),
)("allows signals, fake timers, and simulated latency: %s", (_, result) => {
  expect(result.status).toBe(0);
});

test("reports sleeps in callbacks of configured run-now callees", () => {
  const result = lint(
    "test('x', async () => { await within(async () => { await scheduler.wait(1); }); });",
    false,
    "testing",
    ruleConfiguration(directory, "testing/no-fixed-sleep", {
      runNow: ["within"],
    }),
    "fixture.test.ts",
  );

  expect(result.status).toBe(1);
  expect(result.output).toContain("Replace this fixed sleep with a signal");
});

test("replaces the default run-now callees when configured", () => {
  expect(
    lint(
      "test('x', async () => { await act(async () => { await scheduler.wait(1); }); });",
      false,
      "testing",
      ruleConfiguration(directory, "testing/no-fixed-sleep", {
        runNow: ["within"],
      }),
      "fixture.test.ts",
    ).status,
  ).toBe(0);
});

const twoSleeps =
  "test('x', async () => { await scheduler.wait(1); await scheduler.wait(2); });";

const mixedTimers =
  "test('fake', async () => { vi.useFakeTimers(); await new Promise((resolve) => setTimeout(resolve, 1)); vi.useRealTimers(); }); test('real', async () => { await new Promise((resolve) => setTimeout(resolve, 1)); });";

test.each([
  mixedTimers,
  "it('real', async () => { await new Promise((resolve) => setTimeout(resolve, 1)); }); it('fake', () => { vi.useFakeTimers(); vi.useRealTimers(); });",
  "test.skip('fake', () => { vi.useFakeTimers(); }); test.each([1])('real %s', async () => { await new Promise((resolve) => setTimeout(resolve, 1)); });",
  "afterEach(() => { vi.useFakeTimers(); }); test('real', async () => { await new Promise((resolve) => setTimeout(resolve, 1)); });",
  "afterAll(() => { vi.useFakeTimers(); }); test('real', async () => { await new Promise((resolve) => setTimeout(resolve, 1)); });",
  "describe('fake', () => { beforeEach(() => { vi.useFakeTimers(); }); afterEach(() => { vi.useRealTimers(); }); test('fake', async () => { await new Promise((resolve) => setTimeout(resolve, 1)); }); }); describe('real', () => { test('real', async () => { await new Promise((resolve) => setTimeout(resolve, 1)); }); });",
  "suite.each([1])('fake %s', () => { beforeAll(() => { vi.useFakeTimers(); }); afterAll(() => { vi.useRealTimers(); }); test('fake', async () => { await new Promise((resolve) => setTimeout(resolve, 1)); }); }); test('real', async () => { await new Promise((resolve) => setTimeout(resolve, 1)); });",
  "test('fake', () => { vi.useFakeTimers(); vi.useRealTimers(); }); test('real', () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 1)); }));",
])("reports only the real sleep in a mixed timer file: %s", (code) => {
  const result = lint(
    code,
    false,
    "testing",
    configuration(),
    "fixture.test.ts",
  );

  expect(result.status).toBe(1);
  expect(
    result.output.match(/Replace this fixed sleep with a signal/gu),
  ).toHaveLength(1);
});

test.each([
  "beforeEach(() => { vi.useFakeTimers(); }); test('fake', async () => { await new Promise((resolve) => setTimeout(resolve, 1)); });",
  "beforeEach(() => { jest.useFakeTimers(); }); test('fake', async () => { await new Promise((resolve) => setTimeout(resolve, 1)); });",
  "beforeAll(() => { vi.useFakeTimers(); }); test('fake', async () => { await new Promise((resolve) => setTimeout(resolve, 1)); });",
  "describe('outer', () => { beforeEach(() => { vi.useFakeTimers(); }); describe('inner', () => { test('fake', async () => { await new Promise((resolve) => setTimeout(resolve, 1)); }); }); });",
  "beforeEach(() => { vi.useFakeTimers(); }); suite('nested', () => { test('fake', async () => { await new Promise((resolve) => setTimeout(resolve, 1)); }); });",
  "test('fake', async () => { await act(() => { vi.useFakeTimers(); }); await new Promise((resolve) => setTimeout(resolve, 1)); });",
  "afterEach(async () => { vi.useFakeTimers(); await new Promise((resolve) => setTimeout(resolve, 1)); });",
  "vi.useFakeTimers(); test('fake', async () => { await new Promise((resolve) => setTimeout(resolve, 1)); });",
  "function prepare() { vi.useFakeTimers(); } beforeEach(prepare); test('fake', async () => { await new Promise((resolve) => setTimeout(resolve, 1)); });",
  "describe('setup', () => { vi.useFakeTimers(); }); test('fake', async () => { await new Promise((resolve) => setTimeout(resolve, 1)); });",
])("preserves the applicable fake timer setup: %s", (code) => {
  const result = lint(
    code,
    false,
    "testing",
    configuration(),
    "fixture.test.ts",
  );

  expect(result.status).toBe(0);
});

test.each([
  "test('fake', async () => { await test.step('setup', () => { vi.useFakeTimers(); }); await new Promise((resolve) => setTimeout(resolve, 1)); });",
  "test('fake', async () => { await test.step('outer', () => test.step('inner', () => { vi.useFakeTimers(); })); await new Promise((resolve) => setTimeout(resolve, 1)); });",
  "test('fake', async () => { await test.step('setup', () => operation()).then(() => { vi.useFakeTimers(); }); await new Promise((resolve) => setTimeout(resolve, 1)); });",
  "beforeEach(async () => { await test.step('setup', () => { vi.useFakeTimers(); }); }); test('fake', async () => { await new Promise((resolve) => setTimeout(resolve, 1)); });",
  "describe('fake', () => { beforeEach(async () => { await test.step('setup', () => { vi.useFakeTimers(); }); }); test('fake', async () => { await new Promise((resolve) => setTimeout(resolve, 1)); }); });",
])("keeps test.step timer setup in its enclosing test or hook: %s", (code) => {
  const result = lint(
    code,
    false,
    "testing",
    configuration(),
    "fixture.test.ts",
  );

  expect(result.status).toBe(0);
});

test("keeps test.each registrations separate when test.step sets up timers", () => {
  const result = lint(
    "test.each([1])('fake %s', async () => { await test.step('setup', () => { vi.useFakeTimers(); }); await new Promise((resolve) => setTimeout(resolve, 1)); vi.useRealTimers(); }); test('real', async () => { await new Promise((resolve) => setTimeout(resolve, 1)); });",
    false,
    "testing",
    configuration(),
    "fixture.test.ts",
  );

  expect(result.status).toBe(1);
  expect(
    result.output.match(/Replace this fixed sleep with a signal/gu),
  ).toHaveLength(1);
});

test("keeps test.step setup when runNow defaults are replaced", () => {
  const result = lint(
    "test('fake', async () => { await test.step('setup', () => { vi.useFakeTimers(); }); await new Promise((resolve) => setTimeout(resolve, 1)); });",
    false,
    "testing",
    ruleConfiguration(directory, "testing/no-fixed-sleep", { runNow: [] }),
    "fixture.test.ts",
  );

  expect(result.status).toBe(0);
});

test("counts only real sleeps against a mixed file's allowance", () => {
  expect(
    lint(
      mixedTimers,
      false,
      "testing",
      configuration({ "0/fixture.test.ts": 1 }),
      "fixture.test.ts",
    ).status,
  ).toBe(0);
});

test("reports the real sleep count when a mixed file's allowance is stale", () => {
  const result = lint(
    mixedTimers,
    false,
    "testing",
    configuration({ "0/fixture.test.ts": 2 }),
    "fixture.test.ts",
  );

  expect(result.status).toBe(1);
  expect(result.output).toContain("This file now has 1 fixed sleeps");
});

test("counts a returned await expression only once", () => {
  expect(
    lint(
      "test('x', async () => { return await scheduler.wait(1); });",
      false,
      "testing",
      configuration({ "0/fixture.test.ts": 1 }),
      "fixture.test.ts",
    ).status,
  ).toBe(0);
});

test("accepts a file exactly at its allowlisted count", () => {
  expect(
    lint(
      twoSleeps,
      false,
      "testing",
      configuration({ "0/fixture.test.ts": 2 }),
      "fixture.test.ts",
    ).status,
  ).toBe(0);
});

test("rejects sleeps beyond a file's allowlisted count", () => {
  const result = lint(
    twoSleeps,
    false,
    "testing",
    configuration({ "0/fixture.test.ts": 1 }),
    "fixture.test.ts",
  );

  expect(result.status).toBe(1);
  expect(result.output).toContain("Replace this fixed sleep with a signal");
});

test("asks to lower an allowlist entry once its file has fewer sleeps", () => {
  const result = lint(
    "test('x', async () => { await operation(); });",
    false,
    "testing",
    configuration({ "0/fixture.test.ts": 1 }),
    "fixture.test.ts",
  );

  expect(result.status).toBe(1);
  expect(result.output).toContain("This file now has 0 fixed sleeps");
});

const timedWaits = [
  "test('x', async ({ page }) => { await page.waitForTimeout(5000); });",
  "export async function settle(page) { await page.waitForTimeout(SETTLE_MS); }",
  "export async function open(frame) { await frame.waitForLoadState('networkidle'); }",
  "test('x', async ({ page }) => { await page.goto(url, { waitUntil: 'networkidle' }); });",
  "await page.goto(url, { waitUntil: 'networkidle0' });",
  "test('x', async ({ page }) => { vi.useFakeTimers(); await page.waitForTimeout(1); });",
];

const signaledWaits = [
  "test('x', async ({ page }) => { await expect(page.getByText('Saved')).toBeVisible(); });",
  "test('x', async ({ page }) => { await page.waitForLoadState('domcontentloaded'); });",
  "test('x', async ({ page }) => { await page.goto(url, { waitUntil: 'load' }); });",
  "test('x', async ({ page }) => { await page.waitForResponse('**/api/save'); });",
  "const options = { waitUntil: idle };",
];

test.each(
  lintBatch(timedWaits, false, "testing", configuration(), "fixture.e2e.ts"),
)("rejects a timed Playwright wait anywhere: %s", (_, result) => {
  expect(result.status).toBe(1);
  expect(result.output).toContain("landmines(no-fixed-sleep)");
  expect(result.output).toContain("Replace this timed Playwright wait");
});

test.each(
  lintBatch(signaledWaits, false, "testing", configuration(), "fixture.e2e.ts"),
)("allows Playwright waits on page state: %s", (_, result) => {
  expect(result.status).toBe(0);
});

test("counts timed waits toward the file's allowlist entry", () => {
  expect(
    lint(
      "test('x', async ({ page }) => { await scheduler.wait(1); await page.waitForTimeout(1); });",
      false,
      "testing",
      configuration({ "0/fixture.e2e.ts": 2 }),
      "fixture.e2e.ts",
    ).status,
  ).toBe(0);
});

const storySleeps = [
  "export const Default = { play: () => Bun.sleep(50) };",
  "export const Default = { play() { return scheduler.wait(50); } };",
  "export const Default = { play: async () => { await new Promise((resolve) => setTimeout(resolve, 100)); } };",
  "export const Default = { async play() { await Bun.sleep(50); } };",
  "export const Default = { play: () => { Bun.sleepSync(50); } };",
  "export const Default = meta.story({ play: async ({ step }) => { await step('open', async () => { await scheduler.wait(10); }); } });",
  "const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)); export const Default = { play: async () => { await sleep(50); } };",
];

const storySignals = [
  "export const Default = { render: () => Bun.sleep(50) };",
  "export const Default = { play: async () => { vi.useFakeTimers(); await new Promise((resolve) => setTimeout(resolve, 1)); } };",
  "export const Default = { play: async () => { jest.useFakeTimers(); await new Promise((resolve) => setTimeout(resolve, 1)); } };",
  "export const Default = { play: async () => { await expect(canvas.getByText('Ready')).toBeVisible(); } };",
  "export const Default = { render: () => { Bun.sleepSync(10); return null; } };",
  "export const Default = { play: async () => { serve(async () => { await scheduler.wait(10); return new Response(); }); } };",
];

test.each(
  lintBatch(
    storySleeps,
    false,
    "testing",
    configuration(),
    "Button.stories.tsx",
  ),
)("rejects a fixed sleep in a Storybook play function: %s", (_, result) => {
  expect(result.status).toBe(1);
  expect(result.output).toContain("landmines(no-fixed-sleep)");
  expect(result.output).toContain("Replace this fixed sleep with a signal");
});

test.each(
  lintBatch(
    storySignals,
    false,
    "testing",
    configuration(),
    "Button.stories.tsx",
  ),
)("allows non-play code and signals in stories: %s", (_, result) => {
  expect(result.status).toBe(0);
});

test("keeps Jest fake clocks local to their tests", () => {
  const result = lint(
    mixedTimers.replaceAll("vi.", "jest."),
    false,
    "testing",
    configuration(),
    "fixture.test.ts",
  );

  expect(result.status).toBe(1);
  expect(
    result.output.match(/Replace this fixed sleep with a signal/gu),
  ).toHaveLength(1);
});

test.each(["vi", "jest"])(
  "keeps %s fake clocks local to their Storybook play functions",
  (framework) => {
    const result = lint(
      `export const Fake = { play: async () => { ${framework}.useFakeTimers(); await new Promise((resolve) => setTimeout(resolve, 1)); } }; export const Real = { play: async () => { await new Promise((resolve) => setTimeout(resolve, 1)); } };`,
      false,
      "testing",
      configuration(),
      "Button.stories.tsx",
    );

    expect(result.status).toBe(1);
    expect(
      result.output.match(/Replace this fixed sleep with a signal/gu),
    ).toHaveLength(1);
  },
);

const fixtures = {
  "sleep.fixture.ts":
    "export async function settle() { const { promise, resolve } = Promise.withResolvers<undefined>(); setTimeout(() => resolve(undefined), 50); await promise; }",
  "helpers.ts":
    "export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms)); export async function load(url: string) { await fetch(url); }",
  "timers.ts":
    'import { setTimeout as wait } from "node:timers/promises"; const pause = (ms: number) => wait(ms); export { pause as nap }; export default async function rest() { await Bun.sleep(5); }',
};

for (const [name, code] of Object.entries(fixtures)) {
  writeFileSync(join(directory, name), code);
}

function fromFixtures(name: string) {
  return `../../${basename(directory)}/${name}`;
}

test.each(
  lintBatch(
    [
      `import { test } from "vitest"; import { settle } from "${fromFixtures("sleep.fixture")}"; test("imported sleep", async () => { await settle(); });`,
      `import { sleep } from "${fromFixtures("helpers")}"; test("waits", async () => { await sleep(2_000); });`,
      `import { sleep as nap } from "${fromFixtures("helpers.ts")}"; beforeEach(async () => { await nap(5); });`,
      `import { nap } from "${fromFixtures("timers")}"; test("x", async () => { await nap(5); });`,
      `import rest from "${fromFixtures("timers")}"; test("x", async () => { await rest(); });`,
    ],
    false,
    "testing",
    configuration(),
    "fixture.test.ts",
  ),
)("rejects a sleep helper imported from a local module: %s", (_, result) => {
  expect(result.status).toBe(1);
  expect(result.output).toContain("Replace this fixed sleep with a signal");
});

test.each(
  lintBatch(
    [
      `import { load } from "${fromFixtures("helpers")}"; test("x", async () => { await load("/"); });`,
      `import { pause } from "${fromFixtures("timers")}"; test("x", async () => { await pause(5); });`,
      `import { sleep } from "${fromFixtures("missing")}"; test("x", async () => { await sleep(5); });`,
      'import { sleep } from "sleep-package"; test("x", async () => { await sleep(5); });',
      `import { sleep } from "${fromFixtures("helpers")}"; test("x", async () => { vi.useFakeTimers(); await sleep(5); });`,
      `import { sleep } from "${fromFixtures("helpers")}"; export async function retry() { await sleep(5); }`,
    ],
    false,
    "testing",
    configuration(),
    "fixture.test.ts",
  ),
)(
  "allows imported non-sleeping helpers, packages and fake timers: %s",
  (_, result) => {
    expect(result.status).toBe(0);
  },
);

test("reports a real-timer sleep after another test restores real timers", () => {
  const result = lint(
    'import { test, vi } from "vitest"; test("advances a fake clock", () => { vi.useFakeTimers(); vi.advanceTimersByTime(100); vi.useRealTimers(); }); test("waits on the real clock", async () => { await new Promise((resolve) => setTimeout(resolve, 100)); });',
    false,
    "testing",
    configuration(),
    "fixture.test.ts",
  );

  expect(result.status).toBe(1);
  expect(
    result.output.match(/Replace this fixed sleep with a signal/gu),
  ).toHaveLength(1);
});

test("reports sleeps in tests called through aliases, variables and tables", () => {
  const result = lint(
    [
      'import * as vitest from "vitest";',
      'import { test, test as check } from "vitest";',
      "const sleep = () => new Promise((resolve) => setTimeout(resolve, 100));",
      'test("test", async () => { await sleep(); });',
      'check("import renamed", async () => { await sleep(); });',
      "const assigned = test;",
      'assigned("assigned to a variable", async () => { await sleep(); });',
      "const { test: destructured } = vitest;",
      'destructured("destructured", async () => { await sleep(); });',
      'vitest["test"]("computed member", async () => { await sleep(); });',
      "const table = test.each([1]);",
      'table("table %s", async () => { await sleep(); });',
      'vitest.it("namespace member", async () => { await sleep(); });',
    ].join("\n"),
    false,
    "testing",
    configuration(),
    "fixture.test.ts",
  );

  expect(result.status).toBe(1);
  expect(
    result.output.match(/Replace this fixed sleep with a signal/gu),
  ).toHaveLength(7);
});

test.each(
  lintBatch(
    [
      'import { test as check } from "vitest"; check("fake", async () => { vi.useFakeTimers(); await scheduler.wait(1); });',
      'import { beforeEach as setup, test as check } from "vitest"; setup(() => { vi.useFakeTimers(); }); check("fake", async () => { await scheduler.wait(1); });',
      'import { check } from "./runner"; check("x", async () => { await scheduler.wait(1); });',
      'import * as runner from "./runner"; runner.check("x", async () => { await scheduler.wait(1); });',
      'const run = load; run("x", async () => { await scheduler.wait(1); });',
      'const { serve: check } = server; check("x", async () => { await scheduler.wait(1); });',
      'import * as vitest from "vitest"; vitest[name]("x", async () => { await scheduler.wait(1); });',
    ],
    false,
    "testing",
    configuration(),
    "fixture.test.ts",
  ),
)(
  "allows renamed tests under fake timers and non-test callees: %s",
  (_, result) => {
    expect(result.status).toBe(0);
  },
);
