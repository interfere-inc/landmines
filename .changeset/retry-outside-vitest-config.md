---
"@interfere/landmines": patch
---

`no-flake-masking` checks `retry`, `testTimeout` and `hookTimeout` under a `test` key only in Vitest or Vite config, so production objects with a `test` key are no longer reported.
