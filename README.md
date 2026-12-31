# landmines

Oxlint rules that keep AI-written code honest.

Coding agents are fast, and they optimise for green checks. Left alone, they
mock the thing under test, sleep until a race usually goes their way, retry
the flake, raise the timeout, and narrate the diff in comments. Every one of
those passes CI. None of them is true.

`landmines` makes the honest path the only one that lints. Each rule fails
with a message that tells the agent (or the human) what to do instead, so the
fix lands in the same loop that tripped it.

Built and used in production at [Interfere](https://interfere.com).

## Install

```sh
bun add -d oxlint @interfere/landmines
```

Extend the recommended configuration in `.oxlintrc.json`:

```json
{
  "extends": ["./node_modules/@interfere/landmines/configs/recommended.json"]
}
```

Rules are grouped into Oxlint's categories, and each category ships as a
configuration you can layer:

| Configuration | Enables                                                                              |
| ------------- | ------------------------------------------------------------------------------------ |
| `recommended` | `correctness` and `suspicious`                                                       |
| `correctness` | Code that is wrong: it does nothing, or it hides a failure. Errors.                  |
| `suspicious`  | Code that passes today and lies or flakes tomorrow. Errors.                          |
| `pedantic`    | Size and layout limits that pay off once a codebase is large. Warnings.              |
| `style`       | Formatting and idiom. Warnings.                                                      |
| `restriction` | Opinionated repository policy: comments, test placement, scripts and exports. Errors |
| `all`         | Every rule                                                                           |

```json
{
  "extends": [
    "./node_modules/@interfere/landmines/configs/recommended.json",
    "./node_modules/@interfere/landmines/configs/restriction.json"
  ]
}
```

Or register the plugin and pick rules yourself:

```json
{
  "jsPlugins": [{ "name": "landmines", "specifier": "@interfere/landmines" }],
  "rules": {
    "landmines/no-test-doubles": "error"
  }
}
```

Requires Oxlint 1.81 or later and Node 22.18 or later.

## Rules

### Correctness

| Rule                        | What it stops                                                                                                                                                                                                                                                                                                                                         |
| --------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `no-conditional-expect`     | Assertions behind `if`, `&&`, `?:`, `catch`, a promise rejection callback (`.catch(cb)`, `.then(_, cb)`) or an earlier `if (…) return`, including inside hand-written fakes, which pass silently when the branch is skipped.                                                                                                                          |
| `no-silent-catch`           | A discarded promise with an empty rejection handler (`void p.catch(() => {})`, or one that only returns `undefined` or `null`), which makes failures disappear.                                                                                                                                                                                       |
| `strict-msw`                | Starting MSW without `onUnhandledFrame: "error"` (msw 3) or `onUnhandledRequest: "error"` (msw 2), or with either option lenient, so unmocked requests reach the network. msw 2 ignores `onUnhandledFrame`, so set `onUnhandledRequest` there.                                                                                                        |
| `no-stale-render-assertion` | Reading a rendered hook value synchronously after polling other state. Poll the value itself.                                                                                                                                                                                                                                                         |
| `no-project-max-workers`    | `maxWorkers` in a named Vitest project that shares its `sequence.groupOrder` with a sibling project (or, in a project config file, sets none), where Vitest does not apply it. Give the project its own `groupOrder` or use `fileParallelism: false`. A root `vitest.config.*` is never a project.                                                    |
| `no-self-container-query`   | Tailwind container-query variants (`@md:`) on the element that declares the container, which never match. Child variants (`*:@md:`, `[&>*]:@md:`) and queries an enclosing JSX element's `@container` answers are allowed, and strings passed to helpers other than `cn`, `clsx`, `classnames`, `cx`, `twMerge` and `twJoin` are not read as classes. |

### Suspicious

| Rule                         | What it stops                                                                                                                                                                                                                                                                                                                                                      |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `no-test-doubles`            | Replacing dependency behaviour in tests: module mocks, `vi.fn(impl)`, stubbed globals, patched prototypes, hand-written bindings and fake responses. Use the real implementation and MSW for the network. Observation-only spies are allowed.                                                                                                                      |
| `no-fixed-sleep`             | Fixed real-time delays (`setTimeout`, `timers/promises`, `Bun.sleep`, `Bun.sleepSync`) in a test, hook or Storybook `play` function, directly or through a helper declared in the file or imported from a relative path, and Playwright's timed waits (`waitForTimeout`, `networkidle`) anywhere. Await the operation, a signal it emits or a web-first assertion. |
| `no-unsignaled-poll`         | `expect.poll`, `vi.waitFor`, `vi.waitUntil` and Testing Library's imported `waitFor` on request recorders and spy state, and loops in test files that await until a clock deadline (`while (Date.now() < deadline)`), which race a deadline instead of awaiting an event.                                                                                          |
| `no-shared-signal`           | An `AbortSignal.timeout` stored at module or `describe` scope of a test file, which starts counting at import so fixtures spend its budget, and one `AbortController` shared by a file's tests.                                                                                                                                                                    |
| `no-flake-masking`           | Test retries and raised timeouts, per test, in Vitest and Playwright config, and through `jest.retryTimes`. A test that passes on rerun is a flake to fix.                                                                                                                                                                                                         |
| `no-parameter-branch`        | Branching on a `test.each` or `test.for` case parameter to choose an expected value inside the test body. Put the expected value in the case table. Branching that only picks the `expect(…)` subject, and `test.for`'s fixture context, are allowed.                                                                                                              |
| `no-imported-mutation`       | Assigning to, defining or deleting properties of an imported module's object (`env.X = …`, `Object.assign(env, …)`, `Reflect.deleteProperty(env, …)`) in test, fixture and test-utils files. Pass values through options, bindings or a scoped override such as `withEnv`.                                                                                         |
| `no-elapsed-time-bound`      | Upper bounds on elapsed wall-clock time (`expect(Date.now() - start).toBeLessThan(…)`, or `end - start` between two clock reads in the test), which fail on a loaded runner. Fake timers exempt a test only while they fake `Date` or `performance`. Assert deadline ordering instead.                                                                             |
| `no-cold-start-in-test`      | Spawning a process, browser, Miniflare or Wrangler runtime, or running a toolchain build, inside a test body or a test-scoped `test.extend` fixture, so the test timeout measures a cold start. Start it in `beforeAll` or a `{ scope: "worker" }` fixture.                                                                                                        |
| `no-cold-import-in-test`     | A dynamic `import()` only a test reaches, directly or through a function imported from a relative module, so the test timeout measures a cold module load. Import it once at module scope or in `beforeAll`.                                                                                                                                                       |
| `no-styling-class-assertion` | Asserting Tailwind colour or visibility classes in `*.browser.test.tsx`. Assert the accessible state they encode.                                                                                                                                                                                                                                                  |
| `no-clipboard-read-text`     | `navigator.clipboard.readText()` in `*.browser.test.*` files, which share one clipboard across parallel files.                                                                                                                                                                                                                                                     |

`no-fixed-sleep` also reports sleeps in callbacks that run while the test
waits, such as `act(async () => …)` or `.then(async () => …)`. Callbacks passed
to other calls, like `page.route` handlers, are left alone. Pass `runNow` to
replace the default callee names (`act`, `waitFor`, `then`, `catch`, `finally`,
`step`), matched against a call's function or method name:

```json
{
  "landmines/no-fixed-sleep": [
    "error",
    {
      "runNow": ["act", "waitFor", "then", "catch", "finally", "step", "within"]
    }
  ]
}
```

`no-flake-masking` finds tests, `defineConfig` and Playwright's `test` through
import aliases (`it as check`, `defineConfig as config`) and namespace members,
and reads an options object or callback bound to a `const`. Test APIs count when
they are globals or imported from `vitest`, `@jest/globals`, `@playwright/test`
or `bun:test`, or when `test` is imported from a Playwright fixtures module; a
`describe` or `it` imported from another local module is left alone.

`no-unsignaled-poll` and `no-shared-signal` check loops and signals in
`*.test.*`, `*.spec.*`, `*.e2e.*`, `*.fixture.*` and `*.test-utils.*` files and
in `test`, `tests`, `__tests__` and `e2e` directories, so production retry
loops and process-wide shutdown controllers stay allowed. A clock read behind a
helper imported from another file is not followed.

Directory names are only read below the project root: the nearest folder above
the file holding `.git`, or else `package.json`. A checkout under a folder named
`test`, `tests`, `__tests__` or `e2e` is checked like any other. The same holds
for `no-silent-catch` and the file, line and export counts, which skip test and
generated directories.

`no-fixed-sleep` counts an awaited helper as a sleep when it returns one, or is
`async` and awaits one as a statement of its own body, including a
`Promise.withResolvers()` promise resolved by `setTimeout`. Helpers imported
from a relative path (`./helpers`) are read from that file; helpers from
packages are not followed. Tests and hooks are found through import aliases
(`test as check`), variables, destructuring, namespace members
(`vitest["test"]`) and `.each` tables, as well as by name.

`no-cold-start-in-test` follows helpers declared in the test file and helpers
imported from a relative path such as `./helper`. It parses that module and
reports a call to an exported function, or to a method of an exported object
literal, that starts a process directly, through a function in the same module
or through another relative import. Helpers imported from packages or path
aliases are not followed.

Helpers are told apart by declaration, not name; a helper passed as a test
body (`it("case", body)`) is followed, and a start inside a local function
counts only where that function is called. Tests and hooks are found by import
binding, so `it as check` is checked and a module's own `it` is not. A
container's `.start()` is reported when the container is built with `new` from
`testcontainers` or `@testcontainers/*`, directly or through builder calls.

`no-cold-start-in-test` recognises restarts of Wrangler's `createTestHarness`.
Pass `harnessModules` to also cover modules that re-export it:

```json
{
  "landmines/no-cold-start-in-test": [
    "error",
    { "harnessModules": ["@acme/test-utils/workers"] }
  ]
}
```

It also reports in-process toolchain builds, matched by import binding:
`build` from `vite`, `esbuild`, `rolldown` and `tsdown`, esbuild's `buildSync`,
and `webpack`. Pass `builders` to replace that list, naming the module and the
export (`default` for a default export):

```json
{
  "landmines/no-cold-start-in-test": [
    "error",
    {
      "builders": [
        { "from": "vite", "name": "build" },
        { "from": "@acme/bundler", "name": "bundle" }
      ]
    }
  ]
}
```

`no-cold-import-in-test` also follows a test's call to a function, or to a
method of an object literal such as a Worker's `export default { fetch }`,
exported by a module imported from a relative path. It reports the call when
that function, or a function it calls in the same module, runs an `import()`
of a module that the helper module does not import statically and the test
file does not load at module scope, in `describe` or in `beforeAll`. It does
not follow package or alias imports, deeper imports, calls through `this` or
other objects, or a Worker that runs in a separate runtime (Miniflare,
Wrangler) and is reached over `fetch`, so those cold imports go unreported.

`no-test-doubles` also reports, in test code, an object literal cast with `as`,
`satisfies` or `<T>` to a Workers runtime type (`Env`, `ExecutionContext`,
`DurableObjectState`, `DurableObjectStorage`, `KVNamespace`, `D1Database`,
`R2Bucket`, `Queue`, `WorkflowStep`, `WorkflowEvent`, `Fetcher`,
`DurableObjectNamespace`) and a class that `implements` one of them. Use `env`
from `cloudflare:workers` and the helpers in `cloudflare:test` instead.

`no-cold-import-in-test` finds tests, suites and hooks by import binding
(`it as check`, `vitest.test`), so a module that defines its own `it` is not a
test file. Helpers are told apart by declaration, not name, and a helper passed
by reference (`beforeAll(load)`, `it("case", body)`) runs as the callback. A
`beforeAll` warms its own suite and the tests after that suite, not earlier
ones. `vi.mock(import("./x"))` and type-only imports do not load a module, and
`./foo.ts` and `./foo.js` are different modules; a specifier without an
extension matches either.

`no-test-doubles` recognises bindings passed to Hono apps built with `new Hono()`
or `new OpenAPIHono()`. Pass `appFactories` to name your own app factories:

```json
{
  "landmines/no-test-doubles": [
    "error",
    { "appFactories": [{ "name": "createApp", "from": "@acme/http" }] }
  ]
}
```

### Pedantic

| Rule                      | What it stops                                                                                                                                                                                                                       |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `max-file-lines`          | Source files over 500 lines (`max` to change), excluding tests and generated files.                                                                                                                                                 |
| `max-exports-per-module`  | Modules exporting more than 6 names (`max` to change). A Cloudflare Worker's wrangler `main` skips the classes and entrypoints its JSON or JSONC config binds.                                                                      |
| `max-files-per-directory` | More than 20 source files directly in one directory (`max` to change). Files that `.gitignore` or `.oxlintrc.json` `ignorePatterns` exclude are not counted.                                                                        |
| `no-prefix-cluster`       | Sibling modules sharing a name prefix (`user-create.ts`, `user-delete.ts`, `user-list.ts`) instead of a folder.                                                                                                                     |
| `declared-test-inputs`    | A package test reading files outside its package without declaring them as Turbo `test` inputs, so cached runs and `--changed` skip it, including reads in a function the test imports from a relative module. For Turbo monorepos. |

The rules that count files, lines or names accept an `allow` map from a path
(relative to the working directory) to its current count. An entry fails when
the count grows past it and when it shrinks, so the list only goes down:

```json
{
  "landmines/max-file-lines": [
    "warn",
    { "max": 400, "allow": { "src/legacy/parser.ts": 812 } }
  ]
}
```

### Style

| Rule                         | What it stops                                                                                                                                                                                                                             |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `padding-between-statements` | Statements packed without blank lines, outside compact declaration, assertion, assignment and import groups. Autofixes.                                                                                                                   |
| `no-inline-hex-encoding`     | Per-byte `toString(16).padStart(2, "0")` hex loops. Use `Uint8Array.prototype.toHex()` or one shared helper.                                                                                                                              |
| `no-explicit-return-types`   | Annotated return types on implementations. Let them be inferred; pin a contract with `satisfies` where it matters. Recursive and mutually recursive functions and `suspend`/`lazy` thunks, which TypeScript needs annotated, are allowed. |

### Restriction

| Rule                             | What it stops                                                                                                                                                                                                                                                                               |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `no-comments`                    | Prose comments. Allowed: functional directives (`oxlint-disable`, `@ts-expect-error`, `/* @__PURE__ */`, licence headers…), single-line `// WARNING:` comments for dangerous recurring footguns (configurable with `allow`), and TSDoc on exported public API. Rationale belongs in the PR. |
| `colocated-tests`                | Tests detached from the implementation they import. Unit tests live beside their subject; only end-to-end, integration and Worker runtime suites go in its local `test/` directory.                                                                                                         |
| `test-file-names`                | `.spec.ts`, `.tests.ts`, `helpers.ts`, `mocks.ts` and friends. Use `.test.ts`, `.fixture.ts` and `.test-utils.ts`.                                                                                                                                                                          |
| `test-dir-only-cross-functional` | Unit tests in `test/` directories. Those hold end-to-end, integration, runtime and black-box suites only.                                                                                                                                                                                   |
| `package-exports`                | Unrestricted source exports such as `"./*": "./src/*.ts"`. Declare explicit entrypoints or named public namespaces in `package.json`.                                                                                                                                                       |
| `no-scripts-directory`           | Code in `scripts/` folders. Use the framework, vendor CLI or maintained GitHub Action that owns the job, or put the code in the package that owns it.                                                                                                                                       |
| `no-github-scripts`              | `.ts`, `.sh` and `.py` files under `.github`. Use native tool features and maintained Actions.                                                                                                                                                                                              |
| `package-scripts`                | `package.json` scripts with bespoke names (`build:xyz`) or that run a TypeScript file with `bun`/`node`. Keep to standard task names that call a tool. A warning in the shipped configurations.                                                                                             |
| `require-workerd-optimizer`      | Raw `cloudflareTest` projects missing the repository's shared dependency pre-bundle. Configure presets or project factories to opt in.                                                                                                                                                      |

For Cloudflare Vitest projects with large import graphs, configure the
module and export names of the shared includes or project factories.
Without either list, `require-workerd-optimizer` stays inactive.

```json
{
  "landmines/require-workerd-optimizer": [
    "error",
    {
      "presets": [{ "from": "./shared", "name": "includes" }],
      "factories": [{ "from": "./shared", "name": "workerProject" }],
      "exemptProjects": ["measured-small"]
    }
  ]
}
```

```ts
import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineProject } from "vitest/config";
import { includes as shared } from "./shared";

export default defineProject({
  plugins: [cloudflareTest({ remoteBindings: false })],
  test: {
    deps: { optimizer: { ssr: { enabled: true, include: [...shared] } } },
  },
});
```

The rule checks literal project objects with a direct plugin call in
`plugins`. It matches actual imports, including aliases and namespace
access. Supply the preset directly or spread it into the include array.
With SSR optimization enabled and no test-specific include, the rule
also checks `ssr.optimizeDeps.include`. A configured factory can take
the raw project as its first argument. Use an exact `test.name` exemption
only after measuring that project's graph. The rule does not inspect
dependencies or execute dynamic configuration.

Pass `publicApi` (regular expressions matched against the file path) to allow
TSDoc only in your published packages:

```json
{
  "landmines/no-comments": ["error", { "publicApi": ["/packages/sdk/"] }]
}
```

Pass `allow` to choose which single-line comment prefixes are kept. It defaults
to `["WARNING"]`; add `"SAFETY"` to keep the `// SAFETY:` comments that
[anti-slop](https://github.com/dmmulroy/anti-slop)'s
`require-safety-comment-for-type-assertion` requires:

```json
{
  "landmines/no-comments": ["error", { "allow": ["WARNING", "SAFETY"] }]
}
```

Pass `names` to `package-scripts` to accept more task names as standard, such
as the steps of a split build. Scripts under those names still fail when they
run a TypeScript file with `bun` or `node`:

```json
{
  "landmines/package-scripts": [
    "warn",
    { "names": ["build:js", "build:types"] }
  ]
}
```

`test-dir-only-cross-functional` treats Playwright, `cloudflare:test` `SELF`
and Worker `exports.default` suites as cross-functional. Pass `crossFunctional`
(regular expressions matched against the test's source) to add your own
harnesses:

```json
{
  "landmines/test-dir-only-cross-functional": [
    "error",
    { "crossFunctional": ["[\"']@acme/test-harness[\"']"] }
  ]
}
```

### Allowlists

`no-fixed-sleep`, `strict-msw`, `no-flake-masking`, `no-unsignaled-poll`,
`no-shared-signal`,
`no-conditional-expect`, `no-parameter-branch`, `no-imported-mutation`,
`no-cold-start-in-test`, `no-cold-import-in-test`,
`no-styling-class-assertion`, `no-test-doubles`, `no-inline-hex-encoding` and
`declared-test-inputs` accept a per-file allowlist with an exact count, so
you can adopt them in an existing codebase and ratchet down:

```json
{
  "landmines/no-flake-masking": [
    "error",
    { "allow": { "src/legacy/slow.test.ts": 2 } }
  ]
}
```

The rule reports when a file has fewer violations than its allowance, so the
list only shrinks.

Where `Uint8Array.prototype.toHex()` is not available yet, allow the one shared
hex helper and keep reporting copies elsewhere:

```json
{
  "landmines/no-inline-hex-encoding": [
    "error",
    { "allow": { "src/hex.ts": 1 } }
  ]
}
```

## Pairs well with

- [anti-slop](https://github.com/dmmulroy/anti-slop) for type-level slop:
  chained assertions, unsafe dictionaries, `unknown` plumbing.

## Contributing

```sh
bun install
bun run lint && bun run typecheck && bun run test
```

Add a changeset with `bun changeset` for any user-facing change. Every rule
needs a category in `packages/landmines/src/categories.ts`; the configurations
in `packages/landmines/configs` must match it, which the tests check.

## License

MIT
