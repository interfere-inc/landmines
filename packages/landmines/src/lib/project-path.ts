import { existsSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";

const gitRoots = new Map<string, string | null>();
const packageRoots = new Map<string, string | null>();

function nearest(
  start: string,
  marker: string,
  cache: Map<string, string | null>,
) {
  const visited: string[] = [];
  let directory = start;
  let found = cache.get(directory);

  while (found === undefined) {
    visited.push(directory);

    const parent = dirname(directory);

    if (existsSync(join(directory, marker))) {
      found = directory;
    } else if (parent === directory) {
      found = null;
    } else {
      directory = parent;
      found = cache.get(directory);
    }
  }

  for (const entry of visited) {
    cache.set(entry, found);
  }

  return found;
}

export function nearestGitRoot(directory: string) {
  return nearest(directory, ".git", gitRoots);
}

export function nearestPackageRoot(directory: string) {
  return nearest(directory, "package.json", packageRoots);
}

export function projectRoot(path: string) {
  const directory = dirname(path);

  return nearestGitRoot(directory) ?? nearestPackageRoot(directory);
}

export function projectSegments(path: string) {
  const root = isAbsolute(path) ? projectRoot(path) : null;
  const inside = root === null ? path : relative(root, path);

  return inside.replaceAll("\\", "/").split("/");
}
