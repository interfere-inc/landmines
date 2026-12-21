---
"@interfere/landmines": patch
---

`no-cold-import-in-test` keys helpers by declaration, counts `beforeAll(load)` and named test bodies, scopes `beforeAll` warm-ups to the suites that run after them, ignores `vi.mock(import(...))`, keeps `./foo.ts` and `./foo.js` apart, finds Vitest APIs by import binding, and names the configured test timeout instead of 5 s.
