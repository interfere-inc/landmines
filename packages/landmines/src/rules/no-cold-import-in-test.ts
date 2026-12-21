import { isAbsolute } from "node:path";
import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";
import { traverse } from "@babel/types";
import type { Node } from "@babel/types";
import { z } from "zod";

import { allowlistSchema, reportAllowed } from "../lib/allowlist.ts";
import { imported } from "../lib/import-binding.ts";
import {
  exportedFunction,
  localFunction,
  localModule,
} from "../lib/local-module.ts";
import type { LocalFunction, LocalModule } from "../lib/local-module.ts";
import { isTestSupportFile } from "../lib/test-file.ts";
import { resolveSource } from "../lib/test-owner.ts";

type FunctionNode = ESTree.ArrowFunctionExpression | ESTree.Function;

type Owner = "test" | "warm" | "warmHook" | "hook" | { helper: string };

interface Load {
  node: ESTree.ImportExpression;
  key: string;
}

interface Reach {
  node: ESTree.CallExpression;
  targets: string[];
}

const lazyCache = new WeakMap<LocalModule, Map<string, string[]>>();

const warmers = new Set(["describe", "suite"]);

const tests = new Set(["test", "it"]);

const warmHooks = new Set(["beforeAll"]);

const hooks = new Set([
  "beforeEach",
  "afterEach",
  "afterAll",
  "onTestFinished",
  "onTestFailed",
  "aroundEach",
  "extend",
]);

function callRoot(node: ESTree.Node) {
  let current = node;

  while (true) {
    if (current.type === "CallExpression") {
      current = current.callee;
    } else if (current.type === "MemberExpression") {
      current = current.object;
    } else if (current.type === "TaggedTemplateExpression") {
      current = current.tag;
    } else {
      return current.type === "Identifier" ? current.name : undefined;
    }
  }
}

function calleeMember(node: ESTree.Node) {
  return node.type === "MemberExpression" &&
    !node.computed &&
    node.property.type === "Identifier"
    ? node.property.name
    : undefined;
}

function functionName(node: FunctionNode) {
  if (node.type === "FunctionDeclaration") {
    return node.id?.name;
  }

  const { parent } = node;

  return parent.type === "VariableDeclarator" && parent.id.type === "Identifier"
    ? parent.id.name
    : undefined;
}

function ownerOf(node: FunctionNode, support: boolean) {
  const call = node.parent;

  if (call.type === "CallExpression" && call.arguments.includes(node)) {
    const root = callRoot(call.callee) ?? "";
    const testApi = support || tests.has(root) || warmers.has(root);
    const member = testApi ? (calleeMember(call.callee) ?? "") : "";

    if (hooks.has(root) || hooks.has(member)) {
      return "hook";
    }

    if (warmHooks.has(root) || warmHooks.has(member)) {
      return "warmHook";
    }

    if (warmers.has(root)) {
      return "warm";
    }

    if (tests.has(root)) {
      return "test";
    }
  }

  const helper = functionName(node);

  return helper === undefined ? undefined : { helper };
}

function moduleKey(specifier: string) {
  return specifier.replace(/\.[cm]?[jt]sx?$/u, "");
}

function specifierOf(source: ESTree.Expression) {
  if (source.type === "Literal") {
    return source.value;
  }

  return source.type === "TemplateLiteral" && source.expressions.length === 0
    ? source.quasis[0]?.value.cooked
    : undefined;
}

function importedKey(node: ESTree.ImportExpression) {
  const specifier = z.string().safeParse(specifierOf(node.source));

  return specifier.success ? moduleKey(specifier.data) : undefined;
}

function babelSpecifier(node: Node) {
  if (node.type === "StringLiteral") {
    return node.value;
  }

  return node.type === "TemplateLiteral" && node.expressions.length === 0
    ? node.quasis[0]?.value.cooked
    : undefined;
}

