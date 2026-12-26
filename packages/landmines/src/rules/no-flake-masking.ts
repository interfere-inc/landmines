import { defineRule } from "@oxlint/plugins";
import type { ESTree, Scope, SourceCode, Variable } from "@oxlint/plugins";

import { allowlistSchema, reportAllowed } from "../lib/allowlist.ts";
import { testCallName } from "../lib/test-context.ts";

const testFunctions = new Set(["test", "it", "describe", "suite"]);
const configTimeouts = new Set(["testTimeout", "hookTimeout"]);
const testTimeouts = new Set(["timeout"]);
const playwrightConfigTimeouts = new Set(["timeout", "globalTimeout"]);
const testModules = new Set([
  "vitest",
  "@jest/globals",
  "@playwright/test",
  "bun:test",
]);

const configFile = /(?:^|\/)vite(?:st)?\.[^/]+$/u;
const configModule = /^(?:vite|vite-plus|vitest\/(?:config|node))$/u;

const configFunctions = new Set([
  "defineConfig",
  "defineProject",
  "defineWorkspace",
  "mergeConfig",
]);

function keyName(property: ESTree.Node) {
  if (property.type !== "Property" || property.computed) {
    return null;
  }

  if (property.key.type === "Identifier") {
    return property.key.name;
  }

  return property.key.type === "Literal" ? String(property.key.value) : null;
}

function rootIdentifier(initial: ESTree.Node) {
  let node = initial;

  while (
    node.type === "MemberExpression" ||
    node.type === "CallExpression" ||
    node.type === "TaggedTemplateExpression"
  ) {
    if (node.type === "TaggedTemplateExpression") {
      node = node.tag;
    } else {
      node = node.type === "MemberExpression" ? node.object : node.callee;
    }
  }

  return node.type === "Identifier" ? node : null;
}

function memberName(node: ESTree.Node) {
  return node.type === "MemberExpression" &&
    !node.computed &&
    node.property.type === "Identifier"
    ? node.property.name
    : null;
}

function variableOf(source: SourceCode, node: ESTree.Node, name: string) {
  for (
    let scope: Scope | null = source.getScope(node);
    scope !== null;
    scope = scope.upper
  ) {
    const variable = scope.set.get(name);

    if (variable) {
      return variable;
    }
  }

  return null;
}

const testBinding: (
  source: SourceCode,
  identifier: ESTree.Node & { name: string },
  seen?: Set<Variable>,
) => boolean = (source, identifier, seen = new Set<Variable>()) => {
  const variable = variableOf(source, identifier, identifier.name);

  if (variable === null || variable.defs.length === 0) {
    return true;
  }

  if (seen.has(variable)) {
    return false;
  }

  seen.add(variable);

  return variable.defs.every(({ type, node, parent }) => {
    if (type === "ImportBinding") {
      return (
        parent?.type === "ImportDeclaration" &&
        (testModules.has(parent.source.value) ||
          (node.type === "ImportSpecifier" &&
            node.imported.type === "Identifier" &&
            node.imported.name === "test"))
      );
    }

    if (
      type !== "Variable" ||
      node.type !== "VariableDeclarator" ||
      node.init === null
    ) {
      return false;
    }

    const root = rootIdentifier(node.init);

    return root !== null && testBinding(source, root, seen);
  });
};

function playwrightImport(source: SourceCode, identifier: ESTree.Node) {
  if (identifier.type !== "Identifier") {
    return false;
  }

  return (
    variableOf(source, identifier, identifier.name)?.defs.some(
      ({ type, parent }) =>
        type === "ImportBinding" &&
        parent?.type === "ImportDeclaration" &&
        parent.source.value === "@playwright/test",
    ) ?? false
  );
}

function testIdentifier(source: SourceCode, node: ESTree.Node) {
  return (
    node.type === "Identifier" &&
    testFunctions.has(testCallName(source, node) ?? "") &&
    testBinding(source, node)
  );
}

function vitestConfig(source: SourceCode, filename: string, node: ESTree.Node) {
  if (
    configFile.test(filename.replaceAll("\\", "/")) ||
    source.ast.body.some(
      (statement) =>
        statement.type === "ImportDeclaration" &&
        configModule.test(statement.source.value),
    )
  ) {
    return true;
  }

  for (
    let current: ESTree.Node | null = node.parent;
    current;
    current = current.parent
  ) {
    if (
      current.type === "CallExpression" &&
      configFunctions.has(testCallName(source, current.callee) ?? "")
    ) {
      return true;
    }
  }

  return false;
}

