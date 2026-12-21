import { isAbsolute } from "node:path";
import { defineRule } from "@oxlint/plugins";
import type { ESTree, SourceCode } from "@oxlint/plugins";
import { traverse } from "@babel/types";
import type { Node } from "@babel/types";
import { z } from "zod";

import { allowlistSchema, reportAllowed } from "../lib/allowlist.ts";
import { imported } from "../lib/import-binding.ts";
import { helperFunction, namedFunction } from "../lib/local-helper.ts";
import type { FunctionNode } from "../lib/local-helper.ts";
import {
  exportedFunction,
  localFunction,
  localModule,
} from "../lib/local-module.ts";
import type { LocalFunction, LocalModule } from "../lib/local-module.ts";
import { testApiName } from "../lib/test-context.ts";
import { isTestSupportFile } from "../lib/test-file.ts";
import { resolveSource } from "../lib/test-owner.ts";

type Region = number;

type Owner =
  | "test"
  | "warm"
  | { hook: Region; warms: boolean }
  | { helper: FunctionNode };

interface Load {
  node: ESTree.ImportExpression;
  key: string;
}

interface Reach {
  node: ESTree.CallExpression;
  targets: string[];
}

interface Warmed<T> {
  value: T;
  region: Region;
}

const everywhere: Region = -Infinity;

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

const mocks = new Set(["mock", "unmock", "doMock", "doUnmock"]);

const extension = /\.[cm]?[jt]sx?$/u;

function calleeMember(node: ESTree.Node) {
  return node.type === "MemberExpression" &&
    !node.computed &&
    node.property.type === "Identifier"
    ? node.property.name
    : undefined;
}

function apiKind(
  source: SourceCode,
  call: ESTree.CallExpression,
  support: boolean,
) {
  const root = testApiName(source, call.callee) ?? "";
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

  return tests.has(root) ? "test" : undefined;
}

function enclosingFunction(node: ESTree.Node) {
  for (
    let current: ESTree.Node | null = node.parent;
    current;
    current = current.parent
  ) {
    if (
      current.type === "ArrowFunctionExpression" ||
      current.type === "FunctionExpression" ||
      current.type === "FunctionDeclaration"
    ) {
      return current;
    }
  }

  return null;
}

function regionOf(
  source: SourceCode,
  call: ESTree.CallExpression,
  support: boolean,
) {
  const suite = enclosingFunction(call);
  const parent = suite?.parent;

  return suite &&
    parent?.type === "CallExpression" &&
    parent.arguments.includes(suite) &&
    apiKind(source, parent, support) === "warm"
    ? suite.range[0]
    : everywhere;
}

function covers(region: Region, position: number) {
  return position >= region;
}

function sameModule(a: string, b: string) {
  if (a === b) {
    return true;
  }

  const bareA = a.replace(extension, "");
  const bareB = b.replace(extension, "");

  return bareA === bareB && (bareA === a || bareB === b);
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

  return specifier.success ? specifier.data : undefined;
}

function mockArgument(source: SourceCode, node: ESTree.ImportExpression) {
  const call = node.parent;

  if (
    call.type !== "CallExpression" ||
    !call.arguments.includes(node) ||
    call.callee.type !== "MemberExpression" ||
    call.callee.object.type !== "Identifier" ||
    !mocks.has(calleeMember(call.callee) ?? "")
  ) {
    return false;
  }

  const binding = imported(source, call.callee.object);

  return binding
    ? binding.module === "vitest" && binding.name === "vi"
    : call.callee.object.name === "vi";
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
  let cache = lazyCache.get(facts);

  if (!cache) {
    cache = new Map();
    lazyCache.set(facts, cache);
  }

  const cached = cache.get(key);

  if (cached) {
    return cached;
  }

  const start = exportedFunction(facts, name, member);
  const targets = start ? lazyTargets(facts, start) : [];

  cache.set(key, targets);

  return targets;
}

