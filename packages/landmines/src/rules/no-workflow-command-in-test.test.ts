import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";

import { lint, lintBatch, ruleConfiguration } from "./rule.test-utils";

const directory = mkdtempSync(join(tmpdir(), "no-workflow-command-in-test-"));

const configuration = ruleConfiguration(
  directory,
  "testing/no-workflow-command-in-test",
);

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const prints = [
  'import { expect, test } from "vitest";\n\ntest("a threshold report passes", () => {\n  console.log("::error title=Threshold::score is 0.62");\n  expect(true).toBe(true);\n});',
  "console.log('::error::failed');",
  "console.log('::warning::slow');",
  "console.log('::notice::done');",
  "console.log('::group::setup');",
  "console.log('::set-output name=score::0.62');",
  "console.info('::error::failed');",
  "console.warn('::error::failed');",
  "console.error('::error::failed');",
  "console.debug('::error::failed');",
  "console.trace('::error::failed');",
  "process.stdout.write('::warning::slow');",
  "process.stderr.write('::error::failed');",
  "console.log(`::error::failed`);",
  `const t = 'Threshold'; console.log(\`::error title=\${t}::x\`);`,
  "console['log']('::error::failed');",
  "test('x', () => { console.log('::error::failed'); });",
  "console.log?.('::error::failed');",
  "console?.log('::error::failed');",
  "process.stdout?.write('::error::failed');",
  "process?.stderr.write('::error::failed');",
];

const quiet = [
  'const lines: string[] = [];\nreport((line) => lines.push(line));\nexpect(lines).toStrictEqual(["::error title=Threshold::score is 0.62"]);',
  "const line = '::error::failed'; console.log(line);",
  "console.log(format('::error::failed'));",
  `const level = 'error'; console.log(\`::\${level}::failed\`);`,
  "console.log('score ::error::failed');",
  "console.log('::');",
  "console.log(':: error::failed');",
  "console.log('::debug::trace');",
  "writer.write('::error::failed');",
  "process.stdin.write('::error::failed');",
  "logger.log('::error::failed');",
  "console.log('error::failed');",
  "console.log('::errors::failed');",
  "console.log();",
  "process.stdout.write();",
  "console.log(...lines);",
  "declare const method: string; console[method]('::error::failed');",
  "console[0]('::error::failed');",
  "process.stdout.write(Buffer.from('ok'));",
  `console.log(\`\${value}\`);`,
  "console.log(String.raw`\\unicode`);",
  "console.log(/::error::/u, 1n, null);",
  `console.log(\`\${value}::error::failed\`);`,
  "console.log(message + '::error::failed');",
  "console.log('%s', '::error::failed');",
];

test.each(
  lintBatch(prints, false, "testing", configuration, "fixture.test.ts"),
)("reports a workflow command printed from a test: %s", (_, result) => {
  expect(result.status).toBe(1);

  expect(result.output).toContain("landmines(no-workflow-command-in-test)");
  expect(result.output).toContain(
    "Pass the writer in and assert on the lines it receives instead",
  );
});

test.each(lintBatch(quiet, false, "testing", configuration, "fixture.test.ts"))(
  "accepts runtime values, injected writers and lookalikes: %s",
  (_, result) => {
    expect(result.status).toBe(0);
  },
);

test.each(lintBatch(prints, false, "testing", configuration, "fixture.ts"))(
  "leaves non-test files alone: %s",
  (_, result) => {
    expect(result.status).toBe(0);
  },
);

const parsedByRunner = [
  "console.log('  ::error::failed');",
  "console.log('::ERROR::failed');",
  String.raw`console.log('passed\n::error::failed');`,
  String.raw`console.log('passed\r\n::error::failed');`,
  String.raw`console.log('progress\r::error::failed');`,
  "console.log(`\n::error::failed`);",
  `console.log(\`::notice::ok \${value}\n::error::failed\`);`,
  `console.log(\`\${value}\n  ::warning::slow\`);`,
  "console.log('::error::' + message);",
  "console.log('::error ' + 'title=x' + '::' + message);",
];

test.each(
  lintBatch(parsedByRunner, false, "testing", configuration, "fixture.test.ts"),
)("reports a line the runner still parses as a command: %s", (_, result) => {
  expect(result.status).toBe(1);
});

const shadowed = [
  "function report(console: { log(line: string): void }) { console.log('::error::failed'); }",
  "function report(process: { stdout: { write(line: string): void } }) { process.stdout.write('::error::failed'); }",
  "const console = { log(line: string) { return line; } }; console.log('::error::failed');",
  'import process from "./fake-process";\nprocess.stdout.write("::error::failed");',
  'import { console } from "./fake-console";\nconsole.log("::error::failed");',
];

test.each(
  lintBatch(shadowed, false, "testing", configuration, "fixture.test.ts"),
)("accepts a local writer named console or process: %s", (_, result) => {
  expect(result.status).toBe(0);
});

const resolvedEdges = [
  "console.log(1 + '::error::failed');",
  "declare const count: number; console.log(count + '::error::failed');",
  "console.log((1 + 2) + '::error::failed');",
  "function outer(console: { log(line: string): void }) { function inner() { console.log('::error::failed'); } return inner; }",
  "function report() { console.log('::error::failed'); var console = { log() {} }; }",
  "try {} catch (process) { process.stdout.write('::error::failed'); }",
  "const report = function console() { console.log('::error::failed'); };",
  String.raw`console.log('::error\ttitle=x::failed');`,
  "console.log('::group');",
];

test.each(
  lintBatch(resolvedEdges, false, "testing", configuration, "fixture.test.ts"),
)(
  "accepts a non-string left operand, a local binding and an unparsed command: %s",
  (_, result) => {
    expect(result.status).toBe(0);
  },
);

const reachesRunner = [
  "import process from 'node:process';\nprocess.stdout.write('::error::failed');",
  "import * as process from 'process';\nprocess.stderr.write('::error::failed');",
  "import console from 'node:console';\nconsole.log('::error::failed');",
  "function a(console: unknown) { return console; } function b() { console.log('::error::failed'); }",
  "function report() { const options = { console: 1 }; console.log('::error::failed'); return options; }",
  "class Report { console = 1; print() { console.log('::error::failed'); } }",
  "console: for (;;) { console.log('::error::failed'); break console; }",
];

test.each(
  lintBatch(reachesRunner, false, "testing", configuration, "fixture.test.ts"),
)(
  "reports the real writer, imported or next to an unrelated console name: %s",
  (_, result) => {
    expect(result.status).toBe(1);
  },
);

test("names the command the runner parses", () => {
  const result = lint(
    "console.log('  ::ERROR::failed');",
    false,
    "testing",
    configuration,
    "fixture.test.ts",
  );

  expect(result.output).toContain(
    "starting with ::ERROR as a workflow command",
  );
});
