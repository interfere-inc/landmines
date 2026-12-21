import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, expect, test } from "vitest";

import { lintBatch } from "./rule.test-utils";

const directory = mkdtempSync(join(tmpdir(), "oxlint-strict-msw-"));

function createConfig(
  name: string,
  options?: { allow: Record<string, number> },
) {
  const config = join(directory, `${name}.json`);

  writeFileSync(
    config,
    JSON.stringify({
      categories: { correctness: "off" },
      jsPlugins: [
        {
          name: "landmines",
          specifier: fileURLToPath(new URL("../plugin.ts", import.meta.url)),
        },
      ],
      rules: {
        "landmines/strict-msw": options ? ["error", options] : "error",
      },
    }),
  );

  return config;
}

const config = createConfig("strict");

const allowed = createConfig("allowed", {
  allow: { "src/native/bridge.fixture.ts": 1 },
});

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const server = 'import { setupServer } from "msw/node";\n';
const worker = 'import { setupWorker } from "msw/browser";\n';

const lenient = [
  `${server}const network = setupServer(); network.listen();`,
  `${server}const network = setupServer(); network.listen({ onUnhandledRequest: "bypass" });`,
  `${server}const network = setupServer(); network.listen({ onUnhandledRequest: "warn" });`,
  `${server}const network = setupServer(); network.listen({ "onUnhandledRequest": "warn" });`,
  `${server}const network = setupServer(); network.listen({ quiet: true });`,
  `${server}setupServer().listen({ onUnhandledRequest: "bypass" });`,
  `${server}const network = setupServer(); export function start() { network.listen(); }`,
  `${worker}const network = setupWorker(); await network.start({ onUnhandledRequest: "bypass" });`,
  `${worker}let network; network = setupWorker(); await network.start({ quiet: true });`,
  `${worker}let network: ReturnType<typeof setupWorker> | undefined;\nexport async function mount() { network = setupWorker(); await network.start({ onUnhandledRequest: "bypass" }); }\nexport function unmount() { network = undefined; }`,
  'import { setupServer as setup } from "msw/node";\nconst network = setup(); network.listen();',
  `${server}const network = setupServer(); network.listen({ onUnhandledFrame: "warn" });`,
  `${worker}const network = setupWorker(); await network.start({ onUnhandledFrame: "bypass" });`,
  `${server}const mode = "warn";\nconst network = setupServer(); network.listen({ onUnhandledRequest: mode });`,
  `${server}let handle = () => {};\nhandle = "bypass";\nconst network = setupServer(); network.listen({ onUnhandledFrame: handle });`,
  `${server}import { handle } from "./handle";\nconst network = setupServer(); network.listen({ onUnhandledFrame: handle });`,
  `${server}const network = setupServer(); network.listen({ onUnhandledFrame: missing });`,
  `${server}export function start(handle) { setupServer().listen({ onUnhandledFrame: handle }); }`,
  `${server}setupServer().listen({ onUnhandledRequest: "error", onUnhandledRequest: "bypass" });`,
  `${worker}setupWorker().start({ onUnhandledFrame: "error", "onUnhandledFrame": "warn" });`,
  `${server}setupServer().listen({ onUnhandledRequest: "error", ...options });`,
  `${server}const server = setupServer(); export function start(overrides) { server.listen({ onUnhandledRequest: "error", ...overrides }); }`,
  `${server}const overrides = { onUnhandledRequest: "bypass" };\nconst server = setupServer(); server.listen({ onUnhandledRequest: "error", ...overrides });`,
  `${server}setupServer().listen({ onUnhandledRequest: "error", ...{ onUnhandledRequest: "bypass" } });`,
  `${worker}setupWorker().start({ ...{ onUnhandledFrame: "error" }, ...{ onUnhandledFrame: "warn" } });`,
  `${server}setupServer().listen({ onUnhandledRequest: "error", [option]: "bypass" });`,
  `${server}setupServer().listen({ onUnhandledRequest: "error", ["onUnhandledRequest"]: "warn" });`,
  `${server}setupServer().listen({ get onUnhandledRequest() { return "bypass"; } });`,
  `${server}setupServer().listen({ onUnhandledRequest: "error", ...{ onUnhandledFrame: "warn" } });`,
  `${server}setupServer().listen({ onUnhandledFrame: "warn", ...options, onUnhandledRequest: "error" });`,
  `${server}const network = setupServer(); network.listen({ onUnhandledFrame: "error", onUnhandledRequest: "bypass" });`,
  `${server}const network = setupServer(); network.listen({ onUnhandledRequest: "bypass", onUnhandledFrame: "error" });`,
  `${worker}const network = setupWorker(); await network.start({ onUnhandledRequest: "error", onUnhandledFrame: "warn" });`,
];

