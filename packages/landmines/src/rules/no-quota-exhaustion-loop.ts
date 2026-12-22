import { defineRule } from "@oxlint/plugins";
import type { ESTree, Scope, SourceCode } from "@oxlint/plugins";
import { z } from "zod";

import { containsNode } from "../lib/ast-search.ts";
import { enclosingCallback, fakeClock } from "../lib/fake-clock.ts";
import { isExpectRoot } from "../lib/test-context.ts";
import { isTestSupportFile } from "../lib/test-file.ts";

const defaultMethods = new Set(["limit", "consume"]);
const limiterName = /limit|quota|throttl/iu;
const admittedNames = new Set(["success", "ok", "allowed"]);
const equalityMatchers = new Set([
  "toBe",
  "toEqual",
  "toStrictEqual",
  "toMatchObject",
  "toHaveProperty",
]);

const noQuotaExhaustionLoopOptions = z
  .tuple([z.object({ methods: z.array(z.string()).optional() })])
  .or(z.tuple([]));

const nameOf: (node: ESTree.Node) => string = (node) => {
  if (node.type === "TSNonNullExpression") {
    return nameOf(node.expression);
  }

  if (node.type === "Identifier") {
    return node.name;
  }

  return node.type === "MemberExpression" &&
    !node.computed &&
    node.property.type === "Identifier"
    ? node.property.name
    : "";
};

function injectsClock(node: ESTree.Node) {
  return (
    node.type === "Property" &&
    !node.computed &&
    ["clock", "now"].includes(nameOf(node.key)) &&
    !(
      node.value.type === "MemberExpression" &&
      nameOf(node.value.object) === "Date"
    )
  );
}

function isFunction(node: ESTree.Node) {
  return (
    node.type === "ArrowFunctionExpression" ||
    node.type === "FunctionExpression" ||
    node.type === "FunctionDeclaration"
  );
}

function runsOnce(loop: ESTree.Node, child: ESTree.Node) {
  return (
    (loop.type === "ForStatement" && loop.init === child) ||
    ((loop.type === "ForOfStatement" || loop.type === "ForInStatement") &&
      loop.right === child)
  );
}

function primingLoop(call: ESTree.Node) {
  let awaited = false;
  let child = call;

  for (
    let current = call.parent;
    current && !isFunction(current);
    child = current, current = current.parent
  ) {
    if (current.type === "AwaitExpression") {
      awaited = true;
    }

    if (
      (current.type === "ForStatement" ||
        current.type === "ForOfStatement" ||
        current.type === "ForInStatement" ||
        current.type === "WhileStatement" ||
        current.type === "DoWhileStatement") &&
      !runsOnce(current, child)
    ) {
      return awaited ? current : null;
    }
  }

  return null;
}

function isReference(node: ESTree.Node) {
  const { parent } = node;

  return (
    node.type === "Identifier" &&
    !(
      parent?.type === "MemberExpression" &&
      parent.property === node &&
      !parent.computed
    ) &&
    !(parent?.type === "Property" && parent.key === node && !parent.computed)
  );
}

function assignedValues(source: SourceCode, node: ESTree.Node) {
  if (node.type !== "Identifier" || !isReference(node)) {
    return [];
  }

  for (
    let scope: Scope | null = source.getScope(node);
    scope;
    scope = scope.upper
  ) {
    const variable = scope.set.get(node.name);

    if (variable) {
      return variable.references.flatMap(({ writeExpr }) => writeExpr ?? []);
    }
  }

  return [];
}

function assertion(node: ESTree.CallExpression) {
  const modifiers = new Set<string>();
  let current: ESTree.Node = node.callee;
  let matcher: string | undefined;

  while (
    current.type === "MemberExpression" &&
    !current.computed &&
    current.property.type === "Identifier"
  ) {
    if (matcher === undefined) {
      matcher = current.property.name;
    } else {
      modifiers.add(current.property.name);
    }

    current = current.object;
  }

  return matcher !== undefined &&
    current.type === "CallExpression" &&
    isExpectRoot(current)
    ? { matcher, modifiers, subject: current.arguments[0] }
    : null;
}

