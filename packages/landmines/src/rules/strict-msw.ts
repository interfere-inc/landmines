import { defineRule } from "@oxlint/plugins";
import type { ESTree, Scope, SourceCode, Variable } from "@oxlint/plugins";

import { allowlistSchema, reportAllowed } from "../lib/allowlist.ts";

const starters = new Map([
  ["setupServer", "listen"],
  ["setupWorker", "start"],
  ["defineNetwork", "enable"],
]);

function variableOf(source: SourceCode, node: ESTree.Node, name: string) {
  for (
    let scope: Scope | null = source.getScope(node);
    scope !== null;
    scope = scope.upper
  ) {
    const variable = scope.set.get(name);

    if (variable) {
      return variable;
    }
  }

  return null;
}

function mswFactory(source: SourceCode, node: ESTree.Node | null | undefined) {
  if (node?.type !== "CallExpression") {
    return null;
  }

  const { callee } = node;
  let identifier = callee.type === "Identifier" ? callee : null;

  if (
    callee.type === "MemberExpression" &&
    callee.object.type === "Identifier"
  ) {
    identifier = callee.object;
  }

  if (!identifier) {
    return null;
  }

  for (const { node: definition, parent } of variableOf(
    source,
    identifier,
    identifier.name,
  )?.defs ?? []) {
    if (
      parent?.type !== "ImportDeclaration" ||
      !/^msw(?:\/|$)/u.test(parent.source.value)
    ) {
      continue;
    }

    if (callee.type === "Identifier" && definition.type === "ImportSpecifier") {
      const name =
        definition.imported.type === "Identifier"
          ? definition.imported.name
          : definition.imported.value;

      return starters.has(name) ? name : null;
    }

    if (
      callee.type === "MemberExpression" &&
      definition.type === "ImportNamespaceSpecifier"
    ) {
      let name =
        !callee.computed && callee.property.type === "Identifier"
          ? callee.property.name
          : null;

      if (
        callee.property.type === "Literal" &&
        typeof callee.property.value === "string"
      ) {
        name = callee.property.value;
      }

      return name !== null && starters.has(name) ? name : null;
    }
  }

  return null;
}

function assignedValues(variable: Variable) {
  return variable.references.flatMap((reference) =>
    reference.isWrite() && reference.writeExpr ? [reference.writeExpr] : [],
  );
}

function serverFactory(source: SourceCode, node: ESTree.Node) {
  if (node.type !== "Identifier") {
    const factory = mswFactory(source, node);

    return factory === null ? null : { factory, calls: [node], variable: null };
  }

  const variable = variableOf(source, node, node.name);

  if (!variable) {
    return null;
  }

  const calls = assignedValues(variable).filter(
    (value) => mswFactory(source, value) !== null,
  );
  const factories = new Set(calls.map((call) => mswFactory(source, call)));
  const [factory] = factories;

  return factories.size === 1 && factory ? { factory, calls, variable } : null;
}

function configureOptions(variable: Variable | null) {
  return (variable?.references ?? []).flatMap(({ identifier }) => {
    const member = identifier.parent;

    return member.type === "MemberExpression" &&
      member.object === identifier &&
      ((!member.computed &&
        member.property.type === "Identifier" &&
        member.property.name === "configure") ||
        (member.property.type === "Literal" &&
          member.property.value === "configure")) &&
      member.parent.type === "CallExpression" &&
      member.parent.callee === member &&
      member.parent.arguments.length > 0
      ? [member.parent.arguments[0]]
      : [];
  });
}

function keyName(property: ESTree.ObjectProperty) {
  if (!property.computed && property.key.type === "Identifier") {
    return property.key.name;
  }

  return property.key.type === "Literal" &&
    (typeof property.key.value === "string" ||
      typeof property.key.value === "number")
    ? String(property.key.value)
    : null;
}

const unhandledOptions = new Set(["onUnhandledRequest", "onUnhandledFrame"]);

