import { defineRule } from "@oxlint/plugins";
import type { ESTree, SourceCode } from "@oxlint/plugins";

import { z } from "zod";

import { imported } from "../lib/import-binding.ts";

const bindings = z.array(z.object({ from: z.string(), name: z.string() }));
const settings = z
  .tuple([
    z.object({
      presets: bindings.optional(),
      factories: bindings.optional(),
      exemptProjects: z.array(z.string()).optional(),
    }),
  ])
  .or(z.tuple([]));

const bindingList = {
  type: "array",
  items: {
    type: "object",
    properties: { from: { type: "string" }, name: { type: "string" } },
    required: ["from", "name"],
    additionalProperties: false,
  },
} as const;

function key(node: ESTree.Node, computed: boolean) {
  if (node.type === "Identifier" && !computed) {
    return node.name;
  }

  return node.type === "Literal" && typeof node.value === "string"
    ? node.value
    : null;
}

function unwrap(node: ESTree.Node) {
  let current = node;
  while (
    current.type === "TSAsExpression" ||
    current.type === "TSSatisfiesExpression" ||
    current.type === "TSNonNullExpression"
  ) {
    current = current.expression;
  }

  return current;
}

function field(object: ESTree.Node | undefined, name: string) {
  if (object?.type !== "ObjectExpression") {
    return;
  }

  const property = object.properties.findLast(
    (item) => item.type === "Property" && key(item.key, item.computed) === name,
  );

  return property?.type === "Property" ? unwrap(property.value) : undefined;
}

function binding(source: SourceCode, node: ESTree.Node) {
  if (node.type !== "MemberExpression") {
    return imported(source, node);
  }

  const namespace = imported(source, node.object);
  const name = key(node.property, node.computed);

  return namespace?.name === "*" && name
    ? { module: namespace.module, name }
    : null;
}

function matches(
  source: SourceCode,
  node: ESTree.Node,
  entries: z.infer<typeof bindings>,
) {
  const target = binding(source, unwrap(node));
  return entries.some(
    ({ from, name }) => target?.module === from && target.name === name,
  );
}

function cloudflarePlugin(source: SourceCode, node: ESTree.Node | null) {
  if (node?.type !== "CallExpression") {
    return false;
  }

  const plugin = binding(source, node.callee);
  return (
    plugin?.name === "cloudflareTest" &&
    plugin.module === "@cloudflare/vitest-plugin"
  );
}

function usesPreset(
  source: SourceCode,
  include: ESTree.Node | undefined,
  presets: z.infer<typeof bindings>,
) {
  if (!include) {
    return false;
  }

  if (include.type !== "ArrayExpression") {
    return matches(source, include, presets);
  }

  return include.elements.some(
    (item) =>
      item?.type === "SpreadElement" && matches(source, item.argument, presets),
  );
}

export const requireWorkerdOptimizer = defineRule({
  meta: {
    type: "suggestion",
    schema: [
      {
        type: "object",
        properties: {
          presets: bindingList,
          factories: bindingList,
          exemptProjects: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    ],
    docs: {
      description:
        "Require shared dependency pre-bundling for raw Cloudflare Vitest projects.",
    },
    messages: {
      missing:
        "This raw cloudflareTest project can load dependencies file by file in workerd. Use an approved project factory or enable the SSR optimizer and spread a shared preset into test.deps.optimizer.ssr.include.",
    },
  },
  create(context) {
    const [options] = settings.parse(context.options);
    const presets = options?.presets ?? [];
    const factories = options?.factories ?? [];

    if (presets.length === 0 && factories.length === 0) {
      return {};
    }

    const source = context.sourceCode;

    return {
      ObjectExpression(node) {
        const plugins = field(node, "plugins");
        if (plugins?.type !== "ArrayExpression") {
          return;
        }

        const plugin = plugins.elements.find((item) =>
          cloudflarePlugin(source, item),
        );
        if (!plugin) {
          return;
        }

        const call = node.parent;
        if (
          call.type === "CallExpression" &&
          call.arguments[0] === node &&
          matches(source, call.callee, factories)
        ) {
          return;
        }

        const test = field(node, "test");
        const name = field(test, "name");
        if (
          name?.type === "Literal" &&
          typeof name.value === "string" &&
          options?.exemptProjects?.includes(name.value)
        ) {
          return;
        }

        const ssr = field(field(field(test, "deps"), "optimizer"), "ssr");
        const enabled = field(ssr, "enabled");
        const include =
          field(ssr, "include") ??
          field(field(field(node, "ssr"), "optimizeDeps"), "include");

        if (
          enabled?.type === "Literal" &&
          enabled.value === true &&
          usesPreset(source, include, presets)
        ) {
          return;
        }

        context.report({ node: plugin, messageId: "missing" });
      },
    };
  },
});
