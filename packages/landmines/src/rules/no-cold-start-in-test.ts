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
import { localModule } from "../lib/local-module.ts";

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
  "extend",
]);

const harnessRestarts = new Set(["listen", "update", "reset"]);

const testModules = new Set(["vitest", "@playwright/test", "playwright/test"]);

type FunctionNode = ESTree.ArrowFunctionExpression | ESTree.Function;

type Owner = "test" | "fixture";

const rootName: (node: ESTree.Node) => string | undefined = (node) => {
  if (node.type === "CallExpression") {
    return rootName(node.callee);
  }

  if (node.type === "MemberExpression") {
    return rootName(node.object);
  }

  if (node.type === "TaggedTemplateExpression") {
    return rootName(node.tag);
  }

  return node.type === "Identifier" ? node.name : undefined;
};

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

    if (call.type !== "CallExpression") {
      continue;
    }

    const name = rootName(call.callee);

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

  if (callee.object.type !== "Identifier") {
    return false;
  }

  const receiver = callee.object.name;

  if (receiver === "Bun") {
    return name === "spawn" || name === "spawnSync";
  }

  if (name === "start" && receiver.endsWith("Container")) {
    return true;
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

function functionName(node: FunctionNode) {
  if (node.type === "FunctionDeclaration") {
    return node.id?.name;
  }

  const { parent } = node;

  return parent.type === "VariableDeclarator" && parent.id.type === "Identifier"
    ? parent.id.name
    : undefined;
}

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
      cold: "Starting a process, runtime or toolchain build inside a test body makes the 5 s test budget measure a cold start instead of the assertion, and fails under CI load. Start it once in beforeAll (or a shared fixture) and keep only the assertion in the test.",
      coldFixture:
        'Starting a process, runtime or toolchain build in a test-scoped fixture spends the 5 s budget of every test that uses it on a cold start, because fixture setup counts against the test timeout. Declare the fixture with { scope: "worker" } (or "file" in Vitest) so it starts once outside the test timeout.',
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
    const helpers = new Map<string, { cold: boolean; calls: Set<string> }>();
    const stack: (string | undefined)[] = [];
    const candidates: { node: ESTree.Node; name: string }[] = [];
    const references = new Map<string, ESTree.Node>();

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
      return stack.findLast((name) => name !== undefined);
    }

    function enter(node: FunctionNode) {
      const name = functionName(node);

      stack.push(name);

      if (name !== undefined && !helpers.has(name)) {
        helpers.set(name, { cold: false, calls: new Set() });
      }
    }

    function exit() {
      stack.pop();
    }

    function inspect(
      node: ESTree.CallExpression | ESTree.NewExpression,
      callee: ESTree.Node,
    ) {
      const helper = enclosingHelper();

      if (coldStart(source, callee, settings)) {
        violate(node, inTest(source, node));

        if (helper !== undefined) {
          const entry = helpers.get(helper);

          if (entry) {
            entry.cold = true;
          }
        }

        return;
      }

      if (
        callee.type === "MemberExpression" &&
        !callee.computed &&
        callee.object.type === "Identifier" &&
        callee.property.type === "Identifier"
      ) {
        if (
          inTest(source, node) !== null &&
          importedCold(callee.object, callee.property.name)
        ) {
          violate(node, inTest(source, node));
        }

        return;
      }

      if (callee.type !== "Identifier") {
        return;
      }

      if (!references.has(callee.name)) {
        references.set(callee.name, callee);
      }

      if (helper !== undefined) {
        helpers.get(helper)?.calls.add(callee.name);
      }

      if (inTest(source, node) !== null) {
        candidates.push({ node, name: callee.name });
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
        inspect(node, node.callee);
      },
      NewExpression(node) {
        inspect(node, node.callee);
      },
      TaggedTemplateExpression(node) {
        if (coldStart(source, node.tag, settings)) {
          violate(node, inTest(source, node));
        }
      },
      "Program:exit"(program) {
        const external = new Map<string, boolean>();

        function cold(name: string) {
          const helper = helpers.get(name);

          if (helper) {
            return helper.cold;
          }

          const reference = references.get(name);

          if (candidates.length === 0) {
            return false;
          }

          if (!external.has(name)) {
            external.set(
              name,
              reference !== undefined && importedCold(reference),
            );
          }

          return external.get(name) === true;
        }

        let changed = true;

        while (changed) {
          changed = false;

          for (const entry of helpers.values()) {
            if (!entry.cold && [...entry.calls].some((name) => cold(name))) {
              entry.cold = true;

              changed = true;
            }
          }
        }

        for (const { node, name } of candidates) {
          if (cold(name)) {
            violate(node, inTest(source, node));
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
