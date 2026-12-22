import { defineRule } from "@oxlint/plugins";
import type { ESTree, Scope, SourceCode } from "@oxlint/plugins";

import { enclosingCallback, fakeClock } from "../lib/fake-clock.ts";

function member(node: ESTree.Node, property: string) {
  return (
    node.type === "MemberExpression" &&
    !node.computed &&
    node.property.type === "Identifier" &&
    node.property.name === property
  );
}

function clock(node: ESTree.Node) {
  return (
    node.type === "CallExpression" &&
    member(node.callee, "now") &&
    node.callee.type === "MemberExpression" &&
    node.callee.object.type === "Identifier" &&
    ["Date", "performance"].includes(node.callee.object.name)
  );
}

function variableOf(source: SourceCode, node: ESTree.Node & { name: string }) {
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

function declaredIn(
  source: SourceCode,
  node: ESTree.Node,
  owner: ESTree.Node,
  matches: (init: ESTree.Node | null | undefined) => boolean,
) {
  if (node.type !== "Identifier") {
    return null;
  }

  return (
    variableOf(source, node)?.defs.find(
      ({ node: definition }) =>
        definition.type === "VariableDeclarator" &&
        enclosingCallback(definition, ["test", "it"]) === owner &&
        matches(definition.init),
    )?.node ?? null
  );
}

function subtraction(
  source: SourceCode,
  node: ESTree.Node | null | undefined,
  owner: ESTree.Node | null,
) {
  if (node?.type !== "BinaryExpression" || node.operator !== "-") {
    return null;
  }

  if (clock(node.left)) {
    return "forward";
  }

  if (clock(node.right)) {
    return "reversed";
  }

  if (!owner) {
    return null;
  }

  const later = declaredIn(source, node.left, owner, (init) =>
    Boolean(init && clock(init)),
  );
  const earlier = declaredIn(source, node.right, owner, (init) =>
    Boolean(init && clock(init)),
  );

  if (!later || !earlier) {
    return null;
  }

  return later.range[0] > earlier.range[0] ? "forward" : "reversed";
}

function elapsed(source: SourceCode, node: ESTree.Node) {
  const owner = enclosingCallback(node, ["test", "it"]);
  const direct = subtraction(source, node, owner);

  if (direct || !owner) {
    return direct;
  }

  const definition = declaredIn(
    source,
    node,
    owner,
    (init) => subtraction(source, init, owner) !== null,
  );

  return definition?.type === "VariableDeclarator"
    ? subtraction(source, definition.init, owner)
    : null;
}

export const noElapsedTimeBound = defineRule({
  meta: {
    type: "problem",
    schema: [],
    docs: {
      description:
        "Assert deadline ordering instead of elapsed wall-clock upper bounds.",
    },
    messages: {
      elapsed:
        "An upper bound on elapsed wall-clock time measures how busy the CI host was, not whether the deadline fired. Assert the ordering that proves the deadline (the abort signal fired before the held response, the lock predicate resolved while the lock was held) instead of how long the whole call took.",
    },
  },
  create(context) {
    if (!/\.(?:test|spec)\.[cm]?[jt]sx?$/u.test(context.filename)) {
      return {};
    }

    const violations: ESTree.CallExpression[] = [];
    const clockControl = fakeClock();

    return {
      CallExpression(node) {
        clockControl.visit(node);

        const matcher = node.callee;

        if (
          matcher.type !== "MemberExpression" ||
          matcher.computed ||
          matcher.property.type !== "Identifier"
        ) {
          return;
        }

        let assertion = matcher.object;

        const negated = member(assertion, "not");

        if (negated && assertion.type === "MemberExpression") {
          assertion = assertion.object;
        }

        if (
          assertion.type !== "CallExpression" ||
          assertion.callee.type !== "Identifier" ||
          assertion.callee.name !== "expect"
        ) {
          return;
        }

        const [value] = assertion.arguments;
        const direction = value ? elapsed(context.sourceCode, value) : null;

        if (direction === null) {
          return;
        }

        const flipped = negated !== (direction === "reversed");
        const matchers = flipped
          ? ["toBeGreaterThan", "toBeGreaterThanOrEqual"]
          : ["toBeLessThan", "toBeLessThanOrEqual"];

        if (matchers.includes(matcher.property.name)) {
          violations.push(node);
        }
      },
      "Program:exit"() {
        for (const node of violations) {
          if (!clockControl.controls(node)) {
            context.report({ node, messageId: "elapsed" });
          }
        }
      },
    };
  },
});
