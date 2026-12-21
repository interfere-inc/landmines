import { defineRule } from "@oxlint/plugins";
import type { ESTree, Scope, SourceCode, Variable } from "@oxlint/plugins";

import { allowlistSchema, reportAllowed } from "../lib/allowlist.ts";
import { containsNode } from "../lib/ast-search.ts";

const ioMethods = new Set([
  "get",
  "post",
  "put",
  "patch",
  "delete",
  "head",
  "request",
  "query",
  "execute",
]);

const chainMethods = new Set(["then", "catch", "finally"]);

function unwrap(node: ESTree.Node) {
  let current = node;

  while (
    current.type === "TSAsExpression" ||
    current.type === "TSSatisfiesExpression" ||
    current.type === "TSNonNullExpression" ||
    current.type === "TSTypeAssertion" ||
    current.type === "ParenthesizedExpression" ||
    current.type === "ChainExpression"
  ) {
    current = current.expression;
  }

  return current;
}

function propertyName(node: ESTree.Node, computed: boolean) {
  if (!computed && node.type === "Identifier") {
    return node.name;
  }

  return node.type === "Literal" && typeof node.value === "string"
    ? node.value
    : null;
}

function memberName(node: ESTree.Node) {
  return node.type === "MemberExpression"
    ? propertyName(node.property, node.computed)
    : null;
}

function isGlobalMember(node: ESTree.Node, object: string, property: string) {
  if (
    node.type !== "MemberExpression" ||
    propertyName(node.property, node.computed) !== property
  ) {
    return false;
  }

  const target = unwrap(node.object);

  return (
    (target.type === "Identifier" && target.name === object) ||
    (target.type === "MemberExpression" &&
      target.object.type === "Identifier" &&
      target.object.name === "globalThis" &&
      propertyName(target.property, target.computed) === object)
  );
}

function isPromiseCall(
  node: ESTree.Node | null | undefined,
  method: string,
): node is ESTree.CallExpression {
  return (
    node?.type === "CallExpression" &&
    isGlobalMember(node.callee, "Promise", method)
  );
}

function variableOf(source: SourceCode, node: ESTree.Node | null | undefined) {
  if (node?.type !== "Identifier") {
    return null;
  }

  for (
    let scope: Scope | null = source.getScope(node);
    scope;
    scope = scope.upper
  ) {
    const variable = scope.set.get(node.name);

    if (variable) {
      return variable;
    }
  }

  return null;
}

function constValue(source: SourceCode, node: ESTree.Node) {
  let current = unwrap(node);

  for (let depth = 0; current.type === "Identifier" && depth < 5; depth++) {
    const variable = variableOf(source, current);
    const [definition] = variable?.defs ?? [];

    if (
      variable?.defs.length !== 1 ||
      definition?.node.type !== "VariableDeclarator" ||
      definition.node.id.type !== "Identifier" ||
      definition.parent?.type !== "VariableDeclaration" ||
      definition.parent.kind !== "const" ||
      definition.node.init === null
    ) {
      return current;
    }

    current = unwrap(definition.node.init);
  }

  return current;
}

function ioCall(source: SourceCode, node: ESTree.Node) {
  let current = constValue(source, node);

  while (
    current.type === "CallExpression" &&
    current.callee.type === "MemberExpression" &&
    chainMethods.has(memberName(current.callee) ?? "")
  ) {
    current = constValue(source, current.callee.object);
  }

  if (current.type !== "CallExpression") {
    return null;
  }

  const name =
    current.callee.type === "Identifier"
      ? current.callee.name
      : memberName(current.callee);

  return name !== null &&
    (/^fetch(?:[A-Z]|$)/u.test(name) ||
      (current.callee.type === "MemberExpression" && ioMethods.has(name)))
    ? current
    : null;
}

