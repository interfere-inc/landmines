import type { ESTree } from "@oxlint/plugins";

export type TimerBinding = "setTimeout" | "scheduler" | "namespace";

export type TimerLookup = (node: ESTree.Node) => TimerBinding | undefined;

type FunctionNode = ESTree.ArrowFunctionExpression | ESTree.Function;

export const timerModules = new Set([
  "node:timers/promises",
  "timers/promises",
]);

function staticProperty(node: ESTree.MemberExpression) {
  if (!node.computed && node.property.type === "Identifier") {
    return node.property.name;
  }

  if (node.computed && node.property.type === "Literal") {
    return node.property.value;
  }

  return null;
}

export function importedTimer(specifier: ESTree.Node) {
  if (specifier.type === "ImportSpecifier") {
    const imported =
      specifier.imported.type === "Identifier"
        ? specifier.imported.name
        : specifier.imported.value;

    return imported === "setTimeout" || imported === "scheduler"
      ? imported
      : undefined;
  }

  return specifier.type === "ImportNamespaceSpecifier" ||
    specifier.type === "ImportDefaultSpecifier"
    ? "namespace"
    : undefined;
}

export const timerBinding: (
  node: ESTree.Node,
  lookup: TimerLookup,
) => TimerBinding | undefined = (node, lookup) => {
  if (node.type === "MemberExpression") {
    const property = staticProperty(node);
    const object = timerBinding(node.object, lookup);

    if (object === "namespace") {
      return property === "setTimeout" || property === "scheduler"
        ? property
        : undefined;
    }

    return object === "scheduler" && property === "wait"
      ? "setTimeout"
      : undefined;
  }

  return node.type === "Identifier" ? lookup(node) : undefined;
};

export function isMember(node: ESTree.Node, object: string, property: string) {
  return (
    node.type === "MemberExpression" &&
    node.object.type === "Identifier" &&
    node.object.name === object &&
    node.property.type === "Identifier" &&
    !node.computed &&
    node.property.name === property
  );
}

function isSetTimeout(node: ESTree.Node) {
  return (
    (node.type === "Identifier" && node.name === "setTimeout") ||
    isMember(node, "globalThis", "setTimeout") ||
    isMember(node, "window", "setTimeout")
  );
}

function scheduled(body: ESTree.Node | null) {
  if (body?.type !== "BlockStatement") {
    return body;
  }

  const [statement, ...rest] = body.body;

  return statement?.type === "ExpressionStatement" && rest.length === 0
    ? statement.expression
    : null;
}

function sameReference(node: ESTree.Node | null | undefined, target: string) {
  if (node?.type === "Identifier") {
    return node.name === target;
  }

  return (
    node?.type === "MemberExpression" &&
    node.object.type === "Identifier" &&
    `${node.object.name}.${String(staticProperty(node))}` === target
  );
}

function timeoutResolves(node: ESTree.Node, resolve: string) {
  if (node.type !== "CallExpression" || !isSetTimeout(node.callee)) {
    return false;
  }

  const [handler] = node.arguments;

  if (sameReference(handler, resolve)) {
    return true;
  }

  if (
    handler?.type !== "ArrowFunctionExpression" &&
    handler?.type !== "FunctionExpression"
  ) {
    return false;
  }

  const settle = scheduled(handler.body);

  return (
    settle?.type === "CallExpression" && sameReference(settle.callee, resolve)
  );
}

function resolvesAfterTimeout(node: ESTree.NewExpression) {
  const [executor] = node.arguments;

  if (
    !executor ||
    (executor.type !== "ArrowFunctionExpression" &&
      executor.type !== "FunctionExpression")
  ) {
    return false;
  }

  const [resolve] = executor.params;
  const call = scheduled(executor.body);

  return (
    resolve?.type === "Identifier" &&
    call !== null &&
    timeoutResolves(call, resolve.name)
  );
}

export function isSleep(node: ESTree.Node, lookup: TimerLookup) {
  if (node.type === "NewExpression") {
    return (
      node.callee.type === "Identifier" &&
      node.callee.name === "Promise" &&
      resolvesAfterTimeout(node)
    );
  }

  if (node.type !== "CallExpression") {
    return false;
  }

  return (
    timerBinding(node.callee, lookup) === "setTimeout" ||
    isMember(node.callee, "Bun", "sleep")
  );
}

function deferredNames(declarator: ESTree.VariableDeclarator) {
  const { id, init } = declarator;

  if (
    init?.type !== "CallExpression" ||
    !isMember(init.callee, "Promise", "withResolvers")
  ) {
    return null;
  }

  if (id.type === "Identifier") {
    return { promise: `${id.name}.promise`, resolve: `${id.name}.resolve` };
  }

  if (id.type !== "ObjectPattern") {
    return null;
  }

  const names = { promise: "", resolve: "" };

  for (const property of id.properties) {
    if (
      property.type === "Property" &&
      !property.computed &&
      property.key.type === "Identifier" &&
      (property.key.name === "promise" || property.key.name === "resolve") &&
      property.value.type === "Identifier"
    ) {
      names[property.key.name] = property.value.name;
    }
  }

  return names;
}

export function timedAwaits(fn: FunctionNode, lookup: TimerLookup) {
  const awaits = new Set<ESTree.AwaitExpression>();

  if (fn.body?.type !== "BlockStatement") {
    return awaits;
  }

  const deferreds: { promise: string; resolve: string }[] = [];
  const timed = new Set<string>();

  for (const statement of fn.body.body) {
    if (statement.type === "VariableDeclaration") {
      for (const declarator of statement.declarations) {
        const names = deferredNames(declarator);

        if (names) {
          deferreds.push(names);
        }
      }
    } else if (statement.type === "ExpressionStatement") {
      const { expression } = statement;

      if (expression.type === "AwaitExpression") {
        const { argument } = expression;

        if (
          isSleep(argument, lookup) ||
          deferreds.some(
            ({ promise }) =>
              timed.has(promise) && sameReference(argument, promise),
          )
        ) {
          awaits.add(expression);
        }
      } else {
        for (const { promise, resolve } of deferreds) {
          if (resolve && timeoutResolves(expression, resolve)) {
            timed.add(promise);
          }
        }
      }
    }
  }

  return awaits;
}

export function returned(node: ESTree.Node | null | undefined) {
  if (
    node?.type !== "ArrowFunctionExpression" &&
    node?.type !== "FunctionExpression" &&
    node?.type !== "FunctionDeclaration"
  ) {
    return null;
  }

  const { body } = node;

  if (body?.type !== "BlockStatement") {
    return body ?? null;
  }

  const last = body.body.at(-1);

  return last?.type === "ReturnStatement" ? last.argument : null;
}

export function sleepsInHelper(
  node: ESTree.Node | null | undefined,
  lookup: TimerLookup,
) {
  const value = returned(node);

  if (value && isSleep(value, lookup)) {
    return true;
  }

  return (
    (node?.type === "ArrowFunctionExpression" ||
      node?.type === "FunctionExpression" ||
      node?.type === "FunctionDeclaration") &&
    node.async &&
    timedAwaits(node, lookup).size > 0
  );
}
