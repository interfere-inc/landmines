import type { ESTree } from "@oxlint/plugins";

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

export function enclosingCallback(node: ESTree.Node, names: readonly string[]) {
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

function timersCall(node: ESTree.CallExpression, method: string) {
  return (
    node.callee.type === "MemberExpression" &&
    !node.callee.computed &&
    node.callee.property.type === "Identifier" &&
    node.callee.property.name === method &&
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

export function fakeClock() {
  const fakeTimers: { owner: ESTree.Node | null; start: number }[] = [];
  const realTimers: { owner: ESTree.Node; start: number }[] = [];

  function mark(node: ESTree.Node) {
    fakeTimers.push({
      owner: enclosingCallback(node, ["test", "it", "describe"]),
      start: node.range[0],
    });
  }

  return {
    mark,
    visit(node: ESTree.CallExpression) {
      if (timersCall(node, "useFakeTimers") && fakesClock(node)) {
        mark(node);
      }

      const test = enclosingCallback(node, ["test", "it"]);

      if (timersCall(node, "useRealTimers") && test) {
        realTimers.push({ owner: test, start: node.range[0] });
      }
    },
    controls(node: ESTree.Node) {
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

      return fakes.length > 0 && !restored;
    },
  };
}