function staticSignal(source: SourceCode, node: ESTree.Node) {
  const parts: string[] = [];
  let current = unwrap(node);

  while (current.type === "MemberExpression") {
    if (current.optional) {
      return null;
    }

    const name = propertyName(current.property, current.computed);

    if (name === null) {
      return null;
    }

    parts.push(name);
    current = unwrap(current.object);
  }

  let root: Variable | string | null = null;

  if (current.type === "ThisExpression") {
    root = "this";
  } else if (current.type === "Identifier" && current.name !== "undefined") {
    root = variableOf(source, current) ?? current.name;
  }

  return root === null ? null : { root, path: parts.toReversed().join(".") };
}

function canonicalSignal(source: SourceCode, raw: ESTree.Node) {
  const value = unwrap(raw);
  const direct = staticSignal(source, value);

  if (direct === null || value.type !== "Identifier") {
    return direct;
  }

  const resolved = constValue(source, value);

  if (resolved === value) {
    return direct;
  }

  if (
    (resolved.type === "CallExpression" &&
      isGlobalMember(resolved.callee, "AbortSignal", "timeout")) ||
    (resolved.type === "Identifier" && resolved.name === "undefined") ||
    (resolved.type === "Literal" && resolved.value === null) ||
    (resolved.type === "UnaryExpression" && resolved.operator === "void")
  ) {
    return null;
  }

  return staticSignal(source, resolved) ?? direct;
}

const signalFromObject: (
  source: SourceCode,
  node: ESTree.Node,
  depth?: number,
) => ESTree.Node | null = (source, node, depth = 0) => {
  if (depth > 3) {
    return null;
  }

  const object = constValue(source, node);

  if (object.type !== "ObjectExpression") {
    return null;
  }

  let signal: ESTree.Node | null = null;

  for (const property of object.properties) {
    if (property.type === "SpreadElement") {
      signal = signalFromObject(source, property.argument, depth + 1) ?? signal;
    } else if (propertyName(property.key, property.computed) === "signal") {
      signal = property.value;
    }
  }

  return signal;
};

function signalOf(source: SourceCode, call: ESTree.CallExpression) {
  for (const argument of call.arguments) {
    if (argument.type === "SpreadElement") {
      continue;
    }

    const signal = signalFromObject(source, argument);

    if (signal !== null) {
      return canonicalSignal(source, signal);
    }
  }

  return null;
}

function sharesSignal(
  source: SourceCode,
  io: readonly { call: ESTree.CallExpression }[],
) {
  const [first, ...rest] = io.map(({ call }) => signalOf(source, call));

  return (
    first !== null &&
    first !== undefined &&
    rest.every(
      (other) =>
        other !== null &&
        other.root === first.root &&
        other.path === first.path,
    )
  );
}

function isFunction(node: ESTree.Node) {
  return (
    node.type === "ArrowFunctionExpression" ||
    node.type === "FunctionExpression" ||
    node.type === "FunctionDeclaration"
  );
}

function within(root: ESTree.Node, predicate: (node: ESTree.Node) => boolean) {
  return containsNode(root, (node) => {
    if (!predicate(node)) {
      return false;
    }

    for (
      let current: ESTree.Node | null = node.parent;
      current && current !== root;
      current = current.parent
    ) {
      if (isFunction(current)) {
        return false;
      }
    }

    return true;
  });
}

function awaitedPromiseAll(node: ESTree.Node) {
  const callbacks: ESTree.Node[] = [];
  let current = unwrap(node);

  while (
    current.type === "CallExpression" &&
    current.callee.type === "MemberExpression" &&
    chainMethods.has(memberName(current.callee) ?? "")
  ) {
    const method = memberName(current.callee);
    const callback =
      method === "then" ? current.arguments[1] : current.arguments[0];

    if (callback && callback.type !== "SpreadElement") {
      callbacks.push(callback);
    }

    current = unwrap(current.callee.object);
  }

  return isPromiseCall(current, "all") ? { call: current, callbacks } : null;
}

