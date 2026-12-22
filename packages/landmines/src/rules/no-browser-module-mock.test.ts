import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";

import { lintBatch, ruleConfiguration } from "./rule.test-utils";

const directory = mkdtempSync(join(tmpdir(), "no-browser-module-mock-"));

const configuration = ruleConfiguration(
  directory,
  "testing/no-browser-module-mock",
);

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const mocks = [
  "vi.mock('some-lib/api');",
  "vi.mock(import('some-lib/api'));",
  "vi.mock('some-lib/api', { spy: true });",
  "vi.mock('some-lib/api', () => ({ report: vi.fn() }));",
  "vi.doMock('some-lib/api');",
  "vi.doMock(import('some-lib/api'), () => ({ report: vi.fn() }));",
  "vi['mock']('some-lib/api');",
  "await vi.doMock('some-lib/api', { spy: true });",
];

const allowed = [
  "const transport = new RecordingTransport();",
  "const client = createClient({ transport });",
  "vi.spyOn(console, 'warn').mockImplementation(() => {});",
  "vi.fn().mockResolvedValue('x');",
  "vi.unmock('some-lib/api');",
  "mocks.vi.mock('some-lib/api');",
  "other.mock('some-lib/api');",
];

test.each(
  lintBatch(mocks, false, "testing", configuration, "fixture.browser.test.ts"),
)("reports a module mock in a browser test: %s", (_, result) => {
  expect(result.status).toBe(1);

  expect(result.output).toContain("landmines(no-browser-module-mock)");

  expect(result.output).toContain("shard order");
});

test.each(
  lintBatch(mocks, false, "testing", configuration, "fixture.browser.test.tsx"),
)("reports a module mock in a browser component test: %s", (_, result) => {
  expect(result.status).toBe(1);
});

test.each(
  lintBatch(
    allowed,
    false,
    "testing",
    configuration,
    "fixture.browser.test.ts",
  ),
)("accepts fakes that are not module mocks: %s", (_, result) => {
  expect(result.status).toBe(0);
});

test.each(lintBatch(mocks, false, "testing", configuration, "fixture.test.ts"))(
  "leaves node-mode test files alone: %s",
  (_, result) => {
    expect(result.status).toBe(0);
  },
);
