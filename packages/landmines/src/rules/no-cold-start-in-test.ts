import { defineRule } from "@oxlint/plugins";
import type { ESTree, Scope, SourceCode } from "@oxlint/plugins";

import { z } from "zod";

import { allowlistProperties, reportAllowed } from "../lib/allowlist.ts";
import {
  coldExport,
  defaultBuilders,
  isPromisify,
  startsDirectly,
  startsMember,
} from "../lib/cold-start.ts";
import type { Builder } from "../lib/cold-start.ts";
import { imported } from "../lib/import-binding.ts";
import { helperFunction, namedFunction } from "../lib/local-helper.ts";
import type { FunctionNode } from "../lib/local-helper.ts";
import { localModule } from "../lib/local-module.ts";
import { testApiName } from "../lib/test-context.ts";

const coldStartOptions = z
  .tuple([
    z.looseObject({
      harnessModules: z.array(z.string()).optional(),
      builders: z
        .array(z.object({ from: z.string(), name: z.string() }))
        .optional(),
    }),
  ])
  .or(z.tuple([]));

interface Settings {
  harness: readonly string[];
  builders: readonly Builder[];
}

const hooks = new Set([
  "beforeAll",
  "beforeEach",
  "afterAll",
  "afterEach",
  "onTestFinished",
  "onTestFailed",
  "aroundEach",
  "extend",
]);

const harnessRestarts = new Set(["listen", "update", "reset"]);

const testModules = new Set(["vitest", "@playwright/test", "playwright/test"]);

const testcontainers = /^(?:testcontainers|@testcontainers\/.+)$/u;

type Owner = "test" | "fixture";

function testApi(source: SourceCode, node: ESTree.Node): boolean {
  if (node.type === "MemberExpression") {
    return testApi(source, node.object);
  }

  if (node.type !== "Identifier") {
    return false;
  }

  const binding = imported(source, node);

  if (binding) {
    return testModules.has(binding.module);
  }

  const init = initializer(source, node);

  if (
    init?.type === "CallExpression" &&
    init.callee.type === "MemberExpression" &&
    !init.callee.computed &&
    init.callee.property.type === "Identifier" &&
    init.callee.property.name === "extend"
  ) {
    return testApi(source, init.callee.object);
  }

  return node.name === "test" || node.name === "it";
}

function propertyName(property: ESTree.ObjectProperty) {
  if (!property.computed && property.key.type === "Identifier") {
    return property.key.name;
  }

  return property.key.type === "Literal" ? String(property.key.value) : null;
}

function sharedFixture(options: ESTree.Node | null | undefined) {
  if (!options) {
    return false;
  }

  if (options.type !== "ObjectExpression") {
    return true;
  }

  return options.properties.some((property) => {
    if (property.type === "SpreadElement") {
      return true;
    }

    const name = propertyName(property);

    return (
      name === null ||
      (name === "scope" &&
        !(property.value.type === "Literal" && property.value.value === "test"))
    );
  });
}

function fixtureScope(source: SourceCode, node: FunctionNode) {
  const tuple =
    node.parent.type === "ArrayExpression" && node.parent.elements[0] === node
      ? node.parent
      : null;

  const value = tuple ?? node;
  const property = value.parent;

  if (property.type !== "Property" || property.value !== value) {
    return null;
  }

  const object = property.parent;
  const call = object.parent;

  if (
    call?.type !== "CallExpression" ||
    !call.arguments.some((argument) => argument === object) ||
    call.callee.type !== "MemberExpression" ||
    call.callee.computed ||
    call.callee.property.type !== "Identifier" ||
    call.callee.property.name !== "extend" ||
    !testApi(source, call.callee.object)
  ) {
    return null;
  }

  return sharedFixture(tuple?.elements[1]) ? "shared" : "test";
}

function inTest(source: SourceCode, node: ESTree.Node) {
  for (
    let current: ESTree.Node | null = node.parent;
    current;
    current = current.parent
  ) {
    if (current.type === "FunctionDeclaration") {
      return null;
    }

    if (
      current.type !== "ArrowFunctionExpression" &&
      current.type !== "FunctionExpression"
    ) {
      continue;
    }

    const fixture = fixtureScope(source, current);

    if (fixture !== null) {
      return fixture === "test" ? "fixture" : null;
    }

    const call = current.parent;

    if (call.type === "NewExpression" && call.arguments.includes(current)) {
      continue;
    }

    if (call.type !== "CallExpression") {
      return null;
    }

    if (call.callee === current) {
      continue;
    }

    const name = testApiName(source, call.callee);

    const member =
      call.callee.type === "MemberExpression" &&
      call.callee.property.type === "Identifier"
        ? call.callee.property.name
        : undefined;

    if (hooks.has(name ?? "") || hooks.has(member ?? "")) {
      return null;
    }

    if (name === "test" || name === "it") {
      return "test";
    }
  }

  return null;
}

