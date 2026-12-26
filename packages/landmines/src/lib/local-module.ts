import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, isAbsolute } from "node:path";
import { parse } from "@babel/parser";
import type { Node } from "@babel/types";

import { jsxPlugins } from "./jsx-plugins.ts";
import { resolveSource } from "./test-owner.ts";

export interface ImportBinding {
  module: string;
  name: string;
}

export type LocalFunction = Extract<
  Node,
  {
    type:
      | "FunctionDeclaration"
      | "FunctionExpression"
      | "ArrowFunctionExpression"
      | "ObjectMethod";
  }
>;

export interface LocalModule {
  path: string;
  imports: Map<string, ImportBinding>;
  initializers: Map<string, Node>;
  exports: Map<string, Node>;
  staticImports: string[];
}

const cache = new Map<string, { modified: number; module: LocalModule }>();

function unwrap(node: Node): Node {
  if (
    node.type === "TSSatisfiesExpression" ||
    node.type === "TSAsExpression" ||
    node.type === "TSNonNullExpression" ||
    node.type === "ParenthesizedExpression"
  ) {
    return unwrap(node.expression);
  }

  return node;
}

function isFunction(node: Node): node is LocalFunction {
  return (
    node.type === "FunctionDeclaration" ||
    node.type === "FunctionExpression" ||
    node.type === "ArrowFunctionExpression" ||
    node.type === "ObjectMethod"
  );
}

function keyName(node: Node) {
  if (node.type === "Identifier") {
    return node.name;
  }

  return node.type === "StringLiteral" ? node.value : undefined;
}

function collect(path: string, body: readonly Node[]) {
  const facts: LocalModule = {
    path,
    imports: new Map(),
    initializers: new Map(),
    exports: new Map(),
    staticImports: [],
  };

  const exported: [string, string][] = [];

  function declare(declaration: Node, exportedAs: boolean) {
    if (declaration.type === "FunctionDeclaration" && declaration.id) {
      facts.initializers.set(declaration.id.name, declaration);

      if (exportedAs) {
        facts.exports.set(declaration.id.name, declaration);
      }
    } else if (declaration.type === "VariableDeclaration") {
      for (const { id, init } of declaration.declarations) {
        if (id.type === "Identifier" && init) {
          facts.initializers.set(id.name, unwrap(init));

          if (exportedAs) {
            facts.exports.set(id.name, unwrap(init));
          }
        }
      }
    }
  }

  for (const statement of body) {
    if (statement.type === "ImportDeclaration") {
      if (statement.importKind === "type") {
        continue;
      }

      facts.staticImports.push(statement.source.value);

      for (const specifier of statement.specifiers) {
        if (specifier.type === "ImportSpecifier") {
          if (specifier.importKind !== "type") {
            facts.imports.set(specifier.local.name, {
              module: statement.source.value,
              name: keyName(specifier.imported) ?? "",
            });
          }
        } else {
          facts.imports.set(specifier.local.name, {
            module: statement.source.value,
            name: specifier.type === "ImportDefaultSpecifier" ? "default" : "*",
          });
        }
      }
    } else if (statement.type === "ExportNamedDeclaration") {
      if (statement.declaration) {
        declare(statement.declaration, true);
      } else if (!statement.source) {
        for (const specifier of statement.specifiers) {
          if (specifier.type === "ExportSpecifier") {
            exported.push([
              keyName(specifier.exported) ?? "",
              specifier.local.name,
            ]);
          }
        }
      }
    } else if (statement.type === "ExportDefaultDeclaration") {
      const { declaration } = statement;

      if (declaration.type === "FunctionDeclaration" && declaration.id) {
        declare(declaration, false);
      }

      facts.exports.set("default", unwrap(declaration));
    } else {
      declare(statement, false);
    }
  }

  for (const [name, local] of exported) {
    const value = facts.initializers.get(local);

    if (value) {
      facts.exports.set(name, value);
    }
  }

  return facts;
}

export function localModule(importer: string, specifier: string) {
  if (
    !specifier.startsWith(".") ||
    !isAbsolute(importer) ||
    !existsSync(dirname(importer))
  ) {
    return;
  }

  const path = resolveSource(importer, specifier);

  if (path === undefined) {
    return;
  }

  const modified = statSync(path).mtimeMs;
  const cached = cache.get(path);

  if (cached?.modified === modified) {
    return cached.module;
  }

  let program;

  try {
    ({ program } = parse(readFileSync(path, "utf8"), {
      sourceType: "unambiguous",
      plugins: ["typescript", ...jsxPlugins(path)],
    }));
  } catch (error) {
    if (error instanceof SyntaxError) {
      return;
    }

    throw error;
  }

  const facts = collect(path, program.body);

  cache.set(path, { modified, module: facts });

  return facts;
}

export function localFunction(facts: LocalModule, node: Node | undefined) {
  if (node === undefined) {
    return;
  }

  const value =
    node.type === "Identifier" ? facts.initializers.get(node.name) : node;

  return value !== undefined && isFunction(value) ? value : undefined;
}

export function exportedFunction(
  facts: LocalModule,
  name: string,
  member: string | undefined,
) {
  let value = facts.exports.get(name);

  if (value?.type === "Identifier") {
    value = facts.initializers.get(value.name);
  }

  if (member === undefined) {
    return localFunction(facts, value);
  }

  if (value?.type !== "ObjectExpression") {
    return;
  }

  for (const property of value.properties) {
    if (property.type === "SpreadElement" || property.computed) {
      continue;
    }

    if (keyName(property.key) !== member) {
      continue;
    }

    if (property.type === "ObjectMethod") {
      return property.kind === "method" ? property : undefined;
    }

    return localFunction(facts, unwrap(property.value));
  }

  return;
}
