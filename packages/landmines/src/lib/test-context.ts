import type { ESTree, Scope, SourceCode } from "@oxlint/plugins";

function callRoot(node: ESTree.Node) {
  let current = node;

  while (true) {
    if (current.type === "CallExpression") {
      current = current.callee;
    } else if (current.type === "MemberExpression") {
      current = current.object;
    } else if (current.type === "TaggedTemplateExpression") {
      current = current.tag;
    } else {
      return current.type === "Identifier" ? current.name : undefined;
    }
  }
}

function callbackKind(node: ESTree.Node) {
  const call = node.parent;

  if (
    (node.type !== "ArrowFunctionExpression" &&
      node.type !== "FunctionExpression") ||
    call?.type !== "CallExpression" ||
    !call.arguments.includes(node)
  ) {
    return;
  }

  return callRoot(call.callee);
}

export function isTestCallback(node: ESTree.Node) {
  const kind = callbackKind(node);

  return kind === "test" || kind === "it";
}

export function tableMethod(node: ESTree.Node) {
  const kind = callbackKind(node);

  if (kind !== "test" && kind !== "it" && kind !== "describe") {
    return null;
  }

  let current = node.parent;

  while (current) {
    if (current.type === "MemberExpression") {
      if (
        !current.computed &&
        current.property.type === "Identifier" &&
        (current.property.name === "each" || current.property.name === "for")
      ) {
        return current.property.name;
      }

      current = current.object;
    } else if (current.type === "CallExpression") {
      current = current.callee;
    } else if (current.type === "TaggedTemplateExpression") {
      current = current.tag;
    } else {
      return null;
    }
  }

  return null;
}

export function isExpectRoot(node: ESTree.Node) {
  if (node.type !== "CallExpression") {
    return false;
  }

  const { callee } = node;

  return (
    (callee.type === "Identifier" && callee.name === "expect") ||
    (callee.type === "MemberExpression" &&
      callee.object.type === "Identifier" &&
      callee.object.name === "expect" &&
      !callee.computed &&
      callee.property.type === "Identifier" &&
      ["element", "poll", "soft"].includes(callee.property.name))
  );
}

export function isExpectChain(node: ESTree.Node) {
  let current = node;

  while (true) {
    if (isExpectRoot(current)) {
      return true;
    }

    if (current.type === "CallExpression") {
      current = current.callee;
    } else if (current.type === "MemberExpression") {
      current = current.object;
    } else {
      return false;
    }
  }
}

const testApis = new Set([
  "test",
  "it",
  "describe",
  "suite",
  "beforeEach",
  "afterEach",
  "beforeAll",
  "afterAll",
]);

const namespace = "*";

function staticKey(node: ESTree.Node, computed: boolean) {
  if (!computed && node.type === "Identifier") {
    return node.name;
  }

  return node.type === "Literal" && typeof node.value === "string"
    ? node.value
    : undefined;
}

function boundName(node: ESTree.Node) {
  const target = node.type === "AssignmentPattern" ? node.left : node;

  return target.type === "Identifier" ? target.name : undefined;
}

function patternKey(pattern: ESTree.Node, name: string) {
  if (pattern.type !== "ObjectPattern") {
    return;
  }

  const property = pattern.properties.find(
    (candidate) =>
      candidate.type === "Property" && boundName(candidate.value) === name,
  );

  return property?.type === "Property"
    ? staticKey(property.key, property.computed)
    : undefined;
}

const bindingName: (
  source: SourceCode,
  node: ESTree.Node & { name: string },
  depth: number,
) => string = (source, node, depth) => {
  let definition = null;

  for (
    let scope: Scope | null = source.getScope(node);
    scope !== null && !definition;
    scope = scope.upper
  ) {
    definition = scope.set.get(node.name)?.defs[0] ?? null;
  }

  const declared = definition?.node;

  if (declared?.type === "ImportSpecifier") {
    return staticKey(declared.imported, false) ?? node.name;
  }

  if (declared?.type === "ImportNamespaceSpecifier") {
    return namespace;
  }

  if (declared?.type !== "VariableDeclarator") {
    return node.name;
  }

  let resolved = patternKey(declared.id, node.name);

  if (declared.id.type === "Identifier" && declared.init && depth < 5) {
    resolved = testCallName(source, declared.init, depth + 1);
  }

  return resolved !== undefined &&
    (testApis.has(resolved) || resolved === namespace)
    ? resolved
    : node.name;
};

export const testCallName: (
  source: SourceCode,
  node: ESTree.Node,
  depth?: number,
) => string | undefined = (source, node, depth = 0) => {
  let current = node;

  while (true) {
    if (current.type === "CallExpression") {
      current = current.callee;
    } else if (current.type === "TaggedTemplateExpression") {
      current = current.tag;
    } else if (current.type === "MemberExpression") {
      if (
        current.object.type === "Identifier" &&
        bindingName(source, current.object, depth) === namespace
      ) {
        return staticKey(current.property, current.computed);
      }

      current = current.object;
    } else {
      return current.type === "Identifier"
        ? bindingName(source, current, depth)
        : undefined;
    }
  }
};

function chainRoot(node: ESTree.Node) {
  let current = node;

  while (true) {
    if (current.type === "CallExpression") {
      current = current.callee;
    } else if (current.type === "TaggedTemplateExpression") {
      current = current.tag;
    } else if (current.type === "MemberExpression") {
      current = current.object;
    } else {
      return current.type === "Identifier" ? current : undefined;
    }
  }
}

function definitionOf(
  source: SourceCode,
  node: ESTree.Node & { name: string },
) {
  for (
    let scope: Scope | null = source.getScope(node);
    scope !== null;
    scope = scope.upper
  ) {
    const variable = scope.set.get(node.name);

    if (variable) {
      return variable.defs[0]?.node ?? null;
    }
  }

  return null;
}

export function testApiName(source: SourceCode, node: ESTree.Node) {
  const name = testCallName(source, node);
  const root = chainRoot(node);

  if (name === undefined || root === undefined) {
    return name;
  }

  const definition = definitionOf(source, root);

  if (
    definition === null ||
    definition.type === "ImportSpecifier" ||
    definition.type === "ImportDefaultSpecifier" ||
    definition.type === "ImportNamespaceSpecifier"
  ) {
    return name;
  }

  if (definition.type !== "VariableDeclarator") {
    return null;
  }

  if (definition.id.type !== "Identifier") {
    return name;
  }

  const resolved = definition.init
    ? testCallName(source, definition.init)
    : undefined;

  return resolved !== undefined && testApis.has(resolved) ? name : undefined;
}
