import type { ESTree, Scope, SourceCode } from "@oxlint/plugins";

export function imported(source: SourceCode, node: ESTree.Node) {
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

    for (const { node: definition, parent } of variable.defs) {
      if (parent?.type !== "ImportDeclaration") {
        continue;
      }

      if (definition.type === "ImportSpecifier") {
        return {
          module: parent.source.value,
          name:
            definition.imported.type === "Identifier"
              ? definition.imported.name
              : definition.imported.value,
        };
      }

      return {
        module: parent.source.value,
        name: definition.type === "ImportDefaultSpecifier" ? "default" : "*",
      };
    }

    return null;
  }

  return null;
}
