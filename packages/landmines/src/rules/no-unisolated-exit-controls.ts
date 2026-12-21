import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

const interactiveTags = new Set([
  "a",
  "button",
  "details",
  "input",
  "option",
  "select",
  "summary",
  "textarea",
]);

const interactiveProps = new Set([
  "contentEditable",
  "href",
  "onChange",
  "onClick",
  "onKeyDown",
  "onSubmit",
  "tabIndex",
]);

const motionNamespaces = new Set(["motion", "m"]);

function jsxElementName(node: ESTree.JSXElement) {
  return node.openingElement.name;
}

function isAnimatePresence(node: ESTree.JSXElement) {
  const name = jsxElementName(node);

  return name.type === "JSXIdentifier" && name.name === "AnimatePresence";
}

function isMotionElement(node: ESTree.JSXElement) {
  const name = jsxElementName(node);

  return (
    name.type === "JSXMemberExpression" &&
    name.object.type === "JSXIdentifier" &&
    motionNamespaces.has(name.object.name)
  );
}

function attributeName(attribute: ESTree.JSXAttribute | ESTree.JSXSpreadAttribute) {
  if (attribute.type !== "JSXAttribute") {
    return undefined;
  }

  return attribute.name.type === "JSXIdentifier"
    ? attribute.name.name
    : undefined;
}

function hasAttribute(node: ESTree.JSXElement, target: string) {
  return node.openingElement.attributes.some(
    (attribute) => attributeName(attribute) === target,
  );
}

function isIntrinsicInteractive(node: ESTree.JSXElement) {
  const name = jsxElementName(node);

  if (name.type !== "JSXIdentifier") {
    return false;
  }

  if (interactiveTags.has(name.name)) {
    return true;
  }

  return node.openingElement.attributes.some((attribute) => {
    const key = attributeName(attribute);

    return key !== undefined && interactiveProps.has(key);
  });
}

function hasInteractiveDescendant(node: ESTree.JSXElement): boolean {
  for (const child of node.children) {
    if (child.type === "JSXElement") {
      if (isIntrinsicInteractive(child) || hasInteractiveDescendant(child)) {
        return true;
      }
    } else if (child.type === "JSXFragment") {
      for (const fragmentChild of child.children) {
        if (
          fragmentChild.type === "JSXElement" &&
          (isIntrinsicInteractive(fragmentChild) ||
            hasInteractiveDescendant(fragmentChild))
        ) {
          return true;
        }
      }
    }
  }

  return false;
}

function configuredMotionMajor(options: readonly unknown[]) {
  const first = options[0];

  if (typeof first !== "object" || first === null) {
    return undefined;
  }

  const version = (first as { motionMajorVersion?: unknown })
    .motionMajorVersion;

  return typeof version === "number" ? version : undefined;
}

function isProtected(node: ESTree.JSXElement) {
  return hasAttribute(node, "inert") || hasAttribute(node, "aria-hidden");
}

function directMotionChildren(node: ESTree.JSXElement) {
  const elements: ESTree.JSXElement[] = [];

  for (const child of node.children) {
    if (child.type === "JSXElement") {
      elements.push(child);
    } else if (
      child.type === "JSXExpressionContainer" &&
      child.expression.type === "JSXElement"
    ) {
      elements.push(child.expression);
    }
  }

  return elements;
}

export const noUnisolatedExitControls = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow direct keyed Motion exit subtrees with interactive descendants when automatic exit inertness is unavailable.",
    },
    schema: [
      {
        type: "object",
        properties: {
          motionMajorVersion: {
            type: "number",
          },
        },
        additionalProperties: false,
      },
    ],
    messages: {
      unisolated:
        "Direct keyed motion child with an exit prop contains interactive controls without presence isolation. Upgrade to Motion 15+ (or configure motionMajorVersion >= 15), or wrap the subtree in a component that reads useIsPresent() and applies inert and aria-hidden while absent.",
    },
  },
  createOnce(context) {
    return {
      JSXElement(node) {
        const major = configuredMotionMajor(context.options);

        if (major !== undefined && major >= 15) {
          return;
        }

        if (!isAnimatePresence(node)) {
          return;
        }

        for (const child of directMotionChildren(node)) {
          if (
            !isMotionElement(child) ||
            !hasAttribute(child, "key") ||
            !hasAttribute(child, "exit") ||
            isProtected(child)
          ) {
            continue;
          }

          if (hasInteractiveDescendant(child)) {
            context.report({
              node: child.openingElement,
              messageId: "unisolated",
            });
          }
        }
      },
    };
  },
});
