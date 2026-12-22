import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";

import { lintBatch, ruleConfiguration } from "./rule.test-utils";

const directory = mkdtempSync(join(tmpdir(), "no-early-focus-assertion-"));

const configuration = ruleConfiguration(
  directory,
  "testing/no-early-focus-assertion",
);

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const early = [
  "await userEvent.keyboard('{Escape}');\nawait expect.element(trigger).toHaveFocus();",
  "await page.keyboard.press('Escape');\nawait expect(trigger).toHaveFocus();",
  "await userEvent.keyboard('{Escape}');\nawait settle();\nawait expect.element(trigger).toHaveFocus();",
  "fireEvent.keyDown(dialog, { key: 'Escape' });\nawait expect.element(trigger).toHaveFocus();",
  "test('closes', async () => {\n  await trigger.click();\n  await userEvent.keyboard('{Escape}');\n  await expect.element(trigger).toHaveFocus();\n});",
  "await userEvent.keyboard(`{Escape}`);\nawait expect.element(trigger).toHaveFocus();",
];

const timely = [
  "await userEvent.keyboard('{Escape}');\nawait expect.element(menu).not.toBeInTheDocument();\nawait expect.element(trigger).toHaveFocus();",
  "await page.keyboard.press('Escape');\nawait expect.element(screen.getByRole('menu')).not.toBeInTheDocument();\nawait expect.element(trigger).toHaveFocus();",
  "await expect.element(trigger).toHaveFocus();",
  "await userEvent.keyboard('{Escape}');\nawait expect.element(trigger).not.toHaveFocus();",
  "await userEvent.keyboard('{Escape}');\nawait expect.element(trigger).toHaveTextContent('open');",
  "await page.keyboard.press('Enter');\nawait expect.element(trigger).toHaveFocus();",
  "await userEvent.type(input, 'Escape room');\nawait expect.element(trigger).toHaveFocus();",
  "await expect.element(menu).not.toBeInTheDocument();\nawait expect.element(trigger).toHaveFocus();",
];

test.each(
  lintBatch(early, false, "testing", configuration, "fixture.browser.test.ts"),
)(
  "reports focus asserted before the popup's removal is awaited: %s",
  (_, result) => {
    expect(result.status).toBe(1);

    expect(result.output).toContain("landmines(no-early-focus-assertion)");

    expect(result.output).toContain("races the close");
  },
);

test.each(
  lintBatch(timely, false, "testing", configuration, "fixture.browser.test.ts"),
)("accepts focus asserted after the removal is awaited: %s", (_, result) => {
  expect(result.status).toBe(0);
});

test.each(lintBatch(early, false, "testing", configuration, "fixture.test.ts"))(
  "leaves node-mode test files alone: %s",
  (_, result) => {
    expect(result.status).toBe(0);
  },
);