function settledOnRejection(
  source: SourceCode,
  awaited: { call: ESTree.CallExpression; callbacks: readonly ESTree.Node[] },
  promises: ESTree.Node,
  io: readonly { element: ESTree.Node }[],
) {
  const promiseVariable = variableOf(source, unwrap(promises));

  function settlesSame(settled: ESTree.Node | undefined) {
    if (settled === undefined) {
      return false;
    }

    const raw = unwrap(settled);

    if (
      promiseVariable !== null &&
      variableOf(source, raw) === promiseVariable
    ) {
      return true;
    }

    const list = constValue(source, raw);

    if (list.type !== "ArrayExpression") {
      return false;
    }

    const settledVariables = new Set(
      list.elements.map(
        (element) => element && variableOf(source, unwrap(element)),
      ),
    );

    return io.every(({ element }) => {
      const variable = variableOf(source, unwrap(element));

      return variable !== null && settledVariables.has(variable);
    });
  }

  function settlesExpression(expression: ESTree.Node | null) {
    if (expression === null) {
      return false;
    }

    const resolved = constValue(
      source,
      expression.type === "AwaitExpression" ? expression.argument : expression,
    );

    return (
      isPromiseCall(resolved, "allSettled") &&
      settlesSame(resolved.arguments[0])
    );
  }

  function settlesInBlock(block: ESTree.Node, allowReturn: boolean) {
    return within(
      block,
      (node) =>
        (node.type === "AwaitExpression" ||
          (allowReturn && node.type === "ReturnStatement")) &&
        settlesExpression(node.argument),
    );
  }

  if (
    awaited.callbacks.some((handler) => {
      const callback = constValue(source, handler);

      if (
        (callback.type !== "ArrowFunctionExpression" &&
          callback.type !== "FunctionExpression") ||
        !callback.body
      ) {
        return false;
      }

      return callback.body.type === "BlockStatement"
        ? settlesInBlock(callback.body, true)
        : settlesExpression(callback.body);
    })
  ) {
    return true;
  }

  let current: ESTree.Node = awaited.call;

  while (current.parent) {
    const parent: ESTree.Node = current.parent;

    if (isFunction(parent)) {
      return false;
    }

    if (parent.type === "TryStatement") {
      const fromTry = parent.block === current;

      if (
        (fromTry &&
          parent.handler !== null &&
          settlesInBlock(parent.handler.body, true)) ||
        ((fromTry || parent.handler === current) &&
          parent.finalizer !== null &&
          settlesInBlock(parent.finalizer, false))
      ) {
        return true;
      }
    }

    current = parent;
  }

  return false;
}

export const noUnsettledPromiseAll = defineRule({
  meta: {
    type: "problem",
    schema: allowlistSchema,
    docs: {
      description:
        "Disallow awaiting Promise.all over I/O calls without settling or cancelling the siblings when one rejects.",
    },
    messages: {
      unsettled:
        "Promise.all over I/O rejects on the first failure while the sibling requests keep running, so their work lands after the caller stopped watching (in tests, inside the next test). Settle them before the error escapes (`try { return await Promise.all(reads); } finally { await Promise.allSettled(reads); }`), or cancel them with one shared AbortSignal.",
      stale:
        "This file now has {{count}} unsettled Promise.all calls; lower its no-unsettled-promise-all allowlist entry for {{path}} in .oxlintrc.jsonc to {{count}}, or remove the entry at 0.",
    },
  },
  create(context) {
    const source = context.sourceCode;
    const violations: ESTree.Node[] = [];

    return {
      AwaitExpression(node) {
        const awaited = awaitedPromiseAll(node.argument);

        if (!awaited) {
          return;
        }

        const [promises] = awaited.call.arguments;

        if (promises === undefined) {
          return;
        }

        const list = constValue(source, promises);

        if (list.type !== "ArrayExpression") {
          return;
        }

        const io = list.elements.flatMap((element) => {
          const call = element && ioCall(source, element);

          return element && call ? [{ element, call }] : [];
        });

        if (
          io.length >= 2 &&
          !sharesSignal(source, io) &&
          !settledOnRejection(source, awaited, promises, io)
        ) {
          violations.push(awaited.call);
        }
      },
      "Program:exit"(program) {
        reportAllowed(context, program, violations, "unsettled");
      },
    };
  },
});
