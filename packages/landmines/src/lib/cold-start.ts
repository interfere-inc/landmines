export interface ImportBinding {
  module: string;
  name: string;
}

export interface Builder {
  from: string;
  name: string;
}

export const defaultBuilders: readonly Builder[] = [
  { from: "vite", name: "build" },
  { from: "esbuild", name: "build" },
  { from: "esbuild", name: "buildSync" },
  { from: "rolldown", name: "build" },
  { from: "tsdown", name: "build" },
  { from: "webpack", name: "default" },
  { from: "webpack", name: "webpack" },
];

const processes = new Set([
  "spawn",
  "spawnSync",
  "exec",
  "execSync",
  "execFile",
  "execFileSync",
  "fork",
]);

const childProcess = /^(?:node:)?child_process$/u;

const playwright = new Set([
  "playwright",
  "@playwright/test",
  "playwright-core",
]);

const vitestStarts = new Set(["createVitest", "startVitest"]);

const wranglerStarts = new Set(["unstable_dev", "unstable_startWorker"]);

const moduleObjects = new Set(["*", "default"]);

export function startsDirectly(
  binding: ImportBinding,
  builders: readonly Builder[],
) {
  if (childProcess.test(binding.module)) {
    return processes.has(binding.name);
  }

  if (binding.module === "execa") {
    return ["execa", "execaSync", "$", "*", "default"].includes(binding.name);
  }

  if (binding.module === "vitest/node") {
    return vitestStarts.has(binding.name);
  }

  if (binding.module === "miniflare") {
    return binding.name === "Miniflare";
  }

  if (binding.module === "wrangler") {
    return wranglerStarts.has(binding.name);
  }

  return (
    binding.name === "generateProject" ||
    builders.some(
      ({ from, name }) => from === binding.module && name === binding.name,
    )
  );
}

export function startsMember(
  binding: ImportBinding,
  member: string,
  builders: readonly Builder[],
) {
  if (childProcess.test(binding.module)) {
    return processes.has(member);
  }

  if (playwright.has(binding.module)) {
    return (
      member === "launch" &&
      ["chromium", "firefox", "webkit"].includes(binding.name)
    );
  }

  if (binding.module === "vitest/node") {
    return vitestStarts.has(member);
  }

  if (binding.module === "wrangler") {
    return wranglerStarts.has(member);
  }

  return (
    moduleObjects.has(binding.name) &&
    builders.some(
      ({ from, name }) => from === binding.module && name === member,
    )
  );
}

export function isPromisify(binding: ImportBinding | null, member?: string) {
  return (
    /^(?:node:)?util$/u.test(binding?.module ?? "") &&
    (member ?? binding?.name) === "promisify"
  );
}
