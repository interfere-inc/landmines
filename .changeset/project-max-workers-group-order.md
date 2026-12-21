---
"@interfere/landmines": patch
---

`no-project-max-workers` allows `maxWorkers` in a project with its own `sequence.groupOrder`, which Vitest 5.1 applies, and no longer reports a root `vitest.config.*` that sets `test.name`.
