---
"@interfere/landmines": patch
---

`no-cold-start-in-test` keys helpers by declaration, follows execa `` $`…` `` in helpers and named test bodies, reports a local function's start once where it is called, matches containers only from `testcontainers`, drops the name-only `generateProject` match (add it to `builders`), finds Vitest APIs by import binding, skips `aroundEach` and `onTestFailed` hooks, and names the configured test timeout instead of 5 s.
