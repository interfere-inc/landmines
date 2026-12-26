import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test } from "vitest";

import { lintOpenDocument } from "./lsp.test-utils";

let directory: string;

beforeEach(() => {
  directory = realpathSync(mkdtempSync(join(tmpdir(), "unsaved-lsp-")));

  mkdirSync(join(directory, ".git"));

  write("package.json", JSON.stringify({ workspaces: ["packages/*"] }));

  write(
    "packages/app/package.json",
    JSON.stringify({ name: "app", scripts: { test: "vitest run" } }),
  );

  write("packages/app/src/value.ts", "export const value = 1;");
});

afterEach(() => rmSync(directory, { recursive: true, force: true }));

function write(filename: string, content: string) {
  const target = join(directory, filename);

  mkdirSync(dirname(target), { recursive: true });

  writeFileSync(target, content);
}

function enable(rules: Record<string, unknown>) {
  write(
    ".oxlintrc.json",
    JSON.stringify({
      categories: { correctness: "off" },
      jsPlugins: [
        {
          name: "landmines",
          specifier: fileURLToPath(new URL("../plugin.ts", import.meta.url)),
        },
      ],
      rules: Object.fromEntries(
        Object.entries(rules).map(([rule, options]) => [
          `landmines/${rule}`,
          options,
        ]),
      ),
    }),
  );
}

test.each([
  ["declared-test-inputs", "packages/app/src/new.test.ts", {}],
  ["declared-test-inputs", "packages/app/fresh/new.ts", {}],
  ["max-files-per-directory", "packages/app/fresh/new.ts", {}],
  ["no-prefix-cluster", "packages/app/fresh/new.ts", {}],
  [
    "no-scripts-directory",
    "packages/app/scripts/new.ts",
    { allow: { "packages/app/scripts": 1 } },
  ],
  [
    "test-dir-only-cross-functional",
    "packages/app/fresh/test/new.test.ts",
    { allow: { "packages/app/fresh/test": 1 } },
  ],
])("%s accepts the unsaved document %s", async (rule, filename, options) => {
  enable({ [rule]: ["error", options] });

  await expect(
    lintOpenDocument(directory, filename, "export const fresh = 1;"),
  ).resolves.toStrictEqual([]);
});

test("test-dir-only-cross-functional reports an unsaved unit test", async () => {
  enable({ "test-dir-only-cross-functional": "error" });

  const diagnostics = await lintOpenDocument(
    directory,
    "packages/app/test/new.test.ts",
    'import { value } from "../src/value"; export { value };',
  );

  expect(diagnostics).toHaveLength(1);
  expect(diagnostics[0]).toContain("This test imports its package's source");
});

test("test-dir-only-cross-functional reads the open document instead of the saved file", async () => {
  enable({ "test-dir-only-cross-functional": "error" });

  write(
    "packages/app/test/open.test.ts",
    'import { value } from "../src/value"; export { value };',
  );

  await expect(
    lintOpenDocument(
      directory,
      "packages/app/test/open.test.ts",
      "export const blackBox = 1;",
    ),
  ).resolves.toStrictEqual([]);
});

test("declared-test-inputs keeps other reports on an unsaved document", async () => {
  enable({ "declared-test-inputs": "error", "no-flake-masking": "error" });

  const diagnostics = await lintOpenDocument(
    directory,
    "packages/app/src/new.test.ts",
    'test("loads", { retry: 2 }, async () => {});',
  );

  expect(diagnostics).toHaveLength(1);
  expect(diagnostics[0]).toContain("Do not retry tests");
});
