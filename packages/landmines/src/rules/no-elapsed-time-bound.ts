import { defineRule } from "@oxlint/plugins";
import type { ESTree, Scope, SourceCode } from "@oxlint/plugins";

const rootName: (node: ESTree.Node) => string | undefined = (node) => {
  if (node.type === "CallExpression") {
    return rootName(node.callee);
  }

  if (node.type === "MemberExpression") {
    return rootName(node.object);
  }

  if (node.type === "TaggedTemplateExpression") {
    return rootName(node.tag);
  }

  return node.type === "Identifier" ? node.name : undefined;
};

function member(node: ESTree.Node, property: string) {
  return (
    node.type === "MemberExpression" &&
    !node.computed &&
    node.property.type === "Identifier" &&
    node.property.name === property
  );
}

function enclosingCallback(node: ESTree.Node, names: readonly string[]) {
  for (
    let current: ESTree.Node | null = node.parent;
    current;
    current = current.parent
  ) {
    if (
      (current.type === "ArrowFunctionExpression" ||
        current.type === "FunctionExpression") &&
      current.parent.type === "CallExpression" &&
      names.includes(rootName(current.parent.callee) ?? "")
    ) {
      return current;
    }
  }

  return null;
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

function timersCall(node: ESTree.CallExpression, method: string) {
  return (
    member(node.callee, method) &&
    node.callee.type === "MemberExpression" &&
    node.callee.object.type === "Identifier" &&
    ["vi", "jest"].includes(node.callee.object.name)
  );
}

function fakesClock(node: ESTree.CallExpression) {
  const [options] = node.arguments;

  if (options?.type !== "ObjectExpression") {
    return true;
  }

  const toFake = options.properties.find(
    (property) =>
      property.type === "Property" &&
      !property.computed &&
      property.key.type === "Identifier" &&
      property.key.name === "toFake",
  );

  if (toFake?.type !== "Property" || toFake.value.type !== "ArrayExpression") {
    return true;
  }

  return toFake.value.elements.some(
    (element) =>
      element?.type !== "Literal" ||
      element.value === "Date" ||
      element.value === "performance",
  );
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
    const fakeTimers: { owner: ESTree.Node | null; start: number }[] = [];
    const realTimers: { owner: ESTree.Node; start: number }[] = [];

    return {
      CallExpression(node) {
        if (timersCall(node, "useFakeTimers") && fakesClock(node)) {
          fakeTimers.push({
            owner: enclosingCallback(node, ["test", "it", "describe"]),
            start: node.range[0],
          });
        }

        const test = enclosingCallback(node, ["test", "it"]);

        if (timersCall(node, "useRealTimers") && test) {
          realTimers.push({ owner: test, start: node.range[0] });
        }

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
          const ancestors = new Set<ESTree.Node | null>([null]);

          for (
            let current: ESTree.Node | null = node.parent;
            current;
            current = current.parent
          ) {
            ancestors.add(current);
          }

          const fakes = fakeTimers.filter(({ owner }) => ancestors.has(owner));

          const restored = realTimers.some(
            ({ owner, start }) =>
              ancestors.has(owner) &&
              start < node.range[0] &&
              fakes.every((fake) => fake.start < start),
          );

          if (fakes.length === 0 || restored) {
            context.report({ node, messageId: "elapsed" });
          }
        }
      },
    };
  },
});
