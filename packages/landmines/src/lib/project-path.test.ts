import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, test } from "vitest";

import { isTestFile } from "./size-policy.ts";
import { isTestSupportFile } from "./test-file.ts";

const binary = fileURLToPath(
  new URL("../../node_modules/.bin/oxlint", import.meta.url),
);

const root = mkdtempSync(join(tmpdir(), "project-path-"));

afterAll(() => rmSync(root, { recursive: true, force: true }));

const rules = {
  "no-silent-catch": "error",
  "max-file-lines": ["error", { max: 2 }],
  "max-exports-per-module": ["error", { max: 1 }],
  "max-files-per-directory": ["error", { max: 1 }],
  "no-shared-signal": "error",
  "no-unsignaled-poll": "error",
  "no-test-doubles": "error",
};

const sources = {
  "src/save.ts":
    "declare const save: () => Promise<void>;\n\nexport const deadline = AbortSignal.timeout(5000);\n\nvoid save().catch(() => undefined);\n",
  "src/wait.ts":
    "declare const ready: () => boolean;\ndeclare const sleep: (ms: number) => Promise<void>;\n\nexport const waitUntilReady = async () => {\n  const deadline = Date.now() + 5000;\n\n  while (Date.now() < deadline && !ready()) {\n    await sleep(50);\n  }\n};\n",
  "src/two.ts": "export const a = 1;\nexport const b = 2;\n",
  "src/env.ts":
    'export const env = { CACHE: { get: async () => "x" } } as unknown as Env;\n',
  "e2e/signal.ts": "export const deadline = AbortSignal.timeout(5000);\n",
};

function project(parent: string, marker: "package.json" | ".git") {
  const directory = join(mkdtempSync(join(root, "case-")), parent, "app");

  for (const [name, content] of Object.entries(sources)) {
    mkdirSync(dirname(join(directory, name)), { recursive: true });

    writeFileSync(join(directory, name), content);
  }

  if (marker === ".git") {
    mkdirSync(join(directory, ".git"));

    writeFileSync(join(directory, "e2e/package.json"), "{}\n");
  } else {
    writeFileSync(join(directory, "package.json"), "{}\n");
  }

  return directory;
}

function counts(directory: string) {
  const config = join(directory, "oxlint.json");

  writeFileSync(
    config,
    JSON.stringify({
      categories: { correctness: "off" },
      jsPlugins: [
        {
          name: "landmines",
          specifier: fileURLToPath(new URL("../plugin.ts", import.meta.url)),
        },
      ],
      rules: Object.fromEntries(
        Object.entries(rules).map(([rule, setting]) => [
          `landmines/${rule}`,
          setting,
        ]),
      ),
    }),
  );

  const result = spawnSync(
    binary,
    ["--config", config, "--threads", "1", "--format", "json", "src", "e2e"],
    { cwd: directory, encoding: "utf8", timeout: 15_000 },
  );

  expect(result.stderr).toBe("");

  const { diagnostics } = JSON.parse(result.stdout) as {
    diagnostics: { code: string }[];
  };

  return Object.fromEntries(
    Object.keys(rules).map((rule) => [
      rule,
      diagnostics.filter(({ code }) => code === `landmines(${rule})`).length,
    ]),
  );
}

const expected = {
  "no-silent-catch": 1,
  "max-file-lines": 2,
  "max-exports-per-module": 1,
  "max-files-per-directory": 1,
  "no-shared-signal": 1,
  "no-unsignaled-poll": 0,
  "no-test-doubles": 0,
};

test.each([
  ["work", "package.json"],
  ["tests", "package.json"],
  ["test", "package.json"],
  ["__tests__", ".git"],
  ["e2e", ".git"],
] as const)(
  "checks only the path inside a project under %s marked by %s",
  (parent, marker) => {
    expect(counts(project(parent, marker))).toStrictEqual(expected);
  },
);

test.each([
  ["tests/app/src/save.ts", false],
  ["tests/app/e2e/signal.ts", true],
  ["tests/app/src/save.test.ts", true],
] as const)(
  "classifies %s by the segments below the project root",
  (path, support) => {
    const directory = project("tests", "package.json");
    const file = join(dirname(dirname(directory)), path);

    expect(isTestSupportFile(file)).toBe(support);
    expect(isTestFile(file)).toBe(support);
  },
);

test.each([
  ["src/tests/helper.ts", true],
  ["src/helper.ts", false],
])("keeps relative paths as they are: %s", (path, support) => {
  expect(isTestSupportFile(path)).toBe(support);
  expect(isTestFile(path)).toBe(support);
});
