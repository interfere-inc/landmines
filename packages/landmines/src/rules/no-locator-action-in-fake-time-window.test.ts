import { expect, test } from "vitest";

import { lint } from "./rule.test-utils";

const target = "testing/no-locator-action-in-fake-time-window" as const;

test("allows date-only fake timers", () => {
  const result = lint(
    `
      test("date-only fake timers are allowed", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        await page.getByRole("textbox").fill("example.test");
        await vi.advanceTimersByTimeAsync(100);
      });
    `,
    false,
    target,
  );

  expect(result.status).toBe(0);
});

test("allows fake timers without timing-boundary advance", () => {
  const result = lint(
    `
      test("no timing-boundary advance is allowed", async () => {
        vi.useFakeTimers();
        await page.getByRole("button").click();
      });
    `,
    false,
    target,
  );

  expect(result.status).toBe(0);
});

test("allows locator actions after useRealTimers", () => {
  const result = lint(
    `
      test("action after useRealTimers is allowed", async () => {
        vi.useFakeTimers();
        vi.useRealTimers();
        await page.getByRole("button").click();
        await vi.advanceTimersByTimeAsync(100);
      });
    `,
    false,
    target,
  );

  expect(result.status).toBe(0);
});

test("allows keyboard actions under fake timers", () => {
  const result = lint(
    `
      test("keyboard actions are not flagged", async () => {
        vi.useFakeTimers();
        await userEvent.keyboard("hello");
        await userEvent.tab();
        await vi.advanceTimersByTimeAsync(100);
      });
    `,
    false,
    target,
  );

  expect(result.status).toBe(0);
});

test("flags fill under fake timeout timers with advanceTimersByTimeAsync", () => {
  const result = lint(
    `
      test("flags fill under fake timeout timers with advanceTimersByTimeAsync", async () => {
        vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
        await page.getByRole("textbox").fill("example.test");
        await vi.advanceTimersByTimeAsync(399);
        expect(requests).toHaveLength(0);
        await vi.advanceTimersByTimeAsync(1);
      });
    `,
    false,
    target,
  );

  expect(result.status).not.toBe(0);
  expect(result.output).toContain("fill");
});

test("flags chained locator click under default fake timers", () => {
  const result = lint(
    `
      test("flags chained locator click under default fake timers", async () => {
        vi.useFakeTimers();
        await page.locator("button").first().click();
        vi.advanceTimersByTime(500);
      });
    `,
    false,
    target,
  );

  expect(result.status).not.toBe(0);
  expect(result.output).toContain("click");
});

test("flags hover when fake timers are enabled in beforeEach", () => {
  const result = lint(
    `
      describe("suite", () => {
        beforeEach(() => {
          vi.useFakeTimers({ toFake: ["requestAnimationFrame"] });
        });

        test("flags hover when fake timers are enabled in beforeEach", async () => {
          await page.getByText("Menu").hover();
          await vi.runOnlyPendingTimersAsync();
        });
      });
    `,
    false,
    target,
  );

  expect(result.status).not.toBe(0);
  expect(result.output).toContain("hover");
});
