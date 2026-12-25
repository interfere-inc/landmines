import {
  mkdtempSync,
  rmSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vitest";

import { manifest } from "./turbo-inputs.ts";

let directory: string;

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "turbo-inputs-"));
});

afterEach(() => rmSync(directory, { recursive: true, force: true }));

test("caches parsed manifests and invalidates when package.json changes", () => {
  const target = join(directory, "package.json");

  writeFileSync(target, JSON.stringify({ name: "@pkg/alpha" }));

  const first = manifest(directory);

  expect(first).toStrictEqual({ name: "@pkg/alpha" });
  expect(manifest(directory)).toBe(first);

  writeFileSync(target, JSON.stringify({ name: "@pkg/bravo" }));

  const future = new Date(Date.now() + 5000);

  utimesSync(target, future, future);

  expect(manifest(directory)).toStrictEqual({ name: "@pkg/bravo" });
});

test("invalidates cached manifests when package.json is created or deleted", () => {
  const target = join(directory, "package.json");

  expect(manifest(directory)).toStrictEqual({});

  writeFileSync(
    target,
    JSON.stringify({ name: "@pkg/created", scripts: { test: "vitest run" } }),
  );

  expect(manifest(directory)).toStrictEqual({
    name: "@pkg/created",
    scripts: { test: "vitest run" },
  });

  unlinkSync(target);

  expect(manifest(directory)).toStrictEqual({});
});
