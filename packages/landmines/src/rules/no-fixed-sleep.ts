import { defineRule } from "@oxlint/plugins";
import type { ESTree, Scope } from "@oxlint/plugins";

import { z } from "zod";

import { allowlistProperties, reportAllowed } from "../lib/allowlist.ts";
import {
  importedTimer,
  isMember,
  isSleep as isSleepNode,
  sleepsInHelper,
  timedAwaits,
  timerModules,
} from "../lib/sleep.ts";
import { importsSleep } from "../lib/sleep-module.ts";

const defaultRunNow = ["act", "waitFor", "then", "catch", "finally", "step"];

const noFixedSleepOptions = z
  .tuple([z.object({ runNow: z.array(z.string()).optional() })])
  .or(z.tuple([]));

const testCallees = new Set([
  "test",
  "it",
  "beforeEach",
  "afterEach",
  "beforeAll",
  "afterAll",
]);

const storyFile = /\.stories\.[cm]?[jt]sx?$/u;

const calleeRoot: (node: ESTree.Node) => string | undefined = (node) => {
  if (node.type === "CallExpression") {
    return calleeRoot(node.callee);
  }

  if (node.type === "MemberExpression") {
    return calleeRoot(node.object);
  }

  if (node.type === "TaggedTemplateExpression") {
    return calleeRoot(node.tag);
  }

  return node.type === "Identifier" ? node.name : undefined;
};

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

function fakeTimerScope(
  node: ESTree.Node,
  runNow: ReadonlySet<string>,
  isStory: boolean,
) {
  let current = node;
  let sharedSetup = false;

  while (current.type !== "Program") {
    const call =
      current.type === "ArrowFunctionExpression" ||
      current.type === "FunctionExpression"
        ? current.parent
        : null;

    if (isStoryPlay(call, isStory)) {
      return current;
    }

    const name =
      call?.type === "CallExpression" ? calleeRoot(call.callee) : undefined;

    const member =
      call?.type === "CallExpression" && call.callee.type === "MemberExpression"
        ? calleeName(call.callee)
        : undefined;

    if (
      member !== undefined &&
      (defaultRunNow.includes(member) || runNow.has(member))
    ) {
      current = current.parent;

      continue;
    }

    if (sharedSetup) {
      if (name === "describe" || name === "suite") {
        return current;
      }
    } else if (testCallees.has(name ?? "")) {
      if (name === "beforeEach" || name === "beforeAll") {
        sharedSetup = true;
      } else {
        return current;
      }
    }

    current = current.parent;
  }

  return current;
}

function isStoryPlay(node: ESTree.Node | null | undefined, isStory: boolean) {
  if (!isStory || node?.type !== "Property" || node.computed) {
    return false;
  }

  return (
    (node.key.type === "Identifier" && node.key.name === "play") ||
    (node.key.type === "Literal" && node.key.value === "play")
  );
}

const inTestBody: (
  node: ESTree.Node,
  runNow: ReadonlySet<string>,
  isStory: boolean,
) => boolean = (node, runNow, isStory) => {
  let current: ESTree.Node | null = node.parent;

  while (
    current &&
    current.type !== "ArrowFunctionExpression" &&
    current.type !== "FunctionExpression" &&
    current.type !== "FunctionDeclaration"
  ) {
    current = current.parent;
  }

  const parent = current?.parent;

  if (isStoryPlay(parent, isStory)) {
    return true;
  }

  if (parent?.type !== "CallExpression") {
    return false;
  }

  if (testCallees.has(calleeRoot(parent.callee) ?? "")) {
    return true;
  }

  return (
    runNow.has(calleeName(parent.callee) ?? "") &&
    inTestBody(parent, runNow, isStory)
  );
};

const idleStates = new Set(["networkidle", "networkidle0", "networkidle2"]);

function isIdleState(node: ESTree.Node | undefined) {
  return node?.type === "Literal" && idleStates.has(String(node.value));
}

function isTimedWait(node: ESTree.CallExpression) {
  const { callee } = node;

  if (
    callee.type !== "MemberExpression" ||
    callee.computed ||
    callee.property.type !== "Identifier"
  ) {
    return false;
  }

  const [state] = node.arguments;

  return (
    callee.property.name === "waitForTimeout" ||
    (callee.property.name === "waitForLoadState" && isIdleState(state))
  );
}

function waitsUntilIdle(node: ESTree.Node) {
  return (
    node.type === "Property" &&
    !node.computed &&
    node.key.type === "Identifier" &&
    node.key.name === "waitUntil" &&
    isIdleState(node.value)
  );
}