function lazyTargets(facts: LocalModule, start: LocalFunction) {
  const loaded = new Set(
    facts.staticImports.map((specifier) =>
      resolveSource(facts.path, specifier),
    ),
  );

  const targets = new Set<string>();
  const seen = new Set<Node>();
  const queue = [start];

  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    if (seen.has(next)) {
      continue;
    }

    seen.add(next);

    traverse(next.body, (node) => {
      if (node.type === "ImportExpression") {
        const specifier = babelSpecifier(node.source);
        const target =
          specifier === undefined || specifier === null
            ? undefined
            : resolveSource(facts.path, specifier);

        if (target !== undefined && !loaded.has(target)) {
          targets.add(target);
        }
      } else if (
        node.type === "CallExpression" &&
        node.callee.type === "Identifier"
      ) {
        const local = localFunction(facts, node.callee);

        if (local) {
          queue.push(local);
        }
      }
    });
  }

  return [...targets];
}

function lazyImports(
  facts: LocalModule,
  name: string,
  member: string | undefined,
) {
  const key = `${name}\0${member ?? ""}`;
  const cached = lazyCache.get(facts)?.get(key);

  if (cached) {
    return cached;
  }

  const start = exportedFunction(facts, name, member);
  const targets = start ? lazyTargets(facts, start) : [];

  lazyCache.set(
    facts,
    new Map([...(lazyCache.get(facts) ?? []), [key, targets]]),
  );

  return targets;
}

function reachable(roots: Set<string>, calls: Map<string, Set<string>>) {
  const seen = new Set<string>();
  const queue = [...roots];

  for (let name = queue.pop(); name !== undefined; name = queue.pop()) {
    if (!seen.has(name)) {
      seen.add(name);

      queue.push(...(calls.get(name) ?? []));
    }
  }

  return seen;
}