function initializer(source: SourceCode, node: ESTree.Node) {
  if (node.type !== "Identifier") {
    return null;
  }

  for (
    let scope: Scope | null = source.getScope(node);
    scope;
    scope = scope.upper
  ) {
    const variable = scope.set.get(node.name);

    if (!variable) {
      continue;
    }

    const [definition] = variable.defs;

    return definition?.node.type === "VariableDeclarator"
      ? definition.node.init
      : null;
  }

  return null;
}

function containerStart(source: SourceCode, receiver: ESTree.Node) {
  let current: ESTree.Node | null = receiver;

  for (let depth = 0; current !== null && depth < 20; depth += 1) {
    if (current.type === "NewExpression") {
      const binding = imported(source, current.callee);

      return binding !== null && testcontainers.test(binding.module);
    }

    if (
      current.type === "CallExpression" &&
      current.callee.type === "MemberExpression"
    ) {
      current = current.callee.object;
    } else if (current.type === "AwaitExpression") {
      current = current.argument;
    } else if (current.type === "Identifier") {
      current = initializer(source, current);
    } else {
      return false;
    }
  }

  return false;
}

function promisified(
  source: SourceCode,
  node: ESTree.Node | null,
  settings: Settings,
) {
  if (node?.type !== "CallExpression") {
    return false;
  }

  const [target] = node.arguments;

  if (!target || target.type === "SpreadElement") {
    return false;
  }

  const { callee } = node;

  if (callee.type === "MemberExpression") {
    return (
      callee.property.type === "Identifier" &&
      isPromisify(imported(source, callee.object), callee.property.name) &&
      coldStart(source, target, settings)
    );
  }

  return (
    isPromisify(imported(source, callee)) && coldStart(source, target, settings)
  );
}

function testHarness(
  source: SourceCode,
  node: ESTree.Node | null,
  harness: readonly string[],
) {
  if (node?.type !== "CallExpression") {
    return false;
  }

  const binding = imported(source, node.callee);

  return (
    binding?.name === "createTestHarness" &&
    (binding.module === "wrangler" || harness.includes(binding.module))
  );
}

const coldStart: (
  source: SourceCode,
  callee: ESTree.Node,
  settings: Settings,
) => boolean = (source, callee, settings) => {
  if (callee.type === "CallExpression") {
    return promisified(source, callee, settings);
  }

  if (callee.type === "Identifier") {
    const binding = imported(source, callee);

    return binding
      ? startsDirectly(binding, settings.builders)
      : promisified(source, initializer(source, callee), settings);
  }

  if (
    callee.type !== "MemberExpression" ||
    callee.computed ||
    callee.property.type !== "Identifier"
  ) {
    return false;
  }

  const { name } = callee.property;

  if (name === "start" && containerStart(source, callee.object)) {
    return true;
  }

  if (callee.object.type !== "Identifier") {
    return false;
  }

  const receiver = callee.object.name;

  if (receiver === "Bun") {
    return name === "spawn" || name === "spawnSync";
  }

  if (
    harnessRestarts.has(name) &&
    testHarness(source, initializer(source, callee.object), settings.harness)
  ) {
    return true;
  }

  const binding = imported(source, callee.object);

  return binding !== null && startsMember(binding, name, settings.builders);
};

