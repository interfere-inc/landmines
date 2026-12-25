import { basename, dirname, relative, sep } from "node:path";

import { nearestGitRoot } from "../lib/project-path.ts";
import { otherRunner } from "./coverage.ts";

const testModule = /\.(?:test|fixture|test-utils)\.[cm]?[jt]sx?$/u;
export const testFile = /\.test\.[cm]?[jt]sx?$/u;
export const vitestConfig = /^vitest(?:\.[\w-]+)*\.config\.[cm]?[jt]s$/u;
const testDirectories = new Set(["test", "tests", "__tests__"]);

export function repositoryRoot(directory: string) {
  return nearestGitRoot(directory) ?? undefined;
}

export function inScope(filename: string, directory: string) {
  if (otherRunner.test(filename)) {
    return false;
  }

  return (
    testModule.test(filename) ||
    vitestConfig.test(basename(filename)) ||
    relative(directory, dirname(filename))
      .split(sep)
      .some((part) => testDirectories.has(part))
  );
}
