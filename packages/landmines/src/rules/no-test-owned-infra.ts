import { defineRule } from "@oxlint/plugins";
import type { ESTree, SourceCode } from "@oxlint/plugins";
import { z } from "zod";

import { allowlistProperties, reportAllowed } from "../lib/allowlist.ts";
import { imported } from "../lib/import-binding.ts";
import { projectSegments } from "../lib/project-path.ts";
import { isTestSupportFile } from "../lib/test-file.ts";

const testcontainers = /^(?:testcontainers|@testcontainers\/.+)$/u;

const defaultConstructors: Record<string, readonly string[]> = {
  miniflare: ["Miniflare"],
  pg: ["Client", "Pool"],
  wrangler: ["unstable_dev", "unstable_startWorker"],
};

const persistOptions = new Set([
  "cachePersist",
  "d1Persist",
  "durableObjectsPersist",
  "kvPersist",
  "persistTo",
  "r2Persist",
  "workflowsPersist",
]);

const optionsSchema = z
  .tuple([
    z.object({
      allow: z.record(z.string(), z.int().min(1)).optional(),
      constructors: z.record(z.string(), z.array(z.string())).optional(),
      harness: z.array(z.string()).optional(),
    }),
  ])
  .or(z.tuple([]));

function isTestFile(filename: string) {
  const parts = projectSegments(filename);

  return (
    isTestSupportFile(filename) ||
    /\.setup\.[cm]?[jt]sx?$/u.test(parts.at(-1) ?? "") ||
    parts.slice(0, -1).includes("fixtures")
  );
}

function isTypeOnly(node: ESTree.ImportDeclaration) {
  return (
    node.importKind === "type" ||
    (node.specifiers.length > 0 &&
      node.specifiers.every(
        (specifier) =>
          specifier.type === "ImportSpecifier" &&
          specifier.importKind === "type",
      ))
  );
}

function constructed(source: SourceCode, callee: ESTree.Node) {
  const binding = imported(source, callee);

  if (binding) {
    return binding;
  }

  if (
    callee.type !== "MemberExpression" ||
    callee.computed ||
    callee.property.type !== "Identifier"
  ) {
    return null;
  }

  const namespace = imported(source, callee.object);

  return namespace?.name === "*" || namespace?.name === "default"
    ? { module: namespace.module, name: callee.property.name }
    : null;
}

function keyName(property: ESTree.ObjectProperty) {
  if (!property.computed && property.key.type === "Identifier") {
    return property.key.name;
  }

  return property.key.type === "Literal" ? String(property.key.value) : null;
}

function isText(node: ESTree.Node) {
  return (
    node.type === "TemplateLiteral" ||
    (node.type === "Literal" && typeof node.value === "string")
  );
}

export const noTestOwnedInfra = defineRule({
  meta: {
    type: "problem",
    schema: [
      {
        type: "object",
        properties: {
          ...allowlistProperties,
          constructors: {
            type: "object",
            additionalProperties: { type: "array", items: { type: "string" } },
          },
          harness: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    ],
    docs: {
      description:
        "Lease containers, Workers runtimes and database clients from a run-level harness instead of starting them in a test file.",
    },
    messages: {
      owned:
        "This test file starts its own {{resource}}. The boot runs inside the file's hook budget, and teardown can stop a server while a client still holds a socket. Start it once in a run-level harness (global setup), lease it here, and list the harness path in this rule's harness option.",
      persist:
        "A literal {{option}} path is shared by every runtime started with it, so two test files open the same SQLite files and fail with SQLITE_BUSY. Take the path from the run-level harness, or create a temporary directory for each runtime.",
      stale:
        "This file now has {{count}} test-owned resources; lower its no-test-owned-infra allowlist entry for {{path}} in .oxlintrc.jsonc to {{count}}, or remove the entry at 0.",
    },
  },
  create(context) {
    const [options] = optionsSchema.parse(context.options);
    const filename = context.filename.replaceAll("\\", "/");

    if (
      !isTestFile(context.filename) ||
      options?.harness?.some((path) => filename.includes(path))
    ) {
      return {};
    }

    const constructors = new Map(Object.entries(defaultConstructors));

    for (const [module, names] of Object.entries(options?.constructors ?? {})) {
      constructors.set(module, [...(constructors.get(module) ?? []), ...names]);
    }

    const found = new Map<ESTree.Node, Record<string, string>>();

    function recordStart(node: ESTree.CallExpression | ESTree.NewExpression) {
      const target = constructed(context.sourceCode, node.callee);

      if (target && constructors.get(target.module)?.includes(target.name)) {
        found.set(node, { resource: `${target.name} from ${target.module}` });
      }
    }

    return {
      ImportDeclaration(node) {
        if (testcontainers.test(node.source.value) && !isTypeOnly(node)) {
          found.set(node, { resource: "container" });
        }
      },
      ImportExpression(node) {
        if (
          node.source.type === "Literal" &&
          typeof node.source.value === "string" &&
          testcontainers.test(node.source.value)
        ) {
          found.set(node, { resource: "container" });
        }
      },
      CallExpression: recordStart,
      NewExpression: recordStart,
      ObjectExpression(node) {
        for (const property of node.properties) {
          if (property.type !== "Property" || !isText(property.value)) {
            continue;
          }

          const option = keyName(property);

          if (option !== null && persistOptions.has(option)) {
            found.set(property, { option });
          }
        }
      },
      "Program:exit"(program) {
        reportAllowed(
          context,
          program,
          [...found.keys()],
          "owned",
          (node) => found.get(node),
          (node) => (node.type === "Property" ? "persist" : "owned"),
        );
      },
    };
  },
});
