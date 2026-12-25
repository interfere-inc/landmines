import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

const locatorActions = new Set([
  "blur",
  "check",
  "clear",
  "click",
  "dblClick",
  "fill",
  "focus",
  "hover",
  "press",
  "selectOptions",
  "uncheck",
]);

const locatorFactories = new Set([
  "getByAltText",
  "getByLabel",
  "getByPlaceholder",
  "getByRole",
  "getByTestId",
  "getByText",
  "getByTitle",
  "locator",
]);

const locatorChainMethods = new Set([
  ...locatorFactories,
  "and",
  "filter",
  "first",
  "last",
  "nth",
  "or",
]);

const fakeTimerTargets = new Set([
  "cancelAnimationFrame",
  "clearInterval",
  "clearTimeout",
  "requestAnimationFrame",
  "setInterval",
  "setTimeout",
]);

const timerAdvanceMethods = new Set([
  "advanceTimersByTime",
  "advanceTimersByTimeAsync",
  "advanceTimersToNextTimer",
  "advanceTimersToNextTimerAsync",
  "runAllTimers",
  "runAllTimersAsync",
  "runOnlyPendingTimers",
  "runOnlyPendingTimersAsync",
]);

const testCallees = new Set(["it", "test"]);
const setupCallees = new Set(["beforeAll", "beforeEach"]);
const suiteCallees = new Set(["describe", "suite"]);
const timerNamespaces = new Set(["vi", "vitest"]);

function getPropertyName(node: ESTree.Node) {
  if (node.type === "Identifier") {
    return node.name;
  }

  return node.type === "Literal" && typeof node.value === "string"
    ? node.value
    : undefined;
}

function isTimerMethodCall(
  node: ESTree.CallExpression,
  names: ReadonlySet<string>,
) {
  if (node.callee.type !== "MemberExpression" || node.callee.computed) {
    return false;
  }

  const obj = node.callee.object;
  const prop = getPropertyName(node.callee.property);

  return (
    obj.type === "Identifier" &&
    timerNamespaces.has(obj.name) &&
    prop !== undefined &&
    names.has(prop)
  );
}

function isUseFakeTimersCall(node: ESTree.CallExpression) {
  return isTimerMethodCall(node, new Set(["useFakeTimers"]));
}

function isUseRealTimersCall(node: ESTree.CallExpression) {
  return isTimerMethodCall(node, new Set(["useRealTimers"]));
}

function fakesTimeoutOrAnimationTimers(node: ESTree.CallExpression) {
  const firstArg = node.arguments[0];

  if (!firstArg || firstArg.type !== "ObjectExpression") {
    return true;
  }

  const toFakeProp = firstArg.properties.find(
    (prop) =>
      prop.type === "Property" &&
      !prop.computed &&
      getPropertyName(prop.key) === "toFake",
  );

  if (!toFakeProp || toFakeProp.type !== "Property") {
    return true;
  }

  if (toFakeProp.value.type !== "ArrayExpression") {
    return true;
  }

  return toFakeProp.value.elements.some(
    (element) =>
      element !== null &&
      element.type === "Literal" &&
      typeof element.value === "string" &&
      fakeTimerTargets.has(element.value),
  );
}

function isLocatorReceiver(node: ESTree.Node): boolean {
  if (node.type === "CallExpression") {
    if (node.callee.type === "Identifier") {
      return locatorFactories.has(node.callee.name);
    }

    if (node.callee.type === "MemberExpression" && !node.callee.computed) {
      const prop = getPropertyName(node.callee.property);

      if (prop === undefined) {
        return false;
      }

      if (
        node.callee.object.type === "Identifier" &&
        node.callee.object.name === "page" &&
        locatorFactories.has(prop)
      ) {
        return true;
      }

      if (locatorChainMethods.has(prop)) {
        return isLocatorReceiver(node.callee.object);
      }
    }
  }

  return false;
}

function isLocatorActionCall(node: ESTree.CallExpression) {
  if (node.callee.type !== "MemberExpression" || node.callee.computed) {
    return false;
  }

  const prop = getPropertyName(node.callee.property);

  if (prop === undefined || !locatorActions.has(prop)) {
    return false;
  }

  return isLocatorReceiver(node.callee.object);
}

function getCalleeRootName(callee: ESTree.Node): string | undefined {
  if (callee.type === "Identifier") {
    return callee.name;
  }

  if (callee.type === "MemberExpression") {
    return getCalleeRootName(callee.object);
  }

  return undefined;
}

