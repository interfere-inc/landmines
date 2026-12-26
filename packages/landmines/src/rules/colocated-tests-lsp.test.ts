import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, expect, test } from "vitest";

import { lintOpenDocument } from "./lsp.test-utils";

const root = fileURLToPath(new URL("../../../../", import.meta.url));
let directory: string;

beforeEach(() => {
  directory = realpathSync(mkdtempSync(join(tmpdir(), "colocated-tests-lsp-")));
  write(
    "package.json",
    JSON.stringify({ name: "lsp-fixture", type: "module" }),
  );
  write("src/recovery/admission.ts", "export const admit = true;");
  write("src/publication/publish.ts", "export const publish = true;");
  write(
    ".oxlintrc.json",
    JSON.stringify({
      categories: { correctness: "off" },
      jsPlugins: [
        {
          name: "landmines",
          specifier: join(root, "packages/landmines/src/plugin.ts"),
        },
      ],
      rules: { "landmines/colocated-tests": "error" },
    }),
  );
});

afterEach(() => rmSync(directory, { recursive: true, force: true }));

function write(filename: string, content: string) {
  const target = join(directory, filename);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, content);
  return target;
}

test.each([
  ["src/recovery/new.test.ts", "./admission"],
  ["src/recovery/tests/nested/new.test.ts", "../../admission"],
])("accepts an unsaved owned document at %s", async (filename, specifier) => {
  const diagnostics = await lintOpenDocument(
    directory,
    filename,
    `import { admit } from '${specifier}'; export { admit };`,
  );
  expect(diagnostics).toStrictEqual([]);
});

test.each([
  ["tests/nested/new.test.ts", "../../src/recovery/admission"],
  ["src/publication/new.test.ts", "../recovery/admission"],
])(
  "reports the owner for an unsaved detached document at %s",
  async (filename, specifier) => {
    const diagnostics = await lintOpenDocument(
      directory,
      filename,
      `import { admit } from '${specifier}'; export { admit };`,
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0]).toContain("This test has an implementation owner");
    expect(diagnostics[0]).toContain(join("src", "recovery"));
  },
);

test("resolves existing symlinked parents of an unsaved detached document", async () => {
  mkdirSync(join(directory, "deep/tests"), { recursive: true });
  symlinkSync(
    join(directory, "deep/tests"),
    join(directory, "linked-tests"),
    "junction",
  );
  const diagnostics = await lintOpenDocument(
    directory,
    "linked-tests/new.test.ts",
    "import { admit } from '../../src/recovery/admission'; export { admit };",
  );
  expect(diagnostics).toHaveLength(1);
  expect(diagnostics[0]).toContain("This test has an implementation owner");
  expect(diagnostics[0]).toContain(join("src", "recovery"));
});

test("retains canonical ownership for an existing document through a directory symlink", async () => {
  write(
    "src/recovery/admission.test.ts",
    "import { admit } from './admission'; export { admit };",
  );
  symlinkSync(
    join(directory, "src/recovery"),
    join(directory, "linked-source"),
    "junction",
  );
  const diagnostics = await lintOpenDocument(
    directory,
    "linked-source/admission.test.ts",
    "import { admit } from './admission'; export { admit };",
  );
  expect(diagnostics).toStrictEqual([]);
});