function unwrap(node: ESTree.Node) {
  let current = node;

  while (
    current.type === "TSAsExpression" ||
    current.type === "TSSatisfiesExpression" ||
    current.type === "TSNonNullExpression"
  ) {
    current = current.expression;
  }

  return current;
}

function resolveValue(source: SourceCode, node: ESTree.Node | undefined) {
  let current: ESTree.Node | undefined = node && unwrap(node);

  for (let depth = 0; current?.type === "Identifier" && depth < 5; depth++) {
    const variable = variableOf(source, current, current.name);
    const [definition] = variable?.defs ?? [];

    if (variable?.defs.length !== 1 || definition === undefined) {
      return current;
    }

    if (definition.type === "FunctionName") {
      return definition.node;
    }

    if (
      definition.type !== "Variable" ||
      definition.node.type !== "VariableDeclarator" ||
      definition.node.id.type !== "Identifier" ||
      definition.parent?.type !== "VariableDeclaration" ||
      definition.parent.kind !== "const" ||
      definition.node.init === null
    ) {
      return current;
    }

    current = unwrap(definition.node.init);
  }

  return current;
}

function functionLike(node: ESTree.Node | undefined) {
  return (
    node?.type === "ArrowFunctionExpression" ||
    node?.type === "FunctionExpression" ||
    node?.type === "FunctionDeclaration"
  );
}

function testInfoParameter(source: SourceCode, node: ESTree.Node) {
  if (node.type !== "Identifier") {
    return false;
  }

  const variable = variableOf(source, node, node.name);
  const [definition] = variable?.defs ?? [];

  if (variable?.defs.length !== 1 || definition?.type !== "Parameter") {
    return false;
  }

  const fn = definition.node;

  if (
    (fn.type !== "ArrowFunctionExpression" &&
      fn.type !== "FunctionExpression") ||
    fn.params[1] !== definition.name ||
    fn.parent.type !== "CallExpression" ||
    !fn.parent.arguments.includes(fn)
  ) {
    return false;
  }

  const { callee } = fn.parent;
  const member = memberName(callee);

  if (callee.type === "Identifier") {
    return testIdentifier(source, callee);
  }

  return (
    callee.type === "MemberExpression" &&
    member !== null &&
    member !== "each" &&
    member !== "for" &&
    member !== "extend" &&
    testIdentifier(source, callee.object)
  );
}

function playwrightTimeoutTarget(
  source: SourceCode,
  node: ESTree.CallExpression,
) {
  const { callee } = node;
  const name = memberName(callee);

  if (
    callee.type !== "MemberExpression" ||
    (name !== "setTimeout" && name !== "slow")
  ) {
    return false;
  }

  const [first] = node.arguments;

  if (
    name === "slow" &&
    (first?.type === "TemplateLiteral" ||
      (first?.type === "Literal" && typeof first.value === "string"))
  ) {
    return false;
  }

  const { object } = callee;

  if (object.type === "CallExpression") {
    return (
      object.callee.type === "MemberExpression" &&
      memberName(object.callee) === "info" &&
      testIdentifier(source, object.callee.object)
    );
  }

  return testIdentifier(source, object) || testInfoParameter(source, object);
}

function zero(node: ESTree.Node | undefined) {
  return node?.type === "Literal" && node.value === 0;
}