function getEnclosingCallName(fnNode: ESTree.Node) {
  const parent = fnNode.parent;

  if (!parent || parent.type !== "CallExpression") {
    return undefined;
  }

  return getCalleeRootName(parent.callee);
}

function isFunctionNode(node: ESTree.Node) {
  return (
    node.type === "ArrowFunctionExpression" ||
    node.type === "FunctionExpression" ||
    node.type === "FunctionDeclaration"
  );
}

function collectCallsInBlock(
  node: ESTree.Node,
  calls: ESTree.CallExpression[],
  skipNestedFunctions: boolean,
) {
  if (node.type === "CallExpression") {
    calls.push(node);
  }

  for (const [key, value] of Object.entries(node)) {
    if (key === "parent" || key === "loc" || key === "range") {
      continue;
    }

    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === "object" && "type" in item) {
          if (skipNestedFunctions && isFunctionNode(item as ESTree.Node)) {
            continue;
          }

          collectCallsInBlock(item as ESTree.Node, calls, skipNestedFunctions);
        }
      }
    } else if (value && typeof value === "object" && "type" in value) {
      if (skipNestedFunctions && isFunctionNode(value as ESTree.Node)) {
        continue;
      }

      collectCallsInBlock(value as ESTree.Node, calls, skipNestedFunctions);
    }
  }
}

function findEnclosingTest(node: ESTree.Node) {
  let current: ESTree.Node | undefined = node;

  while (current && current.type !== "Program") {
    if (isFunctionNode(current)) {
      const name = getEnclosingCallName(current);

      if (name !== undefined && testCallees.has(name)) {
        return current;
      }
    }

    current = current.parent;
  }

  return undefined;
}

function hasFakeTimersInEnclosingSetup(testFn: ESTree.Node) {
  let current: ESTree.Node | null | undefined = testFn.parent;

  while (current) {
    const body =
      current.type === "Program"
        ? current.body
        : current.type === "BlockStatement"
          ? current.body
          : undefined;

    if (body) {
      for (const stmt of body) {
        if (
          stmt.type === "ExpressionStatement" &&
          stmt.expression.type === "CallExpression"
        ) {
          const name = getCalleeRootName(stmt.expression.callee);

          if (name !== undefined && setupCallees.has(name)) {
            const callback = stmt.expression.arguments.find((arg) =>
              isFunctionNode(arg),
            );

            if (callback) {
              const calls: ESTree.CallExpression[] = [];

              collectCallsInBlock(callback, calls, true);

              if (
                calls.some(
                  (call) =>
                    isUseFakeTimersCall(call) &&
                    fakesTimeoutOrAnimationTimers(call),
                )
              ) {
                return true;
              }
            }
          }
        }
      }
    }

    if (current.type === "Program") {
      break;
    }

    if (isFunctionNode(current)) {
      const name = getEnclosingCallName(current);

      if (name !== undefined && suiteCallees.has(name)) {
        current = current.parent;

        continue;
      }
    }

    current = current.parent;
  }

  return false;
}

export const noLocatorActionInFakeTimeWindow = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow browser locator actions under fake timeout or animation timers inside tests that explicitly advance fake timers.",
    },
    schema: [],
    messages: {
      locatorAdvancesFakeTime:
        "Browser locator action `{{action}}` can advance fake timers while pending and drift the timing window asserted in this test.",
    },
  },
  create(context) {
    const inspectedTests = new WeakSet<ESTree.Node>();

    return {
      CallExpression(node) {
        if (!isLocatorActionCall(node)) {
          return;
        }

        const testFn = findEnclosingTest(node);

        if (!testFn || inspectedTests.has(testFn)) {
          return;
        }

        inspectedTests.add(testFn);

        const calls: ESTree.CallExpression[] = [];

        collectCallsInBlock(testFn, calls, true);

        const hasTimerAdvance = calls.some((call) =>
          isTimerMethodCall(call, timerAdvanceMethods),
        );

        if (!hasTimerAdvance) {
          return;
        }

        let fakeTimersActive = hasFakeTimersInEnclosingSetup(testFn);

        for (const call of calls) {
          if (isUseFakeTimersCall(call)) {
            fakeTimersActive = fakesTimeoutOrAnimationTimers(call);

            continue;
          }

          if (isUseRealTimersCall(call)) {
            fakeTimersActive = false;

            continue;
          }

          if (fakeTimersActive && isLocatorActionCall(call)) {
            const action =
              call.callee.type === "MemberExpression"
                ? (getPropertyName(call.callee.property) ?? "action")
                : "action";

            context.report({
              node: call,
              messageId: "locatorAdvancesFakeTime",
              data: { action },
            });
          }
        }
      },
    };
  },
});
