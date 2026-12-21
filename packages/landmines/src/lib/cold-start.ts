import { traverse } from "@babel/types";
import type { Node } from "@babel/types";

import {
  exportedFunction,
  localFunction,
  localModule,
} from "./local-module.ts";
import type {
  ImportBinding,
  LocalFunction,
  LocalModule,
} from "./local-module.ts";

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

const testcontainers = /^(?:testcontainers|@testcontainers\/.+)$/u;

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

  return builders.some(
    ({ from, name }) => from === binding.module && name === binding.name,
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

const coldExports = new WeakMap<LocalModule, Map<string, boolean>>();

function containerStart(facts: LocalModule, receiver: Node) {
  let current: Node | undefined = receiver;

  for (let depth = 0; current !== undefined && depth < 20; depth += 1) {
    if (current.type === "NewExpression") {
      return (
        current.callee.type === "Identifier" &&
        testcontainers.test(
          facts.imports.get(current.callee.name)?.module ?? "",
        )
      );
    }

    if (
      current.type === "CallExpression" &&
      current.callee.type === "MemberExpression"
    ) {
      current = current.callee.object;
    } else if (current.type === "AwaitExpression") {
      current = current.argument;
    } else if (current.type === "Identifier") {
      current = facts.initializers.get(current.name);
    } else {
      return false;
    }
  }

  return false;
}

function coldCallee(
  facts: LocalModule,
  callee: Node,
  builders: readonly Builder[],
): boolean {
  if (callee.type === "CallExpression") {
    const [target] = callee.arguments;
    const inner = callee.callee;

    const promisify =
      inner.type === "MemberExpression"
        ? inner.object.type === "Identifier" &&
          inner.property.type === "Identifier" &&
          isPromisify(
            facts.imports.get(inner.object.name) ?? null,
            inner.property.name,
          )
        : inner.type === "Identifier" &&
          isPromisify(facts.imports.get(inner.name) ?? null);

    return (
      promisify &&
      target !== undefined &&
      target.type !== "SpreadElement" &&
      target.type !== "ArgumentPlaceholder" &&
      coldCallee(facts, target, builders)
    );
  }

  if (callee.type === "Identifier") {
    const binding = facts.imports.get(callee.name);

    if (binding) {
      return startsDirectly(binding, builders);
    }

    const init = facts.initializers.get(callee.name);

    return init?.type === "CallExpression" && coldCallee(facts, init, builders);
  }

  if (
    callee.type !== "MemberExpression" ||
    callee.computed ||
    callee.property.type !== "Identifier"
  ) {
    return false;
  }

  const { name } = callee.property;

  if (name === "start" && containerStart(facts, callee.object)) {
    return true;
  }

  if (callee.object.type !== "Identifier") {
    return false;
  }

  const receiver = callee.object.name;

  if (receiver === "Bun") {
    return name === "spawn" || name === "spawnSync";
  }

  const binding = facts.imports.get(receiver);

  return binding !== undefined && startsMember(binding, name, builders);
}

function coldFunction(
  facts: LocalModule,
  start: LocalFunction,
  builders: readonly Builder[],
  seen: Set<Node>,
): boolean {
  if (seen.has(start)) {
    return false;
  }

  seen.add(start);

  let cold = false;

  traverse(start.body, (node) => {
    if (cold) {
      return;
    }

    if (node.type === "TaggedTemplateExpression") {
      cold = coldCallee(facts, node.tag, builders);

      return;
    }

    if (node.type !== "CallExpression" && node.type !== "NewExpression") {
      return;
    }

    const { callee } = node;

    if (coldCallee(facts, callee, builders)) {
      cold = true;

      return;
    }

    if (callee.type !== "Identifier") {
      return;
    }

    const local = localFunction(facts, callee);

    if (local) {
      cold = coldFunction(facts, local, builders, seen);

      return;
    }

    const binding = facts.imports.get(callee.name);
    const target = binding && localModule(facts.path, binding.module);

    if (binding && target && binding.name !== "*") {
      const imported = exportedFunction(target, binding.name, undefined);

      cold =
        imported !== undefined &&
        coldFunction(target, imported, builders, seen);
    }
  });

  return cold;
}

export function coldExport(
  facts: LocalModule,
  name: string,
  member: string | undefined,
  builders: readonly Builder[],
) {
  const key = `${name}\0${member ?? ""}\0${JSON.stringify(builders)}`;
  const cached = coldExports.get(facts)?.get(key);

  if (cached !== undefined) {
    return cached;
  }

  const start = exportedFunction(facts, name, member);

  const cold =
    start !== undefined && coldFunction(facts, start, builders, new Set());

  coldExports.set(
    facts,
    new Map([...(coldExports.get(facts) ?? []), [key, cold]]),
  );

  return cold;
}