export const noColdStartInTest = defineRule({
  meta: {
    type: "problem",
    schema: [
      {
        type: "object",
        properties: {
          ...allowlistProperties,
          harnessModules: { type: "array", items: { type: "string" } },
          builders: {
            type: "array",
            items: {
              type: "object",
              properties: {
                from: { type: "string" },
                name: { type: "string" },
              },
              required: ["from", "name"],
              additionalProperties: false,
            },
          },
        },
        additionalProperties: false,
      },
    ],
    docs: {
      description:
        "Keep process and runtime cold starts outside test assertion budgets.",
    },
    messages: {
      cold: "Starting a process, runtime or toolchain build inside a test body makes the configured test timeout measure a cold start instead of the assertion, and fails under CI load. Start it once in beforeAll (or a shared fixture) and keep only the assertion in the test.",
      coldFixture:
        'Starting a process, runtime or toolchain build in a test-scoped fixture spends the configured test timeout of every test that uses it on a cold start, because fixture setup counts against the test timeout. Declare the fixture with { scope: "worker" } (or "file" in Vitest) so it starts once outside the test timeout.',
      stale:
        "This file now has {{count}} cold starts; lower its no-cold-start-in-test allowlist entry for {{path}} to {{count}}, or remove the entry at 0.",
    },
  },
  create(context) {
    const [options] = coldStartOptions.parse(context.options);
    const settings: Settings = {
      harness: options?.harnessModules ?? [],
      builders: options?.builders ?? defaultBuilders,
    };
    const source = context.sourceCode;
    const filename = context.physicalFilename;
    const violations: ESTree.Node[] = [];
    const fixtures = new WeakSet<ESTree.Node>();
    const helpers = new Map<
      FunctionNode,
      { cold: boolean; calls: Set<FunctionNode>; external: ESTree.Node[] }
    >();
    const stack: (FunctionNode | undefined)[] = [];
    const candidates: {
      node: ESTree.Node;
      owner: Owner;
      helper?: FunctionNode;
      reference?: ESTree.Node;
    }[] = [];

    function importedCold(identifier: ESTree.Node, member?: string) {
      const binding = imported(source, identifier);
      const module = binding && localModule(filename, binding.module);

      if (!binding || !module) {
        return false;
      }

      return binding.name === "*"
        ? member !== undefined &&
            coldExport(module, member, undefined, settings.builders)
        : coldExport(module, binding.name, member, settings.builders);
    }

    function violate(node: ESTree.Node, owner: Owner | null) {
      if (owner === null) {
        return;
      }

      violations.push(node);

      if (owner === "fixture") {
        fixtures.add(node);
      }
    }

    function enclosingHelper() {
      const helper = stack.findLast((entry) => entry !== undefined);

      return helper && helpers.get(helper);
    }

    function enter(node: FunctionNode) {
      const helper = namedFunction(node);

      stack.push(helper);

      if (helper !== undefined && !helpers.has(helper)) {
        helpers.set(helper, { cold: false, calls: new Set(), external: [] });
      }
    }

    function exit() {
      stack.pop();
    }

    function started(node: ESTree.Node) {
      violate(node, inTest(source, node));

      const helper = enclosingHelper();

      if (helper) {
        helper.cold = true;
      }
    }

    function testBodies(node: ESTree.CallExpression) {
      const name = testApiName(source, node.callee);

      if (name !== "test" && name !== "it") {
        return;
      }

      for (const argument of node.arguments) {
        const helper = helperFunction(source, argument);

        if (helper) {
          candidates.push({ node: argument, owner: "test", helper });
        }
      }
    }

    function inspect(
      node: ESTree.CallExpression | ESTree.NewExpression,
      callee: ESTree.Node,
    ) {
      if (coldStart(source, callee, settings)) {
        started(node);

        return;
      }

      if (
        callee.type === "MemberExpression" &&
        !callee.computed &&
        callee.object.type === "Identifier" &&
        callee.property.type === "Identifier"
      ) {
        const owner = inTest(source, node);

        if (
          owner !== null &&
          importedCold(callee.object, callee.property.name)
        ) {
          violate(node, owner);
        }

        return;
      }

      if (callee.type !== "Identifier") {
        return;
      }

      const helper = helperFunction(source, callee);
      const enclosing = enclosingHelper();

      if (helper) {
        enclosing?.calls.add(helper);
      } else {
        enclosing?.external.push(callee);
      }

      const owner = inTest(source, node);

      if (owner !== null) {
        candidates.push(
          helper ? { node, owner, helper } : { node, owner, reference: callee },
        );
      }
    }

    return {
      FunctionDeclaration: enter,
      FunctionExpression: enter,
      ArrowFunctionExpression: enter,
      "FunctionDeclaration:exit": exit,
      "FunctionExpression:exit": exit,
      "ArrowFunctionExpression:exit": exit,
      CallExpression(node) {
        testBodies(node);
        inspect(node, node.callee);
      },
      NewExpression(node) {
        inspect(node, node.callee);
      },
      TaggedTemplateExpression(node) {
        if (coldStart(source, node.tag, settings)) {
          started(node);
        }
      },
      "Program:exit"(program) {
        const external = new Map<ESTree.Node, boolean>();

        function externalCold(reference: ESTree.Node) {
          if (!external.has(reference)) {
            external.set(reference, importedCold(reference));
          }

          return external.get(reference) === true;
        }

        if (candidates.length > 0) {
          let changed = true;

          while (changed) {
            changed = false;

            for (const entry of helpers.values()) {
              if (
                !entry.cold &&
                ([...entry.calls].some(
                  (callee) => helpers.get(callee)?.cold === true,
                ) ||
                  entry.external.some((reference) => externalCold(reference)))
              ) {
                entry.cold = true;

                changed = true;
              }
            }
          }
        }

        for (const { node, owner, helper, reference } of candidates) {
          const cold = helper
            ? helpers.get(helper)?.cold === true
            : reference !== undefined && externalCold(reference);

          if (cold) {
            violate(node, owner);
          }
        }

        reportAllowed(
          context,
          program,
          violations.toSorted((a, b) => a.range[0] - b.range[0]),
          "cold",
          undefined,
          (node) => (fixtures.has(node) ? "coldFixture" : "cold"),
        );
      },
    };
  },
});