const strict = [
  `${server}const network = setupServer(); network.listen({ onUnhandledRequest: "error" });`,
  `${server}setupServer().listen({ onUnhandledRequest: "error" });`,
  `${server}const network = setupServer(); network.listen({ "onUnhandledRequest": "error" });`,
  `${server}const network = setupServer(); network.listen({ "onUnhandledFrame": "error" });`,
  `${server}const network = setupServer(); network.listen({ onUnhandledRequest(request, print) { print.error(); } });`,
  `${server}const network = setupServer(); network.listen({ onUnhandledRequest: (request) => { unhandled.push(request.url); } });`,
  `${worker}const network = setupWorker(); await network.start({ quiet: true, onUnhandledRequest: "error" });`,
  `${server}const network = setupServer(); network.close(); network.resetHandlers();`,
  'import { createServer } from "node:http";\nconst server = createServer(); server.listen();',
  "const server = createTestHarness(); await server.listen();",
  "function setupServer() { return { listen() {} }; }\nsetupServer().listen();",
  `${worker}export const network = setupWorker();`,
  `${server}const network = setupServer(); network.listen({ onUnhandledFrame: "error" });`,
  `${worker}const network = setupWorker(); await network.start({ onUnhandledFrame: "error" });`,
  `${server}const network = setupServer(); network.listen({ onUnhandledFrame({ defaults }) { defaults.error(); } });`,
  `${server}function handle(request, print) { print.error(); }\nconst network = setupServer(); network.listen({ onUnhandledRequest: handle });`,
  `${server}const handle = ({ defaults }) => { defaults.error(); };\nconst network = setupServer(); network.listen({ onUnhandledFrame: handle });`,
  `${server}setupServer().listen({ onUnhandledRequest: "bypass", onUnhandledRequest: "error" });`,
  `${worker}setupWorker().start({ ...options, onUnhandledFrame: "error" });`,
  `${server}setupServer().listen({ onUnhandledRequest: "error", ...{ quiet: true } });`,
  `${server}setupServer().listen({ ...{ onUnhandledRequest: "error" } });`,
  `${worker}setupWorker().start({ onUnhandledFrame: "warn", ...{ ...{ onUnhandledFrame: "error" } } });`,
  `${server}setupServer().listen({ [option]: "bypass", onUnhandledRequest: "error" });`,
  `${server}setupServer().listen({ ["onUnhandledRequest"]: "error" });`,
  `${server}setupServer().listen({ onUnhandledRequest: "error", 1: "metadata", [2]: "other" });`,
  `${server}setupServer().listen({ onUnhandledRequest: "error", onUnhandledFrame: "warn", ...{ onUnhandledFrame: "error" } });`,
  `${server}setupServer().listen({ onUnhandledRequest: "bypass", onUnhandledFrame: "error", ...{ onUnhandledRequest: "error" } });`,
  `${server}const network = setupServer(); network.listen({ onUnhandledFrame: "error", onUnhandledRequest: "error" });`,
];

test.each(lintBatch(lenient, false, "testing", config))(
  "rejects lenient MSW starts: %s",
  (_code, result) => {
    expect(result.status).toBe(1);
    expect(result.output).toContain(String.raw`onUnhandledRequest: \"error\"`);
    expect(result.output).toContain(String.raw`onUnhandledFrame: \"error\"`);
  },
);

test.each(lintBatch(strict, false, "testing", config))(
  "accepts strict or unrelated starts: %s",
  (_code, result) => {
    expect(result.status).toBe(0);
  },
);

test.each(
  lintBatch(
    [`${worker}const network = setupWorker(); await network.start();`],
    false,
    "testing",
    allowed,
    "src/native/bridge.fixture.ts",
  ),
)("accepts allowlisted files: %s", (_code, result) => {
  expect(result.status).toBe(0);
});

test.each(
  lintBatch(
    [
      `${worker}const network = setupWorker(); await network.start({ onUnhandledRequest: "error" });`,
    ],
    false,
    "testing",
    allowed,
    "src/native/bridge.fixture.ts",
  ),
)("rejects allowlisted files that start MSW strictly: %s", (_code, result) => {
  expect(result.status).toBe(1);

  expect(result.output).toContain("lower its strict-msw allowlist entry");
});

const network = 'import { defineNetwork } from "msw/experimental";\n';