export const noFlakeMasking = defineRule({
  meta: {
    type: "problem",
    schema: allowlistSchema,
    docs: {
      description:
        "Fix flaky tests at their cause instead of retrying them or raising their timeouts.",
    },
    messages: {
      retry:
        "Do not retry tests. A test that passes on rerun is a flake: wait on the event it depends on and file the failure under the flaky-test tracker.",
      timeout:
        "Do not raise a test's timeout. Wait on the event the test depends on, or move slow shared setup into a beforeAll hook.",
      stale:
        "This file now has {{count}} test timeout bumps; lower its no-flake-masking allowlist entry for {{path}} in .oxlintrc.jsonc to {{count}}, or remove the entry at 0.",
    },
  },
  create(context) {
    const source = context.sourceCode;
    const timeouts: ESTree.Node[] = [];
    const inspected = new Set<ESTree.Node>();

    function testCall(node: ESTree.CallExpression) {
      const root = rootIdentifier(node.callee);
      const member = memberName(node.callee);

      return (
        root !== null &&
        testFunctions.has(testCallName(source, node.callee) ?? "") &&
        member !== "each" &&
        member !== "for" &&
        member !== "extend" &&
        member !== "scoped" &&
        member !== "override" &&
        member !== "configure" &&
        testBinding(source, root)
      );
    }

    function inspect(node: ESTree.Node | undefined, keys: ReadonlySet<string>) {
      if (node?.type !== "ObjectExpression" || inspected.has(node)) {
        return;
      }

      inspected.add(node);

      for (const property of node.properties) {
        const key = keyName(property);

        if (key === "retry") {
          context.report({ node: property, messageId: "retry" });
        } else if (key !== null && keys.has(key)) {
          timeouts.push(property);
        }
      }
    }

    function inspectRetries(...nodes: (ESTree.Node | undefined | null)[]) {
      let retry: ESTree.Node | undefined;

      for (const node of nodes) {
        if (node?.type !== "ObjectExpression") {
          continue;
        }

        for (const property of node.properties) {
          if (property.type !== "Property") {
            continue;
          }

          const key = keyName(property);

          if (key === "retries") {
            retry = zero(property.value) ? undefined : property;
          } else if (
            key === "projects" &&
            property.value.type === "ArrayExpression"
          ) {
            for (const project of property.value.elements) {
              inspectRetries(project);
            }
          }
        }
      }

      if (retry) {
        context.report({ node: retry, messageId: "retry" });
      }
    }

    function inspectConfigTimeouts(
      ...nodes: (ESTree.Node | undefined | null)[]
    ) {
      for (const node of nodes) {
        if (node?.type !== "ObjectExpression") {
          continue;
        }

        for (const property of node.properties) {
          if (property.type !== "Property") {
            continue;
          }

          const key = keyName(property);

          if (key !== null && playwrightConfigTimeouts.has(key)) {
            timeouts.push(property);
          } else if (
            key === "projects" &&
            property.value.type === "ArrayExpression"
          ) {
            inspectConfigTimeouts(...property.value.elements);
          }
        }
      }
    }

    return {
      CallExpression(node) {
        const { callee } = node;
        const member = memberName(callee);

        if (
          callee.type === "MemberExpression" &&
          callee.object.type === "Identifier" &&
          callee.object.name === "vi" &&
          member === "setConfig"
        ) {
          inspect(node.arguments[0], configTimeouts);

          return;
        }

        if (
          callee.type === "MemberExpression" &&
          callee.object.type === "Identifier" &&
          callee.object.name === "jest" &&
          member === "retryTimes"
        ) {
          if (!zero(node.arguments[0])) {
            context.report({ node, messageId: "retry" });
          }

          return;
        }

        if (
          callee.type === "Identifier" &&
          testCallName(source, callee) === "defineConfig" &&
          playwrightImport(source, callee)
        ) {
          inspectRetries(...node.arguments);

          inspectConfigTimeouts(...node.arguments);

          return;
        }

        if (
          member === "configure" &&
          callee.type === "MemberExpression" &&
          memberName(callee.object) === "describe"
        ) {
          const root = rootIdentifier(callee);

          if (root !== null && testBinding(source, root)) {
            const [options] = node.arguments;

            inspectRetries(options);

            if (options?.type === "ObjectExpression") {
              for (const property of options.properties) {
                if (keyName(property) === "timeout") {
                  timeouts.push(property);
                }
              }
            }
          }

          return;
        }

        if (playwrightTimeoutTarget(source, node)) {
          timeouts.push(node);

          return;
        }

        if (!testCall(node)) {
          return;
        }

        const [, second, third] = node.arguments;
        const options = resolveValue(source, second);
        const last = resolveValue(source, third);

        inspect(options, testTimeouts);

        inspect(last, testTimeouts);

        if (
          third !== undefined &&
          options?.type !== "ObjectExpression" &&
          last?.type !== "ObjectExpression" &&
          !functionLike(last)
        ) {
          timeouts.push(third);
        }
      },
      "Program:exit"(program) {
        reportAllowed(context, program, timeouts, "timeout");
      },
      Property(node) {
        if (
          keyName(node) === "test" &&
          vitestConfig(source, context.filename, node)
        ) {
          inspect(node.value, configTimeouts);
        }
      },
    };
  },
});