const networkOptions = new Set(["onUnhandledFrame"]);

function inlineHandler(node: ESTree.Node) {
  return (
    node.type === "ArrowFunctionExpression" ||
    node.type === "FunctionExpression"
  );
}

function namedHandler(source: SourceCode, node: ESTree.Node) {
  if (node.type !== "Identifier") {
    return false;
  }

  const variable = variableOf(source, node, node.name);

  return (
    variable !== null &&
    variable.defs.length > 0 &&
    variable.defs.every(
      ({ type }) => type === "FunctionName" || type === "Variable",
    ) &&
    assignedValues(variable).every((value) => inlineHandler(value)) &&
    variable.defs.some(
      ({ type, node: definition }) =>
        type === "FunctionName" ||
        (definition.type === "VariableDeclarator" &&
          definition.init !== null &&
          inlineHandler(definition.init)),
    )
  );
}

function strictValue(source: SourceCode, node: ESTree.Node) {
  return (
    (node.type === "Literal" && node.value === "error") ||
    inlineHandler(node) ||
    namedHandler(source, node)
  );
}

function invalidateOptions(options: Map<string, boolean>) {
  for (const name of options.keys()) {
    options.set(name, false);
  }
}

function applyOptions(
  source: SourceCode,
  node: ESTree.Node | undefined,
  options: Map<string, boolean>,
  names: Set<string>,
) {
  if (node?.type !== "ObjectExpression") {
    invalidateOptions(options);

    return;
  }

  for (const property of node.properties) {
    if (property.type === "SpreadElement") {
      applyOptions(source, property.argument, options, names);

      continue;
    }

    const name = keyName(property);

    if (name === null) {
      invalidateOptions(options);
    } else if (names.has(name)) {
      options.set(
        name,
        property.kind === "init" && strictValue(source, property.value),
      );
    }
  }
}

function strict(
  source: SourceCode,
  nodes: (ESTree.Node | undefined)[],
  names: Set<string>,
) {
  const options = new Map<string, boolean>();

  for (const node of nodes) {
    applyOptions(source, node, options, names);
  }

  return options.size > 0 && [...options.values()].every(Boolean);
}

export const strictMsw = defineRule({
  meta: {
    type: "problem",
    schema: allowlistSchema,
    docs: {
      description:
        "Fail tests on requests that no MSW handler covers instead of letting them reach the network.",
    },
    messages: {
      lenient:
        'Start MSW with { onUnhandledFrame: "error" } (msw 3) or { onUnhandledRequest: "error" } (msw 2). Add a handler for every request the test makes, with passthrough() for local origins the test owns.',
      stale:
        "This file now has {{count}} lenient MSW starts; lower its strict-msw allowlist entry for {{path}} in .oxlintrc.jsonc to {{count}}, or remove the entry at 0.",
    },
  },
  create(context) {
    const source = context.sourceCode;

    const lenientStarts: ESTree.Node[] = [];

    return {
      CallExpression(node) {
        const { callee } = node;

        if (
          callee.type !== "MemberExpression" ||
          callee.computed ||
          callee.property.type !== "Identifier"
        ) {
          return;
        }

        const server = serverFactory(source, callee.object);

        if (
          server === null ||
          starters.get(server.factory) !== callee.property.name
        ) {
          return;
        }

        const lenient =
          server.factory === "defineNetwork"
            ? server.calls.some(
                (call) =>
                  call.type !== "CallExpression" ||
                  !strict(
                    source,
                    [call.arguments[0], ...configureOptions(server.variable)],
                    networkOptions,
                  ),
              )
            : !strict(source, [node.arguments[0]], unhandledOptions);

        if (lenient) {
          lenientStarts.push(node);
        }
      },
      "Program:exit"(program) {
        reportAllowed(context, program, lenientStarts, "lenient");
      },
    };
  },
});
