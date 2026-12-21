import { readFileSync, statSync } from "node:fs";
import type { ESTree } from "@oxlint/plugins";
import { parse } from "@babel/parser";

import { importedTimer, sleepsInHelper, timerModules } from "./sleep.ts";
import type { TimerBinding } from "./sleep.ts";
import { resolveImport } from "./test-owner.ts";

interface ModuleSleeps {
  modified: number;
  exports: ReadonlySet<string>;
}

const cache = new Map<string, ModuleSleeps>();

const sourceFile = /\.[cm]?[jt]sx?$/u;

function isProgram(node: unknown): node is ESTree.Program {
  return (
    typeof node === "object" &&
    node !== null &&
    "type" in node &&
    node.type === "Program"
  );
}

function parseModule(filename: string) {
  try {
    const { program } = parse(readFileSync(filename, "utf8"), {
      sourceType: "module",
      plugins: [
        "estree",
        "typescript",
        ...(/\.[cm]?ts$/u.test(filename) ? [] : (["jsx"] as const)),
      ],
    });

    return isProgram(program) ? program : null;
  } catch (error) {
    if (error instanceof SyntaxError) {
      return null;
    }

    throw error;
  }
}

function moduleTimers(program: ESTree.Program) {
  const timers = new Map<string, TimerBinding>();

  for (const statement of program.body) {
    if (
      statement.type === "ImportDeclaration" &&
      timerModules.has(statement.source.value)
    ) {
      for (const specifier of statement.specifiers) {
        const timer = importedTimer(specifier);

        if (timer) {
          timers.set(specifier.local.name, timer);
        }
      }
    }
  }

  return (node: ESTree.Node) => {
    if (node.type !== "Identifier") {
      return;
    }

    return (
      timers.get(node.name) ??
      (node.name === "scheduler" ? "scheduler" : undefined)
    );
  };
}

function exportName(node: ESTree.ModuleExportName) {
  return node.type === "Identifier" ? node.name : node.value;
}

function sleepingExports(program: ESTree.Program) {
  const lookup = moduleTimers(program);
  const locals = new Map<string, ESTree.Node | null>();
  const exported = new Map<string, string>();

  function declare(node: ESTree.Node | null | undefined, isExported: boolean) {
    if (node?.type === "FunctionDeclaration" && node.id) {
      locals.set(node.id.name, node);

      if (isExported) {
        exported.set(node.id.name, node.id.name);
      }
    } else if (node?.type === "VariableDeclaration") {
      for (const { id, init } of node.declarations) {
        if (id.type === "Identifier") {
          locals.set(id.name, init);

          if (isExported) {
            exported.set(id.name, id.name);
          }
        }
      }
    }
  }

  for (const statement of program.body) {
    if (statement.type === "ExportNamedDeclaration") {
      declare(statement.declaration, true);

      if (!statement.source) {
        for (const specifier of statement.specifiers) {
          exported.set(
            exportName(specifier.exported),
            exportName(specifier.local),
          );
        }
      }
    } else if (statement.type === "ExportDefaultDeclaration") {
      const { declaration } = statement;

      if (declaration.type === "Identifier") {
        exported.set("default", declaration.name);
      } else {
        locals.set(" default", declaration);
        exported.set("default", " default");
      }
    } else {
      declare(statement, false);
    }
  }

  return new Set(
    [...exported]
      .filter(([, local]) => sleepsInHelper(locals.get(local), lookup))
      .map(([name]) => name),
  );
}

export function importsSleep(
  importer: string,
  specifier: string,
  name: string,
) {
  if (!specifier.startsWith("./") && !specifier.startsWith("../")) {
    return false;
  }

  const target = resolveImport(importer, specifier);

  if (!target || !sourceFile.test(target) || /\.d\.[cm]?ts$/u.test(target)) {
    return false;
  }

  const modified = statSync(target).mtimeMs;
  let sleeps = cache.get(target);

  if (sleeps?.modified !== modified) {
    const program = parseModule(target);

    sleeps = {
      modified,
      exports: program ? sleepingExports(program) : new Set(),
    };

    cache.set(target, sleeps);
  }

  return sleeps.exports.has(name);
}