export const noColdImportInTest = defineRule({
  meta: {
    type: "problem",
    schema: allowlistSchema,
    docs: {
      description:
        "Keep the first, cold dynamic import of a module outside test assertion budgets.",
    },
    messages: {
      coldCall:
        "This call reaches a dynamic import() in an imported module that nothing at module scope, in describe or in beforeAll of this file loads first, so the 5 s test budget measures a cold module load and fails under CI load. Import the same module once at module scope or in beforeAll.",
      cold: "Only a test reaches this dynamic import, so the 5 s test budget measures a cold module load instead of the assertion and fails under CI load. Import the same specifier once at module scope or in describe; vi.resetModules() re-imports in tests then only re-evaluate it.",
      coldHook:
        "This dynamic import runs inside a hook, so a cold module load competes with the hook's own timeout instead of the assertion it sets up for. Import the same specifier once at module scope or in describe; vi.resetModules() re-imports in tests then only re-evaluate it.",
      stale:
        "This file now has {{count}} cold imports in tests; lower its no-cold-import-in-test allowlist entry for {{path}} to {{count}}, or remove the entry at 0.",
    },
  },
  create(context) {
    const support = isTestSupportFile(context.physicalFilename);
    const stack: (Owner | undefined)[] = [];
    const warm = new Set<string>();
    const inTests: Load[] = [];
    const inHooks: Load[] = [];
    const inHelpers = new Map<string, Load[]>();
    const calls = new Map<string, Set<string>>();
    const fromTests = new Set<string>();
    const fromWarm = new Set<string>();
    const filename = context.physicalFilename;
    const warmTargets = new Set<string>();
    const reachesInTests: Reach[] = [];
    const reachesInHelpers = new Map<string, Reach[]>();
    const pending: {
      node: ESTree.CallExpression;
      owner: Exclude<Owner, "hook">;
    }[] = [];
    let tested = false;

    function lazyCall(node: ESTree.CallExpression) {
      const { callee } = node;

      const identifier =
        callee.type === "MemberExpression" &&
        !callee.computed &&
        callee.property.type === "Identifier"
          ? callee.object
          : callee;

      const binding = imported(context.sourceCode, identifier);
      const facts = binding && localModule(filename, binding.module);

      if (!binding || !facts) {
        return [];
      }

      const member = identifier === callee ? undefined : calleeMember(callee);

      if (binding.name === "*") {
        return member === undefined
          ? []
          : lazyImports(facts, member, undefined);
      }

      return lazyImports(facts, binding.name, member);
    }

    function owner() {
      return (
        stack.findLast((entry): entry is Owner => entry !== undefined) ?? "warm"
      );
    }

    function enter(node: FunctionNode) {
      const entry = ownerOf(node, support);

      tested ||= entry === "test";

      stack.push(entry);
    }

    function reach({ node, owner: current }: (typeof pending)[number]) {
      const targets = lazyCall(node);

      if (targets.length === 0) {
        return;
      }

      if (current === "warm" || current === "warmHook") {
        for (const target of targets) {
          warmTargets.add(target);
        }
      } else if (current === "test") {
        reachesInTests.push({ node, targets });
      } else {
        reachesInHelpers.set(current.helper, [
          ...(reachesInHelpers.get(current.helper) ?? []),
          { node, targets },
        ]);
      }
    }

    function exit() {
      stack.pop();
    }

    return {
      FunctionDeclaration: enter,
      FunctionExpression: enter,
      ArrowFunctionExpression: enter,
      "FunctionDeclaration:exit": exit,
      "FunctionExpression:exit": exit,
      "ArrowFunctionExpression:exit": exit,
      ImportDeclaration(node) {
        const erased =
          node.importKind === "type" ||
          (node.specifiers.length > 0 &&
            node.specifiers.every(
              (specifier) =>
                specifier.type === "ImportSpecifier" &&
                specifier.importKind === "type",
            ));

        if (!erased) {
          warm.add(moduleKey(node.source.value));
        }
      },
      ImportExpression(node) {
        const key = importedKey(node);
        const current = owner();

        if (key === undefined) {
          return;
        }

        if (current === "hook" || current === "warmHook") {
          inHooks.push({ node, key });
        } else if (current === "warm") {
          warm.add(key);
        } else if (current === "test") {
          inTests.push({ node, key });
        } else {
          inHelpers.set(current.helper, [
            ...(inHelpers.get(current.helper) ?? []),
            { node, key },
          ]);
        }
      },
      CallExpression(node) {
        const current = owner();

        if (current === "hook") {
          return;
        }

        pending.push({ node, owner: current });

        if (node.callee.type !== "Identifier") {
          return;
        }

        const { name } = node.callee;

        if (current === "warm" || current === "warmHook") {
          fromWarm.add(name);
        } else if (current === "test") {
          fromTests.add(name);
        } else {
          calls.set(
            current.helper,
            new Set([...(calls.get(current.helper) ?? []), name]),
          );
        }
      },
      "Program:exit"(program) {
        for (const call of tested ? pending : []) {
          reach(call);
        }

        for (const helper of reachable(fromWarm, calls)) {
          for (const { key } of inHelpers.get(helper) ?? []) {
            warm.add(key);
          }

          for (const { targets } of reachesInHelpers.get(helper) ?? []) {
            for (const target of targets) {
              warmTargets.add(target);
            }
          }
        }

        const hookReports: ESTree.ImportExpression[] = [];

        for (const { key, node } of inHooks) {
          if (!warm.has(key)) {
            hookReports.push(node);
            warm.add(key);
          }
        }

        const loads = [
          ...inTests,
          ...[...reachable(fromTests, calls)].flatMap(
            (helper) => inHelpers.get(helper) ?? [],
          ),
        ];

        const hookNodes = new Set<ESTree.Node>(hookReports);
        const reaches = [
          ...reachesInTests,
          ...[...reachable(fromTests, calls)].flatMap(
            (helper) => reachesInHelpers.get(helper) ?? [],
          ),
        ];

        if (reaches.length > 0 && isAbsolute(filename)) {
          for (const key of warm) {
            const target = resolveSource(filename, key);

            if (target !== undefined) {
              warmTargets.add(target);
            }
          }
        }

        const coldCalls = new Set<ESTree.Node>(
          reaches.flatMap(({ node, targets }) =>
            targets.some((target) => !warmTargets.has(target)) ? [node] : [],
          ),
        );

        reportAllowed(
          context,
          program,
          [
            ...hookReports,
            ...loads.flatMap(({ key, node }) => (warm.has(key) ? [] : [node])),
            ...coldCalls,
          ].toSorted((a, b) => a.range[0] - b.range[0]),
          "cold",
          undefined,
          (node) => {
            if (hookNodes.has(node)) {
              return "coldHook";
            }

            return coldCalls.has(node) ? "coldCall" : "cold";
          },
        );
      },
    };
  },
});
