import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";

import { lintBatch, ruleConfiguration } from "./rule.test-utils";

const directory = mkdtempSync(join(tmpdir(), "no-unisolated-exit-controls-"));

afterAll(() => rmSync(directory, { recursive: true, force: true }));

const configuration = ruleConfiguration(
  directory,
  "style/no-unisolated-exit-controls",
);

const unisolated = [
  'const view = <AnimatePresence mode="popLayout"><motion.div key={step} exit={{ opacity: 0 }}><button onClick={submit}>Continue</button></motion.div></AnimatePresence>;',
  'const view = <AnimatePresence><motion.section key={tab} exit={{ opacity: 0 }}><a href="/next">Next</a></motion.section></AnimatePresence>;',
  'const view = <AnimatePresence><m.div key={id} exit={{ opacity: 0 }}><input type="text" /></m.div></AnimatePresence>;',
  'const view = <AnimatePresence><motion.div key={id} exit={{ opacity: 0 }}><div tabIndex={0} onClick={handle}>Row</div></motion.div></AnimatePresence>;',
];

const safe = [
  'const view = <AnimatePresence mode="popLayout"><motion.div key={step} exit={{ opacity: 0 }}><span>Saved</span></motion.div></AnimatePresence>;',
  'const view = <AnimatePresence><motion.div key={step} exit={{ opacity: 0 }} inert aria-hidden="true"><button>Continue</button></motion.div></AnimatePresence>;',
  'const view = <AnimatePresence><motion.div key={step} exit={{ opacity: 0 }}><OpaqueCard /></motion.div></AnimatePresence>;',
  'const view = <AnimatePresence><motion.div key={step}><button>Continue</button></motion.div></AnimatePresence>;',
  'const view = <AnimatePresence><motion.div exit={{ opacity: 0 }}><button>Continue</button></motion.div></AnimatePresence>;',
  'const view = <AnimatePresence><PresenceView key={step} /></AnimatePresence>;',
];

test.each(lintBatch(unisolated, false, "suspicious", configuration, "fixture.tsx"))(
  "rejects unisolated interactive exit subtrees: %s",
  (_, result) => {
    expect(result.status).toBe(1);
    expect(result.output).toContain("no-unisolated-exit-controls");
    expect(result.output).toContain("useIsPresent()");
  },
);

test.each(lintBatch(safe, false, "suspicious", configuration, "fixture.tsx"))(
  "accepts text-only, opaque, unprotected-free, and non-exiting children: %s",
  (_, result) => {
    expect(result.status).toBe(0);
  },
);
