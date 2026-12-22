import type { ESTree } from "@oxlint/plugins";
import { defineRule } from "@oxlint/plugins";

import { containsNode, enclosingStatement } from "../lib/ast-search.ts";

const browserTest = /\.browser\.test\.[cm]?[jt]sx?$/u;

const keyActions = new Set(["press", "keyboard", "keyDown", "keyUp"]);

function memberName(node: ESTree.MemberExpression) {
  if (!node.computed && node.property.type === "Identifier") {
    return node.property.name;
  }

  if (
    node.property.type === "Literal" &&
    typeof node.property.value === "string"
  ) {
    return node.property.value;
  }

  return null;
}

function methodName(node: ESTree.CallExpression) {
  return node.callee.type === "MemberExpression"
    ? memberName(node.callee)
    : null;
}

function negated(callee: ESTree.MemberExpression) {
  let current: ESTree.Node = callee.object;

  while (current.type === "MemberExpression") {
    if (memberName(current) === "not") {
      return true;
    }

    current = current.object;
  }

  return false;
}

function focusAssertion(node: ESTree.CallExpression) {
  return (
    node.callee.type === "MemberExpression" &&
    memberName(node.callee) === "toHaveFocus" &&
    !negated(node.callee)
  );
}

function removalAssertion(node: ESTree.CallExpression) {
  return (
    node.callee.type === "MemberExpression" &&
    memberName(node.callee) === "toBeInTheDocument" &&
    negated(node.callee)
  );
}

function escapeString(node: ESTree.Node) {
  return (
    node.type === "Literal" &&
    typeof node.value === "string" &&
    /\bEscape\b/u.test(node.value)
  );
}

function escapeTemplate(node: ESTree.Node) {
  return node.type === "TemplateElement" && /\bEscape\b/u.test(node.value.raw);
}

function escapePress(node: ESTree.Node) {
  return containsNode(node, (candidate) => {
    if (candidate.type !== "CallExpression") {
      return false;
    }

    const method = methodName(candidate);

    return (
      method !== null &&
      keyActions.has(method) &&
      candidate.arguments.some(
        (argument) =>
          argument.type !== "SpreadElement" &&
          (escapeString(argument) ||
            containsNode(
              argument,
              (inner) => escapeString(inner) || escapeTemplate(inner),
            )),
      )
    );
  });
}

function removalAssertionIn(node: ESTree.Node) {
  return containsNode(
    node,
    (candidate) =>
      candidate.type === "CallExpression" && removalAssertion(candidate),
  );
}

export const noEarlyFocusAssertion = defineRule({
  meta: {
    type: "problem",
    schema: [],
    docs: {
      description:
        "Require the popup's removal to be awaited before asserting focus, after Escape in a browser test.",
    },
    messages: {
      focus:
        "Focus returns to the trigger only after the popup has unmounted, so this assertion races the close: it can run while focus is still inside the popup and pass or fail by timing. Await the removal first, e.g. await expect.element(screen.getByRole('menu')).not.toBeInTheDocument(), then assert focus.",
    },
  },
  create(context) {
    if (!browserTest.test(context.physicalFilename)) {
      return {};
    }

    return {
      CallExpression(node) {
        if (!focusAssertion(node)) {
          return;
        }

        const location = enclosingStatement(node);

        if (!location) {
          return;
        }

        let escaped = false;
        let awaitedRemoval = false;

        for (const statement of location.block.body) {
          if (statement === location.statement) {
            break;
          }

          if (escapePress(statement)) {
            escaped = true;
            awaitedRemoval = false;
          }

          if (escaped && removalAssertionIn(statement)) {
            awaitedRemoval = true;
          }
        }

        if (escaped && !awaitedRemoval) {
          context.report({ node, messageId: "focus" });
        }
      },
    };
  },
});
