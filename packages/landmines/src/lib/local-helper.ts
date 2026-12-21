import type { ESTree, Scope, SourceCode } from "@oxlint/plugins";

export type FunctionNode = ESTree.ArrowFunctionExpression | ESTree.Function;

export function namedFunction(node: FunctionNode) {
  if (node.type === "FunctionDeclaration") {
    return node.id ? node : undefined;
  }

  const { parent } = node;

  return parent.type === "VariableDeclarator" &&
    parent.id.type === "Identifier" &&
    parent.init === node
    ? node
    : undefined;
}

export function helperFunction(source: SourceCode, node: ESTree.Node) {
  if (node.type !== "Identifier") {
    return null;
  }

  for (
    let scope: Scope | null = source.getScope(node);
    scope !== null;
    scope = scope.upper
  ) {
    const variable = scope.set.get(node.name);

    if (!variable) {
      continue;
    }

    const declared = variable.defs[0]?.node;

    if (declared?.type === "FunctionDeclaration") {
      return declared;
    }

    const init =
      declared?.type === "VariableDeclarator" &&
      declared.id.type === "Identifier"
        ? declared.init
        : null;

    return init?.type === "ArrowFunctionExpression" ||
      init?.type === "FunctionExpression"
      ? init
      : undefined;
  }

  return null;
}
