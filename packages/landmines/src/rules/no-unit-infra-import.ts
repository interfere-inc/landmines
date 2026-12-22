import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";
import { z } from "zod";

import { allowlistProperties, reportAllowed } from "../lib/allowlist.ts";

const defaultClasses = ["integration", "worker", "browser", "chromium", "e2e"];

const defaultModules = [
  "child_process",
  "node:child_process",
  "execa",
  "testcontainers",
  "miniflare",
  "wrangler",
  "pg",
  "postgres",
  "playwright",
  "playwright-core",
];

const testcontainers = /^@testcontainers\/.+/u;

const unitTest = /\.test\.[cm]?[jt]sx?$/u;

const options = z
  .tuple([
    z.looseObject({
      classes: z.array(z.string()).optional(),
      modules: z.array(z.string()).optional(),
    }),
  ])
  .or(z.tuple([]));

const schema = [
  {
    type: "object" as const,
    properties: {
      ...allowlistProperties,
      classes: { type: "array" as const, items: { type: "string" as const } },
      modules: { type: "array" as const, items: { type: "string" as const } },
    },
    additionalProperties: false,
  },
];

function matches(module: string, configured: readonly string[]) {
  return configured.some(
    (entry) => module === entry || module.startsWith(`${entry}/`),
  );
}

function infrastructure(module: string, extra: readonly string[]) {
  return (
    testcontainers.test(module) ||
    matches(module, defaultModules) ||
    matches(module, extra)
  );
}

function classSuffix(filename: string) {
  const normalized = filename.replaceAll("\\", "/");
  const base = normalized.slice(normalized.lastIndexOf("/") + 1);

  if (!unitTest.test(base)) {
    return null;
  }

  const stem = base.replace(unitTest, "");
  const dot = stem.lastIndexOf(".");

  return dot === -1 ? "" : stem.slice(dot + 1);
}

export const noUnitInfraImport = defineRule({
  meta: {
    type: "problem",
    schema,
    docs: {
      description:
        "Keep process, container, database and browser clients out of files the runner treats as unit tests.",
    },
    messages: {
      infra:
        "This file's name makes it a unit test, but it imports {{module}}, which starts a process, container, database or browser. Rename it with an infrastructure class (for example .integration.test.ts) so the runner gives it the right timeout and worker budget.",
      stale:
        "This file now has {{count}} infrastructure imports; lower its no-unit-infra-import allowlist entry for {{path}} to {{count}}, or remove the entry at 0.",
    },
  },
  create(context) {
    const filename = context.physicalFilename;
    const suffix = classSuffix(filename);
    const [settings] = options.parse(context.options);
    const classes = [...defaultClasses, ...(settings?.classes ?? [])];

    if (suffix === null || classes.includes(suffix)) {
      return {};
    }

    const modules = settings?.modules ?? [];
    const violations: ESTree.ImportDeclaration[] = [];

    return {
      ImportDeclaration(node) {
        if (node.importKind === "type") {
          return;
        }

        const source = node.source.value;

        if (infrastructure(source, modules)) {
          violations.push(node);
        }
      },
      "Program:exit"(program) {
        reportAllowed(context, program, violations, "infra", (node) => ({
          module: node.type === "ImportDeclaration" ? node.source.value : "",
        }));
      },
    };
  },
});
