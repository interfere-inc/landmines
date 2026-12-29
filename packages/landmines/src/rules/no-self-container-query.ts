import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

const classAttribute = /^(?:class|className|\w+ClassName)$/u;
const containerUtility = /^!?@container(?:-size)?(?:\/(?<name>[\w-]+))?!?$/u;
const queryName = /\/(?<name>[\w-]+)$/u;
const childSelector = /^\[[^\]]*&[>_+~]/u;
const childUtility = /^!?(?:-?space-[xy]|divide)-/u;
const pseudoElementSelector = /^\[[^\]]*::/u;
const pseudoElements = new Set([
  "before",
  "after",
  "first-letter",
  "first-line",
  "marker",
  "selection",
  "file",
  "placeholder",
  "backdrop",
  "details-content",
]);
const joiners = new Set([
  "cn",
  "clsx",
  "classnames",
  "classNames",
  "cx",
  "twMerge",
  "twJoin",
]);

function childVariant(variant: string) {
  return variant === "*" || variant === "**" || childSelector.test(variant);
}

function pseudoElementVariant(variant: string) {
  return pseudoElements.has(variant) || pseudoElementSelector.test(variant);
}

function segments(token: string) {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;

  for (let index = 0; index < token.length; index += 1) {
    const character = token.charAt(index);

    if (character === "[" || character === "(") {
      depth += 1;
    } else if (character === "]" || character === ")") {
      depth -= 1;
    } else if (character === ":" && depth === 0) {
      parts.push(token.slice(start, index));

      start = index + 1;
    }
  }

  parts.push(token.slice(start));

  return parts;
}

function utilities(classes: string) {
  const containers = new Set<string>();
  const queries: { variant: string; name: string }[] = [];

  for (const token of classes.split(/\s+/u).filter(Boolean)) {
    const parts = segments(token);
    const utility = parts.pop() ?? "";
    const container = containerUtility.exec(utility);

    if (container) {
      containers.add(container.groups?.["name"] ?? "");
    }

    if (
      childUtility.test(utility) ||
      parts.some(
        (variant) => childVariant(variant) || pseudoElementVariant(variant),
      )
    ) {
      continue;
    }

    for (const variant of parts) {
      if (variant.startsWith("@")) {
        queries.push({
          variant,
          name: queryName.exec(variant)?.groups?.["name"] ?? "",
        });
      }
    }
  }

  return { containers, queries };
}

type Branches = Map<ESTree.Node, ESTree.Node>;

function branchesOf(node: ESTree.Node, attribute: ESTree.JSXAttribute) {
  const branches: Branches = new Map();
  let child = node;

  while (child.parent && child !== attribute) {
    const { parent } = child;

    if (
      parent.type === "ConditionalExpression" &&
      (parent.consequent === child || parent.alternate === child)
    ) {
      branches.set(parent, child);
    }

    child = parent;
  }

  return branches;
}

function exclusive(left: Branches, right: Branches) {
  for (const [conditional, branch] of left) {
    const other = right.get(conditional);

    if (other && other !== branch) {
      return true;
    }
  }

  return false;
}

function calleeName(node: ESTree.Node) {
  if (node.type === "Identifier") {
    return node.name;
  }

  return node.type === "MemberExpression" &&
    !node.computed &&
    node.property.type === "Identifier"
    ? node.property.name
    : undefined;
}

function unrelatedCall(call: ESTree.CallExpression, child: ESTree.Node) {
  return (
    call.arguments.some((argument) => argument === child) &&
    !joiners.has(calleeName(call.callee) ?? "") &&
    call.parent.type !== "JSXExpressionContainer"
  );
}

function classAttributeOf(node: ESTree.Node) {
  let child = node;
  let current: ESTree.Node | null = node.parent;

  while (current) {
    if (current.type === "CallExpression" && unrelatedCall(current, child)) {
      return null;
    }

    if (current.type === "JSXAttribute") {
      return current.name.type === "JSXIdentifier" &&
        classAttribute.test(current.name.name)
        ? current
        : null;
    }

    if (current.type === "JSXElement" || current.type === "JSXFragment") {
      return null;
    }

    child = current;
    current = current.parent;
  }

  return null;
}

function enclosingElements(attribute: ESTree.JSXAttribute) {
  const elements: ESTree.JSXElement[] = [];
  for (
    let current: ESTree.Node | null = attribute.parent.parent?.parent ?? null;
    current;
    current = current.parent
  ) {
    if (current.type === "JSXElement") {
      elements.push(current);
    }
  }

  return elements;
}

export const noSelfContainerQuery = defineRule({
  meta: {
    type: "problem",
    schema: [],
    docs: {
      description:
        "Disallow container query variants on the element that declares the container.",
    },
    messages: {
      selfQuery:
        "{{variant}}: never matches this element's own @container; it queries an ancestor container. Move @container to a wrapper element.",
    },
  },
  create(context) {
    type Value = ReturnType<typeof utilities> & { branches: Branches };

    const classes = new Map<ESTree.JSXAttribute, Value[]>();

    function collect(node: ESTree.Node, value: string | null | undefined) {
      const attribute = classAttributeOf(node);

      if (attribute && value) {
        classes.set(attribute, [
          ...(classes.get(attribute) ?? []),
          { ...utilities(value), branches: branchesOf(node, attribute) },
        ]);
      }
    }

    return {
      Literal(node) {
        collect(node, String(node.value));
      },
      TemplateElement(node) {
        collect(node, node.value.cooked);
      },
      "Program:exit"() {
        const byElement = new Map<ESTree.Node, Set<string>>();

        for (const [attribute, values] of classes) {
          const element = attribute.parent.parent;

          if (!element) {
            continue;
          }

          const names = byElement.get(element) ?? new Set<string>();

          for (const value of values) {
            for (const name of value.containers) {
              names.add(name);
            }
          }

          byElement.set(element, names);
        }

        for (const [attribute, values] of classes) {
          const outer = new Set<string>();

          for (const element of enclosingElements(attribute)) {
            for (const name of byElement.get(element) ?? []) {
              outer.add(name);
            }
          }

          const variants = new Set(
            values.flatMap((query) =>
              query.queries
                .filter(
                  ({ name }) =>
                    !(name === "" ? outer.size > 0 : outer.has(name)),
                )
                .filter(({ name }) =>
                  values.some(
                    (container) =>
                      !exclusive(query.branches, container.branches) &&
                      (name === ""
                        ? container.containers.size > 0
                        : container.containers.has(name)),
                  ),
                )
                .map(({ variant }) => variant),
            ),
          );

          for (const variant of variants) {
            context.report({
              node: attribute,
              messageId: "selfQuery",
              data: { variant },
            });
          }
        }
      },
    };
  },
});
