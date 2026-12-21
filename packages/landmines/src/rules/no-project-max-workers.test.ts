import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";

import { lintBatch, ruleConfiguration } from "./rule.test-utils";

function fixtureResult(
  results: ReadonlyMap<string, ReturnType<typeof lintBatch>[number][1]>,
  code: string,
) {
  const result = results.get(code);

  if (!result) {
    throw new Error(`Missing lint fixture: ${code}`);
  }

  return result;
}

const directory = mkdtempSync(join(tmpdir(), "no-project-max-workers-"));

const configuration = ruleConfiguration(
  directory,
  "testing/no-project-max-workers",
);

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const results = new Map(
  lintBatch(
    ["export default { test: { name: 'worker', maxWorkers: 1 } };"],
    false,
    "testing",
    configuration,
    "vite.config.ts",
  ),
);

test.each(
  lintBatch(
    [
      "export default { test: { name: 'worker', maxWorkers: 1 } };",
      "export default defineConfig({ test: { maxWorkers: 2, name: 'worker' } });",
      "export default { test: { 'name': 'worker', 'maxWorkers': 1 } };",
      "export default { ['test']: { ['name']: 'worker', ['maxWorkers']: 1 } };",
      "export default { test: { projects: [{ test: { name: 'worker', maxWorkers: 1 } }, { test: { name: 'unit' } }] } };",
      "export default { test: { projects: [defineProject({ test: { name: 'worker', maxWorkers: 1, sequence: { groupOrder: 1 } } }), { test: { name: 'unit', sequence: { groupOrder: 1 } } }] } };",
    ],
    false,
    "testing",
    configuration,
    "vitest.worker.config.mts",
  ),
)("rejects maxWorkers in a project that shares its group: %s", (_, result) => {
  expect(result.status).toBe(1);
  expect(result.output).toContain("landmines(no-project-max-workers)");
  expect(result.output).toContain("fileParallelism: false");
});

test.each(
  lintBatch(
    [
      "export default { test: { maxWorkers: 1 } };",
      "export default { test: { name: 'worker', fileParallelism: false } };",
      "export default { test: { name: 'worker' } };",
      "export default { other: { name: 'worker', maxWorkers: 1 } };",
      "export default { test: config };",
      "export default { test: { name: 'worker', ...options } };",
      "export default { test: { [name]: 'worker', maxWorkers: 1 } };",
      "export default { test: { name: 'root', maxWorkers: 2 } };",
      "export default defineConfig({ test: { name: 'root', maxWorkers: 2, projects: ['packages/*'] } });",
      "export default { test: { projects: [{ test: { name: 'db', maxWorkers: 2, sequence: { groupOrder: 1 } } }, { test: { name: 'unit', maxWorkers: 3 } }] } };",
      "export default { test: { projects: [{ test: { name: 'db', maxWorkers: 2, sequence: { groupOrder: 1 } } }, { test: { name: 'api', maxWorkers: 3, sequence: { groupOrder: 2 } } }] } };",
      "export default { test: { projects: [{ test: { name: 'db', maxWorkers: 2, sequence: { groupOrder: order } } }, { test: { name: 'unit' } }] } };",
      "export default { test: { projects: [{ test: { name: 'worker', maxWorkers: 1 } }] } };",
    ],
    false,
    "testing",
    configuration,
    "vitest.config.ts",
  ),
)(
  "allows root concurrency, serial projects and projects in their own group: %s",
  (_, result) => {
    expect(result.status).toBe(0);
  },
);

test.each(
  lintBatch(
    [
      "export default { test: { name: 'worker', maxWorkers: 1, sequence: { groupOrder: 2 } } };",
    ],
    false,
    "testing",
    configuration,
    "vitest.worker.config.mts",
  ),
)("allows a project file that sets its own group order: %s", (_, result) => {
  expect(result.status).toBe(0);
});

test("does not constrain unrelated configuration", () => {
  expect(
    fixtureResult(
      results,
      "export default { test: { name: 'worker', maxWorkers: 1 } };",
    ).status,
  ).toBe(0);
});