function isWindowValue(node: ESTree.Node) {
  return isReference(node) && !["expect", "undefined"].includes(nameOf(node));
}

function isLiteral(node: ESTree.Node, value: unknown) {
  return node.type === "Literal" && node.value === value;
}

export const noQuotaExhaustionLoop = defineRule({
  meta: {
    type: "problem",
    schema: [
      {
        type: "object",
        properties: {
          methods: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    ],
    docs: {
      description:
        "Disallow using up a rate limit in a loop on the real clock before asserting a rejection.",
    },
    messages: {
      quota:
        "This loop uses up a quota on the real clock. If the limiter's window rolls over before the assertion, the next request is admitted and the test fails. Control the limiter's clock, or test the window boundary explicitly. More requests, retries, longer timeouts and sleeps do not fix it.",
    },
  },
  create(context) {
    if (!isTestSupportFile(context.physicalFilename)) {
      return {};
    }

    const [options] = noQuotaExhaustionLoopOptions.parse(context.options);
    const methods = options?.methods && new Set(options.methods);
    const clock = fakeClock();
    const primes: { call: ESTree.CallExpression; loop: ESTree.Node }[] = [];
    const rejections: ESTree.CallExpression[] = [];
    const windowChecks: ESTree.CallExpression[] = [];

    function isLimiterCall(node: ESTree.Node) {
      if (node.type !== "CallExpression") {
        return false;
      }

      const { callee } = node;

      return methods
        ? methods.has(nameOf(callee))
        : callee.type === "MemberExpression" &&
            defaultMethods.has(nameOf(callee)) &&
            limiterName.test(nameOf(callee.object));
    }

    function readsLimiter(subject: ESTree.Node) {
      return containsNode(
        subject,
        (node) =>
          isLimiterCall(node) ||
          assignedValues(context.sourceCode, node).some((value) =>
            containsNode(value, isLimiterCall),
          ),
      );
    }

    return {
      CallExpression(node) {
        clock.visit(node);

        if (
          nameOf(node.callee) === "setSystemTime" ||
          (nameOf(node.callee) === "useFakeTimers" &&
            node.callee.type === "MemberExpression" &&
            nameOf(node.callee.object) === "sinon")
        ) {
          clock.mark(node);
        }

        const loop = isLimiterCall(node) ? primingLoop(node) : null;

        if (loop) {
          primes.push({ call: node, loop });
        }

        const checked = assertion(node);

        if (!checked?.subject) {
          return;
        }

        const { matcher, modifiers, subject } = checked;
        const limited = readsLimiter(subject);
        const negated = modifiers.has("not");

        const has = (value: unknown) =>
          node.arguments.some((argument) =>
            containsNode(argument, (part) => isLiteral(part, value)),
          );

        const refused =
          has(negated) || matcher === (negated ? "toBeTruthy" : "toBeFalsy");

        if (
          (!negated && equalityMatchers.has(matcher) && has(429)) ||
          (limited &&
            ((refused &&
              containsNode(node, (part) => admittedNames.has(nameOf(part)))) ||
              (!negated && modifiers.has("rejects"))))
        ) {
          rejections.push(node);
        }

        if (
          limited &&
          (subject.type === "BinaryExpression" ||
            node.arguments.some((argument) =>
              containsNode(argument, isWindowValue),
            ))
        ) {
          windowChecks.push(node);
        }
      },
      Property(node) {
        if (injectsClock(node)) {
          clock.mark(node);
        }
      },
      "Program:exit"() {
        for (const { call, loop } of primes) {
          const test = enclosingCallback(call, ["test", "it"]);

          const rejected = rejections.some(
            (node) =>
              test !== null &&
              enclosingCallback(node, ["test", "it"]) === test &&
              node.range[0] >= loop.range[1],
          );

          const followsWindow = windowChecks.some(
            ({ range }) =>
              range[0] >= loop.range[0] && range[1] <= loop.range[1],
          );

          if (rejected && !followsWindow && !clock.controls(call)) {
            context.report({ node: call, messageId: "quota" });
          }
        }
      },
    };
  },
});
