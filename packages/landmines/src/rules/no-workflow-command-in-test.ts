import { defineRule } from "@oxlint/plugins";
import type { ESTree, Scope, SourceCode } from "@oxlint/plugins";

import { isTestSupportFile } from "../lib/test-file.ts";

const workflowCommand =
  /^\s*(?<command>::(?:error|warning|notice|group|set-output))(?= |::)/iu;
const lineBreak = /\r\n|\r|\n/u;
const consoleMethods = new Set([
  "log",
  "info",
  "warn",
  "error",
  "debug",
  "trace",
]);
const streams = new Set(["stdout", "stderr"]);

function propertyName(node: ESTree.MemberExpression) {
  if (!node.computed && node.property.type === "Identifier") {
    return node.property.name;
  }

  return node.property.type === "Literal" &&
    typeof node.property.value === "string"
    ? node.property.value
    : undefined;
}

function isGlobal(source: SourceCode, node: ESTree.Node, name: string) {
  if (node.type !== "Identifier" || node.name !== name) {
    return false;
  }

  for (
    let scope: Scope | null = source.getScope(node);
    scope !== null;
    scope = scope.upper
  ) {
    const definition = scope.set.get(name)?.defs[0];

    if (definition) {
      return (
        definition.parent?.type === "ImportDeclaration" &&
        definition.node.type !== "ImportSpecifier" &&
        [name, `node:${name}`].includes(definition.parent.source.value)
      );
    }
  }

  return true;
}

function writesToOutput(source: SourceCode, callee: ESTree.Node) {
  if (callee.type !== "MemberExpression") {
    return false;
  }

  const method = propertyName(callee);

  if (isGlobal(source, callee.object, "console")) {
    return consoleMethods.has(method ?? "");
  }

  return (
    method === "write" &&
    callee.object.type === "MemberExpression" &&
    streams.has(propertyName(callee.object) ?? "") &&
    isGlobal(source, callee.object.object, "process")
  );
}

function lineStarts(node: ESTree.Node | undefined): string[] {
  if (node?.type === "BinaryExpression" && node.operator === "+") {
    return lineStarts(node.left);
  }

  if (node?.type === "Literal" && typeof node.value === "string") {
    return node.value.split(lineBreak);
  }

  if (node?.type !== "TemplateLiteral") {
    return [];
  }

  return node.quasis.flatMap((quasi, index) =>
    (quasi.value.cooked ?? "").split(lineBreak).slice(index === 0 ? 0 : 1),
  );
}

export const noWorkflowCommandInTest = defineRule({
  meta: {
    type: "problem",
    schema: [],
    docs: {
      description:
        "Disallow printing a GitHub Actions workflow command such as ::error from a test file, which CI log scanners read as a failure.",
    },
    messages: {
      command:
        "Pass the writer in and assert on the lines it receives instead. The GitHub Actions runner reads a line starting with {{command}} as a workflow command (::error, ::warning and ::notice add annotations, ::group folds the log, ::set-output sets an output), so this test's own output changes the CI run, and anything scanning the log can read a passing test as a failure.",
    },
  },
  create(context) {
    if (!isTestSupportFile(context.physicalFilename)) {
      return {};
    }

    return {
      CallExpression(node) {
        const [first] = node.arguments;
        const command = lineStarts(first)
          .map((line) => workflowCommand.exec(line))
          .find((match) => match !== null);

        if (
          first &&
          command &&
          writesToOutput(context.sourceCode, node.callee)
        ) {
          context.report({
            node: first,
            messageId: "command",
            data: { command: command.groups?.["command"] },
          });
        }
      },
    };
  },
});