function reachable(
  root: FunctionNode,
  calls: Map<FunctionNode, Set<FunctionNode>>,
) {
  const seen = new Set<FunctionNode>();
  const queue = [root];

  for (let next = queue.pop(); next !== undefined; next = queue.pop()) {
    if (!seen.has(next)) {
      seen.add(next);

      queue.push(...(calls.get(next) ?? []));
    }
  }

  return seen;
}

function append<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);

  if (list) {
    list.push(value);
  } else {
    map.set(key, [value]);
  }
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
        "This call reaches a dynamic import() in an imported module that nothing at module scope, in describe or in beforeAll of this file loads first, so the configured test timeout measures a cold module load and fails under CI load. Import the same module once at module scope or in beforeAll.",
      cold: "Only a test reaches this dynamic import, so the configured test timeout measures a cold module load instead of the assertion and fails under CI load. Import the same specifier once at module scope or in describe; vi.resetModules() re-imports in tests then only re-evaluate it.",
      coldHook:
        "This dynamic import runs inside a hook, so a cold module load competes with the hook's own timeout instead of the assertion it sets up for. Import the same specifier once at module scope or in describe; vi.resetModules() re-imports in tests then only re-evaluate it.",
      stale:
        "This file now has {{count}} cold imports in tests; lower its no-cold-import-in-test allowlist entry for {{path}} to {{count}}, or remove the entry at 0.",
    },
  },
  create(context) {
    const source = context.sourceCode;
    const support = isTestSupportFile(context.physicalFilename);
    const stack: (Owner | undefined)[] = [];
    const warm: Warmed<string>[] = [];
    const inTests: Load[] = [];
    const inHooks: (Load & { region: Region })[] = [];
    const inHelpers = new Map<FunctionNode, Load[]>();
    const calls = new Map<FunctionNode, Set<FunctionNode>>();
    const fromTests: { helper: FunctionNode; site: number }[] = [];
    const fromWarm: Warmed<FunctionNode>[] = [];
    const filename = context.physicalFilename;
    const warmTargets: Warmed<string>[] = [];
    const reachesInTests: Reach[] = [];
    const reachesInHelpers = new Map<FunctionNode, Reach[]>();
    const pending: {
      node: ESTree.CallExpression;
      owner: Owner;
    }[] = [];
    let tested = false;

    function ownerOf(node: FunctionNode) {
      const call = node.parent;

      if (call.type === "CallExpression" && call.arguments.includes(node)) {
        const kind = apiKind(source, call, support);

        if (kind === "hook" || kind === "warmHook") {
          return {
            hook: regionOf(source, call, support),
            warms: kind === "warmHook",
          };
        }

        if (kind !== undefined) {
          return kind;
        }
      }

      const helper = namedFunction(node);

      return helper === undefined ? undefined : { helper };
    }

    function lazyCall(node: ESTree.CallExpression) {
      const { callee } = node;

      const identifier =
        callee.type === "MemberExpression" &&
        !callee.computed &&
        callee.property.type === "Identifier"
          ? callee.object
          : callee;

      const binding = imported(source, identifier);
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
      const entry = ownerOf(node);

      tested ||= entry === "test";

      stack.push(entry);
    }

    function isWarm(list: readonly Warmed<string>[], key: string, at: number) {
      return list.some(
        ({ value, region }) => sameModule(value, key) && covers(region, at),
      );
    }

    function reach({ node, owner: current }: (typeof pending)[number]) {
      const targets = lazyCall(node);

      if (targets.length === 0) {
        return;
      }

      if (current === "warm" || typeof current === "object") {
        if (current !== "warm" && "helper" in current) {
          append(reachesInHelpers, current.helper, { node, targets });

          return;
        }

        const region = current === "warm" ? everywhere : current.hook;

        for (const target of targets) {
          warmTargets.push({ value: target, region });
        }
      } else {
        reachesInTests.push({ node, targets });
      }
    }
    function passedHelpers(node: ESTree.CallExpression) {
      const kind = apiKind(source, node, support);

      if (kind === undefined || kind === "hook") {
        return;
      }

      for (const argument of node.arguments) {
        const helper = helperFunction(source, argument);

        if (!helper) {
          continue;
        }

        if (kind === "test") {
          tested = true;
          fromTests.push({ helper, site: argument.range[0] });
        } else {
          fromWarm.push({
            value: helper,
            region:
              kind === "warm" ? everywhere : regionOf(source, node, support),
          });
        }
      }
    }

    function called(node: ESTree.CallExpression, current: Owner) {
      const helper = helperFunction(source, node.callee);

      if (!helper) {
        return;
      }

      if (current === "warm") {
        fromWarm.push({ value: helper, region: everywhere });
      } else if (current === "test") {
        fromTests.push({ helper, site: node.range[0] });
      } else if ("hook" in current) {
        fromWarm.push({ value: helper, region: current.hook });
      } else {
        const set = calls.get(current.helper);

        if (set) {
          set.add(helper);
        } else {
          calls.set(current.helper, new Set([helper]));
        }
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
          warm.push({ value: node.source.value, region: everywhere });
        }
      },
      ImportExpression(node) {
        const key = importedKey(node);
        const current = owner();

        if (key === undefined || mockArgument(source, node)) {
          return;
        }

        if (current === "warm") {
          warm.push({ value: key, region: everywhere });
        } else if (current === "test") {
          inTests.push({ node, key });
        } else if ("hook" in current) {
          inHooks.push({ node, key, region: current.hook });
        } else {
          append(inHelpers, current.helper, { node, key });
        }
      },
      CallExpression(node) {
        const current = owner();

        passedHelpers(node);

        if (
          typeof current === "object" &&
          "hook" in current &&
          !current.warms
        ) {
          return;
        }

        pending.push({ node, owner: current });
        called(node, current);
      },
      "Program:exit"(program) {
        for (const call of tested ? pending : []) {
          reach(call);
        }

        for (const { value: root, region } of fromWarm) {
          for (const helper of reachable(root, calls)) {
            for (const { key } of inHelpers.get(helper) ?? []) {
              warm.push({ value: key, region });
            }

            for (const { targets } of reachesInHelpers.get(helper) ?? []) {
              for (const target of targets) {
                warmTargets.push({ value: target, region });
              }
            }
          }
        }

        const hookReports: ESTree.ImportExpression[] = [];

        for (const { key, node, region } of inHooks.toSorted(
          (a, b) => a.node.range[0] - b.node.range[0],
        )) {
          if (!isWarm(warm, key, node.range[0])) {
            hookReports.push(node);
          }

          warm.push({ value: key, region });
        }

        const testReaches = [
          ...reachesInTests.map(({ node, targets }) => ({
            node,
            targets,
            site: node.range[0],
          })),
          ...fromTests.flatMap(({ helper, site }) =>
            [...reachable(helper, calls)].flatMap((inner) =>
              (reachesInHelpers.get(inner) ?? []).map(({ node, targets }) => ({
                node,
                targets,
                site,
              })),
            ),
          ),
        ];

        if (testReaches.length > 0 && isAbsolute(filename)) {
          for (const { value, region } of warm) {
            const target = resolveSource(filename, value);

            if (target !== undefined) {
              warmTargets.push({ value: target, region });
            }
          }
        }

        const coldLoads = new Set<ESTree.Node>([
          ...inTests.flatMap(({ key, node }) =>
            isWarm(warm, key, node.range[0]) ? [] : [node],
          ),
          ...fromTests.flatMap(({ helper, site }) =>
            [...reachable(helper, calls)].flatMap((inner) =>
              (inHelpers.get(inner) ?? []).flatMap(({ key, node }) =>
                isWarm(warm, key, site) ? [] : [node],
              ),
            ),
          ),
        ]);

        const coldCalls = new Set<ESTree.Node>(
          testReaches.flatMap(({ node, targets, site }) =>
            targets.some(
              (target) =>
                !warmTargets.some(
                  ({ value, region }) =>
                    value === target && covers(region, site),
                ),
            )
              ? [node]
              : [],
          ),
        );

        const hookNodes = new Set<ESTree.Node>(hookReports);

        reportAllowed(
          context,
          program,
          [...new Set([...hookReports, ...coldLoads, ...coldCalls])].toSorted(
            (a, b) => a.range[0] - b.range[0],
          ),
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