export const noFixedSleep = defineRule({
  meta: {
    type: "problem",
    schema: [
      {
        type: "object",
        properties: {
          ...allowlistProperties,
          runNow: { type: "array", items: { type: "string" } },
        },
        additionalProperties: false,
      },
    ],
    docs: {
      description:
        "Disallow awaiting a fixed real-time sleep in a test or hook body, and Playwright's timed waits anywhere.",
    },
    messages: {
      sleep:
        "Replace this fixed sleep with a signal: await the operation itself or a promise its handler resolves. To move time, use fake timers (vi.useFakeTimers() or jest.useFakeTimers()) and advance them. A sleep guesses how long real work takes and fails under CPU load.",
      timedWait:
        "Replace this timed Playwright wait with the state you need: a web-first assertion (await expect(locator).toBeVisible()), page.waitForResponse, page.waitForEvent or page.waitForFunction. waitForTimeout and networkidle guess how long real work takes and fail under CPU load.",
      stale:
        "This file now has {{count}} fixed sleeps; lower its no-fixed-sleep allowlist entry for {{path}} in .oxlintrc.jsonc to {{count}}, or remove the entry at 0.",
    },
  },
  create(context) {
    const [options] = noFixedSleepOptions.parse(context.options);
    const runNow = new Set(options?.runNow ?? defaultRunNow);
    const isStory = storyFile.test(context.filename.replaceAll("\\", "/"));
    const sleeps: ESTree.Node[] = [];
    const fakeTimers = new Set<ESTree.Node>();
    const blockingSleeps: ESTree.Node[] = [];
    const timedWaits: ESTree.Node[] = [];
    const helperCalls: [ESTree.Node, ESTree.IdentifierReference][] = [];
    const timedAwaitsOf = new WeakMap<ESTree.Node, ReadonlySet<ESTree.Node>>();

    function binding(node: ESTree.Node) {
      if (node.type !== "Identifier") {
        return null;
      }

      for (
        let scope: Scope | null = context.sourceCode.getScope(node);
        scope !== null;
        scope = scope.upper
      ) {
        const definition = scope.set.get(node.name)?.defs[0];

        if (definition) {
          return definition;
        }
      }

      return null;
    }

    function lookup(node: ESTree.Node) {
      const definition = binding(node);

      if (!definition) {
        return node.type === "Identifier" && node.name === "scheduler"
          ? "scheduler"
          : undefined;
      }

      const { node: importedNode, parent } = definition;

      return parent?.type === "ImportDeclaration" &&
        timerModules.has(parent.source.value)
        ? importedTimer(importedNode)
        : undefined;
    }

    function isSleep(node: ESTree.Node) {
      return isSleepNode(node, lookup);
    }

    function awaitsTimedDeferred(node: ESTree.AwaitExpression) {
      const statement = node.parent;
      const body = statement.parent;
      const fn = body?.parent;

      if (
        statement.type !== "ExpressionStatement" ||
        body?.type !== "BlockStatement" ||
        (fn?.type !== "ArrowFunctionExpression" &&
          fn?.type !== "FunctionExpression")
      ) {
        return false;
      }

      let awaits = timedAwaitsOf.get(fn);

      if (!awaits) {
        awaits = timedAwaits(fn, lookup);
        timedAwaitsOf.set(fn, awaits);
      }

      return awaits.has(node);
    }

    function helperSleeps(callee: ESTree.IdentifierReference) {
      const definition = binding(callee);

      if (!definition) {
        return false;
      }

      const { node, parent } = definition;

      if (node.type === "FunctionDeclaration") {
        return sleepsInHelper(node, lookup);
      }

      if (node.type === "VariableDeclarator") {
        return (
          node.id.type === "Identifier" && sleepsInHelper(node.init, lookup)
        );
      }

      if (parent?.type !== "ImportDeclaration") {
        return false;
      }

      if (node.type === "ImportSpecifier") {
        return importsSleep(
          context.physicalFilename,
          parent.source.value,
          node.imported.type === "Identifier"
            ? node.imported.name
            : node.imported.value,
        );
      }

      return (
        node.type === "ImportDefaultSpecifier" &&
        importsSleep(context.physicalFilename, parent.source.value, "default")
      );
    }

    function usesFakeTimers(node: ESTree.Node) {
      let current: ESTree.Node | null = node;

      while (current) {
        if (fakeTimers.has(current)) {
          return true;
        }

        current = current.parent;
      }

      return false;
    }

    return {
      CallExpression(node) {
        if (
          isMember(node.callee, "vi", "useFakeTimers") ||
          isMember(node.callee, "jest", "useFakeTimers")
        ) {
          fakeTimers.add(fakeTimerScope(node, runNow, isStory));
        }

        if (isTimedWait(node)) {
          timedWaits.push(node);
        }

        if (
          isMember(node.callee, "Bun", "sleepSync") &&
          inTestBody(node, runNow, isStory)
        ) {
          blockingSleeps.push(node);
        }
      },
      Property(node) {
        if (waitsUntilIdle(node)) {
          timedWaits.push(node);
        }
      },
      AwaitExpression(node) {
        if (!inTestBody(node, runNow, isStory)) {
          return;
        }

        const { argument } = node;

        if (isSleep(argument) || awaitsTimedDeferred(node)) {
          sleeps.push(node);
        } else if (
          argument.type === "CallExpression" &&
          argument.callee.type === "Identifier"
        ) {
          helperCalls.push([node, argument.callee]);
        }
      },
      ReturnStatement(node) {
        if (
          node.argument &&
          isSleep(node.argument) &&
          inTestBody(node, runNow, isStory)
        ) {
          sleeps.push(node.argument);
        }
      },
      ArrowFunctionExpression(node) {
        if (isSleep(node.body) && inTestBody(node.body, runNow, isStory)) {
          sleeps.push(node.body);
        }
      },
      "Program:exit"(program) {
        for (const [node, callee] of helperCalls) {
          if (helperSleeps(callee)) {
            sleeps.push(node);
          }
        }

        reportAllowed(
          context,
          program,
          [
            ...sleeps.filter((node) => !usesFakeTimers(node)),
            ...blockingSleeps,
            ...timedWaits,
          ],
          "sleep",
          undefined,
          (node) => (timedWaits.includes(node) ? "timedWait" : "sleep"),
        );
      },
    };
  },
});
