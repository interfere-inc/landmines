import type { ESTree } from "@oxlint/plugins";
import { defineRule } from "@oxlint/plugins";

const browserTest = /\.browser\.test\.[cm]?[jt]sx?$/u;

const moduleMockMethods = new Set(["mock", "doMock"]);

function isViModuleMock(callee: ESTree.MemberExpression) {
  if (callee.object.type !== "Identifier" || callee.object.name !== "vi") {
    return false;
  }

  const { computed, property } = callee;

  if (!computed && property.type === "Identifier") {
    return moduleMockMethods.has(property.name);
  }

  return (
    property.type === "Literal" &&
    typeof property.value === "string" &&
    moduleMockMethods.has(property.value)
  );
}

export const noBrowserModuleMock = defineRule({
  meta: {
    type: "problem",
    schema: [],
    docs: {
      description:
        "Disallow vi.mock() and vi.doMock() in browser-mode test files, where parallel files share one page's module graph and the mock only applies if the module has not been loaded there yet.",
    },
    messages: {
      mock: "vi.mock() only applies if the module has not been loaded in this browser page yet, and browser test files share one page, so this file passes or fails on shard order rather than on its own change. Observe the behaviour some other way: a recording transport, an injected dependency, or a fake at the boundary the test already owns.",
    },
  },
  create(context) {
    if (!browserTest.test(context.physicalFilename)) {
      return {};
    }

    return {
      CallExpression(node) {
        const { callee } = node;

        if (callee.type === "MemberExpression" && isViModuleMock(callee)) {
          context.report({ node, messageId: "mock" });
        }
      },
    };
  },
});
