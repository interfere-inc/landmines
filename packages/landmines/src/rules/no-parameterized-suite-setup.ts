import { defineRule } from "@oxlint/plugins";
import type { ESTree, SourceCode } from "@oxlint/plugins";

import { z } from "zod";

import { allowlistProperties, reportAllowed } from "../lib/allowlist.ts";
import { imported } from "../lib/import-binding.ts";
import { testApiName } from "../lib/test-context.ts";

const options = z
  .tuple([
    z.looseObject({
      builders: z
        .array(z.object({ from: z.string(), name: z.string() }))
        .optional(),
    }),
  ])
  .or(z.tuple([]));

interface Builder {
  from: string;
  name: string;
}

function parameterized(source: SourceCode, callee: ESTree.Node) {
  const name = testApiName(source, callee);

  if (name !== "describe" && name !== "suite") {
    return false;
  }

  let current = callee;

  while (true) {
    if (current.type === "CallExpression") {
      current = current.callee;
    } else if (current.type === "TaggedTemplateExpression") {
      current = current.tag;
    } else if (current.type === "MemberExpression") {
      if (
        current.property.type === "Identifier" &&
        (current.property.name === "each" || current.property.name === "for")
      ) {
        return true;
      }

      current = current.object;
    } else {
      return false;
    }
  }
}

function setupHook(source: SourceCode, callee: ESTree.Node) {
  const name =
    callee.type === "MemberExpression" && callee.property.type === "Identifier"
      ? callee.property.name
      : testApiName(source, callee);

  return name === "beforeAll" || name === "beforeEach" ? name : null;
}

function repeatedHook(source: SourceCode, node: ESTree.Node) {
  let hook: string | null = null;

  let current = node;

  while (current.parent) {
    const child = current;
    const call: ESTree.Node = current.parent;

    if (
      call.type !== "CallExpression" ||
      !call.arguments.some((argument) => argument === child)
    ) {
      current = call;

      continue;
    }

    if (hook === null) {
      hook = setupHook(source, call.callee);
    } else if (parameterized(source, call.callee)) {
      return hook;
    }

    current = call;
  }

  return null;
}

function builderName(
  source: SourceCode,
  callee: ESTree.Node,
  builders: readonly Builder[],
) {
  const member =
    callee.type === "MemberExpression" &&
    !callee.computed &&
    callee.property.type === "Identifier"
      ? callee.property.name
      : null;

  const binding = imported(
    source,
    callee.type === "MemberExpression" ? callee.object : callee,
  );

  if (!binding) {
    return null;
  }

  let name: string | null = binding.name;

  if (callee.type === "MemberExpression") {
    name = binding.name === "*" ? member : null;
  }

  return builders.some(
    (builder) => builder.from === binding.module && builder.name === name,
  )
    ? name
    : null;
}

export const noParameterizedSuiteSetup = defineRule({
  meta: {
    type: "problem",
    schema: [
      {
        type: "object",
        properties: {
          ...allowlistProperties,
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
        "Keep expensive fixture preparation out of the hooks of parameterized suites.",
    },
    messages: {
      repeated:
        "{{name}} runs in a {{hook}} hook of a parameterized suite, so every case prepares the same fixture again. Prepare it once for the run (a global setup or a worker-scoped fixture), share the installation, and build each distinct baked configuration once. Keep the cases and the hook timeout as they are.",
      stale:
        "This file now has {{count}} repeated fixture preparations; lower its no-parameterized-suite-setup allowlist entry for {{path}} to {{count}}, or remove the entry at 0.",
    },
  },
  create(context) {
    const [settings] = options.parse(context.options);
    const builders = settings?.builders ?? [];
    const source = context.sourceCode;
    const violations = new Map<ESTree.Node, Record<string, string>>();

    function inspect(node: ESTree.Node, callee: ESTree.Node, at = node) {
      const name = builderName(source, callee, builders);

      if (name === null) {
        return;
      }

      const hook = repeatedHook(source, at);

      if (hook !== null) {
        violations.set(node, { name, hook });
      }
    }

    return {
      CallExpression(node) {
        inspect(node, node.callee);

        for (const argument of node.arguments) {
          if (setupHook(source, node.callee) !== null) {
            inspect(argument, argument);
          }
        }
      },
      NewExpression(node) {
        inspect(node, node.callee);
      },
      "Program:exit"(program) {
        reportAllowed(
          context,
          program,
          [...violations.keys()],
          "repeated",
          (node) => violations.get(node),
        );
      },
    };
  },
});
