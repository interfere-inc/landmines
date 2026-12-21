import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

function keyName(node: ESTree.Node) {
  if (node.type !== "Property") {
    return null;
  }

  if (!node.computed && node.key.type === "Identifier") {
    return node.key.name;
  }

  return node.key.type === "Literal" ? node.key.value : null;
}

function member(object: ESTree.ObjectExpression, name: string) {
  return object.properties.find((property) => keyName(property) === name);
}

function configObject(node: ESTree.Node | null) {
  if (node?.type === "ObjectExpression") {
    return node;
  }

  const [argument] = node?.type === "CallExpression" ? node.arguments : [];

  return argument?.type === "ObjectExpression" ? argument : null;
}

function groupOrder(test: ESTree.ObjectExpression) {
  if (test.properties.some((property) => property.type === "SpreadElement")) {
    return null;
  }

  const sequence = member(test, "sequence");

  if (sequence?.type !== "Property") {
    return 0;
  }

  if (
    sequence.value.type !== "ObjectExpression" ||
    sequence.value.properties.some(
      (property) => property.type === "SpreadElement",
    )
  ) {
    return null;
  }

  const order = member(sequence.value, "groupOrder");

  if (order?.type !== "Property") {
    return 0;
  }

  return order.value.type === "Literal" && typeof order.value.value === "number"
    ? order.value.value
    : null;
}

function siblingOrder(element: ESTree.Node | null) {
  const config = configObject(element);
  const test = config && member(config, "test");

  return test?.type === "Property" && test.value.type === "ObjectExpression"
    ? groupOrder(test.value)
    : null;
}

function projectList(config: ESTree.ObjectExpression) {
  const element =
    config.parent.type === "CallExpression" ? config.parent : config;
  const list = element.parent;

  return list.type === "ArrayExpression" && keyName(list.parent) === "projects"
    ? { element, list }
    : null;
}

export const noProjectMaxWorkers = defineRule({
  meta: {
    type: "problem",
    schema: [],
    docs: {
      description:
        "Reject ignored maxWorkers settings inside named Vitest projects.",
    },
    messages: {
      workers:
        "Vitest applies a project's maxWorkers only to a project with its own sequence.groupOrder; in a shared group it does not cap file scheduling. Give the project a distinct sequence.groupOrder, use fileParallelism: false for files that must be serial, or delete this.",
    },
  },
  create(context) {
    const filename = context.physicalFilename.replaceAll("\\", "/");

    if (!/(?:^|\/)vitest[^/]*\.config\.[cm]?[jt]s$/u.test(filename)) {
      return {};
    }

    const rootFile = /(?:^|\/)vitest\.config\.[cm]?[jt]s$/u.test(filename);

    function ignored(config: ESTree.Node, test: ESTree.ObjectExpression) {
      if (config.type !== "ObjectExpression") {
        return false;
      }

      const project = projectList(config);

      if (!project) {
        return (
          !rootFile &&
          member(test, "projects") === undefined &&
          groupOrder(test) === 0
        );
      }

      const order = groupOrder(test);

      return (
        order !== null &&
        project.list.elements.some(
          (element) =>
            element !== project.element && siblingOrder(element) === order,
        )
      );
    }

    return {
      Property(node) {
        if (
          keyName(node) !== "test" ||
          node.value.type !== "ObjectExpression" ||
          member(node.value, "name") === undefined ||
          !ignored(node.parent, node.value)
        ) {
          return;
        }

        for (const property of node.value.properties) {
          if (keyName(property) === "maxWorkers") {
            context.report({ node: property, messageId: "workers" });
          }
        }
      },
    };
  },
});
