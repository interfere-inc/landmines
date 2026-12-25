import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";

import { fileImports, packageDirectory } from "./test-owner.ts";

let directory: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "test-owner-"));
});

afterEach(() => rmSync(directory, { recursive: true, force: true }));

test("caches file imports and invalidates when mtime changes", () => {
  const target = join(directory, "helper.ts");

  writeFileSync(target, 'import "./alpha";\n');

  const first = fileImports(target);

  expect(first).toStrictEqual([{ specifier: "./alpha", mode: "import" }]);
  expect(fileImports(target)).toBe(first);

  writeFileSync(target, 'import "./bravo";\n');

  const future = new Date(Date.now() + 5000);

  utimesSync(target, future, future);

  expect(fileImports(target)).toStrictEqual([
    { specifier: "./bravo", mode: "import" },
  ]);
});

test("invalidates cached syntax errors when a file is fixed", () => {
  const target = join(directory, "broken.ts");

  writeFileSync(target, "export const broken = ;\n");

  expect(fileImports(target)).toBeUndefined();

  writeFileSync(target, 'import "./recovered";\n');

  const future = new Date(Date.now() + 5000);

  utimesSync(target, future, future);

  expect(fileImports(target)).toStrictEqual([
    { specifier: "./recovered", mode: "import" },
  ]);
});

test("resolves the nearest package directory across nested folders", () => {
  writeFileSync(join(directory, "package.json"), "{}\n");

  const first = join(directory, "src/feature/a");
  const second = join(directory, "src/feature/b");

  mkdirSync(first, { recursive: true });
  mkdirSync(second, { recursive: true });

  expect(packageDirectory(first)).toBe(directory);
  expect(packageDirectory(second)).toBe(directory);
});
