import { readFileSync, statSync } from "node:fs";
import { dirname, relative, resolve, sep } from "node:path";
import { parse } from "@babel/parser";
import type { ESTree } from "@oxlint/plugins";

import { jsxPlugins } from "../lib/jsx-plugins.ts";
import { packageDirectory, resolveImport } from "../lib/test-owner.ts";
import {
  callName,
  evaluate,
  pathFromUrl,
  unknownSegment,
} from "./path-value.ts";
import type { PathContext } from "./path-value.ts";
import { fileReads } from "./read-calls.ts";
import { inScope } from "./test-scope.ts";

export interface HelperReads {
  readonly module: readonly string[];
  readonly exports: ReadonlyMap<string, readonly string[]>;
}

const helperModule = /\.[cm]?[jt]sx?$/u;
const declaration = /\.d\.[cm]?ts$/u;

const analysed = new Map<
  string,
  { modified: number; directory: string; reads: HelperReads | undefined }
>();

function isNode(value: unknown): value is ESTree.Node {
  return (
    typeof value === "object" &&
    value !== null &&
    "type" in value &&
    typeof value.type === "string"
  );
}

function isFunction(node: ESTree.Node) {
  return (
    node.type === "FunctionDeclaration" ||
    node.type === "FunctionExpression" ||
    node.type === "ArrowFunctionExpression"
  );
}

function walk(
  root: ESTree.Node,
  visit: (node: ESTree.Node) => boolean | undefined,
) {
  const pending = [root];

  while (pending.length > 0) {
    const node = pending.pop();

    if (!node || visit(node) === false) {
      continue;
    }

    for (const value of Object.values(node)) {
      if (Array.isArray(value)) {
        pending.push(...value.filter((item) => isNode(item)));
      } else if (isNode(value)) {
        pending.push(value);
      }
    }
  }
}

function readPath(node: ESTree.Node, context: PathContext) {
  if (node.type !== "CallExpression") {
    return;
  }

  const name = callName(node.callee);
  const [first] = node.arguments;

  const read =
    (name !== undefined && fileReads.has(name)) ||
    (name === "file" &&
      node.callee.type === "MemberExpression" &&
      node.callee.object.type === "Identifier" &&
      node.callee.object.name === "Bun");

  if (!read || !first || first.type === "SpreadElement") {
    return;
  }

  const path = pathFromUrl(evaluate(first, context));

  return path === undefined || path.includes(unknownSegment)
    ? undefined
    : resolve(context.packageDirectory, path);
}

function readsIn(root: ESTree.Node, context: PathContext, nested: boolean) {
  const paths = new Set<string>();

  walk(root, (node) => {
    if (!nested && node !== root && isFunction(node)) {
      return false;
    }

    const path = readPath(node, context);

    if (path !== undefined) {
      paths.add(path);
    }

    return true;
  });

  return [...paths];
}

function implementation(node: ESTree.Node | null | undefined) {
  return node && isFunction(node) ? node : undefined;
}

function analyse(file: string, directory: string, root: string) {
  let parsed: unknown;

  try {
    ({ program: parsed } = parse(readFileSync(file, "utf8"), {
      sourceType: "unambiguous",
      plugins: ["estree", "typescript", ...jsxPlugins(file)],
    }));
  } catch (error) {
    if (error instanceof SyntaxError) {
      return;
    }

    throw error;
  }

  if (!isNode(parsed) || parsed.type !== "Program") {
    return;
  }

  const program = parsed;

  const bindings = new Map<string, ESTree.Node>();
  const functions = new Map<string, ESTree.Node>();
  const exported = new Map<string, string>();
  const exports = new Map<string, readonly string[]>();

  for (const statement of program.body) {
    const inner =
      statement.type === "ExportNamedDeclaration" ||
      statement.type === "ExportDefaultDeclaration"
        ? statement.declaration
        : statement;

    if (inner?.type === "FunctionDeclaration" && inner.id) {
      functions.set(inner.id.name, inner);
    }

    if (inner?.type === "VariableDeclaration" && inner.kind === "const") {
      for (const declarator of inner.declarations) {
        if (declarator.id.type === "Identifier" && declarator.init) {
          bindings.set(declarator.id.name, declarator.init);

          const body = implementation(declarator.init);

          if (body) {
            functions.set(declarator.id.name, body);
          }
        }
      }
    }

    if (statement.type === "ExportNamedDeclaration" && !statement.source) {
      if (inner?.type === "FunctionDeclaration" && inner.id) {
        exported.set(inner.id.name, inner.id.name);
      } else if (inner?.type === "VariableDeclaration") {
        for (const declarator of inner.declarations) {
          if (declarator.id.type === "Identifier") {
            exported.set(declarator.id.name, declarator.id.name);
          }
        }
      }

      for (const specifier of statement.specifiers) {
        if (
          specifier.local.type === "Identifier" &&
          specifier.exported.type === "Identifier"
        ) {
          exported.set(specifier.exported.name, specifier.local.name);
        }
      }
    }

    if (statement.type === "ExportDefaultDeclaration") {
      const body = implementation(statement.declaration);

      if (body) {
        functions.set("\0default", body);
        exported.set("default", "\0default");
      } else if (statement.declaration.type === "Identifier") {
        exported.set("default", statement.declaration.name);
      }
    }
  }

  const context: PathContext = {
    filename: file,
    packageDirectory: directory,
    root,
    bindings,
  };

  for (const [name, local] of exported) {
    const body = functions.get(local);

    if (body) {
      exports.set(name, readsIn(body, context, true));
    }
  }

  return { module: readsIn(program, context, false), exports };
}

export function helperReads(
  importer: string,
  specifier: string,
  directory: string,
  root: string,
) {
  if (!specifier.startsWith(".")) {
    return;
  }

  const target = resolveImport(importer, specifier);

  if (
    target === undefined ||
    !helperModule.test(target) ||
    declaration.test(target) ||
    relative(root, target).startsWith("..") ||
    relative(root, target).split(sep).includes("node_modules") ||
    inScope(target, packageDirectory(dirname(target)))
  ) {
    return;
  }

  const modified = statSync(target, { throwIfNoEntry: false })?.mtimeMs;

  if (modified === undefined) {
    return;
  }

  const cached = analysed.get(target);

  if (cached?.modified === modified && cached.directory === directory) {
    return cached.reads;
  }

  const reads = analyse(target, directory, root);

  analysed.set(target, { modified, directory, reads });

  return reads;
}