test.each(
  lintBatch(
    [
      `${network}const network = defineNetwork({ sources: [], handlers: [] });\nbeforeAll(() => network.enable());`,
      `${network}const network = defineNetwork({ handlers: [], onUnhandledFrame: "warn" }); network.enable();`,
      `${network}const network = defineNetwork({ handlers: [] }); network.configure({ onUnhandledFrame: "bypass" }); network.enable();`,
      `${network}const network = defineNetwork({ onUnhandledFrame: "error" }); network.configure({ onUnhandledFrame: "bypass" }); network.enable();`,
      `${network}const network = defineNetwork({ onUnhandledFrame: "error" }); network.configure(options); network.enable();`,
      `${network}const network = defineNetwork(options); network.enable();`,
      `${network}defineNetwork({ handlers: [] }).enable();`,
      `${network}let network; network = defineNetwork({ handlers: [] }); network.enable();`,
      'import { defineNetwork as define } from "msw/experimental";\nconst network = define(); network.enable();',
      'import * as msw from "msw/experimental";\nconst network = msw.defineNetwork(); network.enable();',
      `${network}const network = defineNetwork({ onUnhandledRequest: "error" }); network.enable();`,
      `${network}const network = defineNetwork({ onUnhandledFrame: "error" }); network["configure"]({ onUnhandledFrame: "warn" }); network.enable();`,
    ],
    false,
    "testing",
    config,
  ),
)("rejects lenient defineNetwork starts: %s", (_code, result) => {
  expect(result.status).toBe(1);
  expect(result.output).toContain(String.raw`onUnhandledFrame: \"error\"`);
});

test.each(
  lintBatch(
    [
      `${network}const network = defineNetwork({ handlers: [], onUnhandledFrame: "error" }); network.enable();`,
      `${network}const network = defineNetwork({ handlers: [] }); network.configure({ onUnhandledFrame: "error" }); network.enable();`,
      `${network}const network = defineNetwork({ onUnhandledFrame: ({ defaults }) => { defaults.error(); } }); network.enable();`,
      `${network}defineNetwork({ onUnhandledFrame: "error" }).enable();`,
      `${network}const network = defineNetwork({ onUnhandledFrame: "error" }); network.configure({ handlers: [] }); network.enable();`,
      `${network}export const network = defineNetwork();`,
      "const network = defineNetwork(); network.enable();",
      `${network}const network = defineNetwork({ onUnhandledFrame: "error", onUnhandledRequest: "warn" }); network.enable();`,
      `${network}const network = defineNetwork({ onUnhandledFrame: "error" }); network.configure({ onUnhandledRequest: "bypass" }); network.enable();`,
      `${network}const network = defineNetwork({ onUnhandledFrame: "error" }); network.configure(); network.enable();`,
    ],
    false,
    "testing",
    config,
  ),
)("accepts strict or unrelated defineNetwork starts: %s", (_code, result) => {
  expect(result.status).toBe(0);
});

const namespaceServer = 'import * as msw from "msw/node";\n';
const namespaceWorker = 'import * as msw from "msw/browser";\n';

test.each(
  lintBatch(
    [
      `${namespaceServer}msw.setupServer().listen();`,
      `${namespaceServer}const network = msw.setupServer(); network.listen({ onUnhandledRequest: "bypass" });`,
      `${namespaceServer}let network; network = msw.setupServer(); network.listen();`,
      `${namespaceServer}msw["setupServer"]().listen({ onUnhandledFrame: "warn" });`,
      `${namespaceServer}const network = msw.setupServer(); export function start() { network.listen(); }`,
      `${namespaceWorker}await msw.setupWorker().start();`,
      `${namespaceWorker}const network = msw.setupWorker(); await network.start({ onUnhandledRequest: "bypass" });`,
      `${namespaceWorker}await msw["setupWorker"]().start({ onUnhandledFrame: "warn" });`,
    ],
    false,
    "testing",
    config,
  ),
)("rejects lenient namespace-import MSW starts: %s", (_code, result) => {
  expect(result.status).toBe(1);
  expect(result.output).toContain("strict-msw");
});

test.each(
  lintBatch(
    [
      `${namespaceServer}msw.setupServer().listen({ onUnhandledRequest: "error" });`,
      `${namespaceServer}msw["setupServer"]().listen({ onUnhandledFrame: "error" });`,
      `${namespaceWorker}await msw.setupWorker().start({ onUnhandledRequest: "error" });`,
      `${namespaceWorker}await msw["setupWorker"]().start({ onUnhandledFrame: "error" });`,
      `${namespaceServer}export function start(msw) { msw.setupServer().listen(); }`,
      `${namespaceServer}{ const msw = helper; msw.setupServer().listen(); }`,
      'import * as msw from "./test-helper";\nmsw.setupServer().listen();',
      `${namespaceServer}msw[factory]().listen();`,
    ],
    false,
    "testing",
    config,
  ),
)("accepts strict or unrelated namespace starts: %s", (_code, result) => {
  expect(result.status).toBe(0);
});
