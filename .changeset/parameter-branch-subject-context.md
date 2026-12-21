---
"@interfere/landmines": patch
---

`no-parameter-branch` no longer reports a branch that only chooses the `expect(…)` subject, or one on `test.for`'s second callback parameter, which is fixture context rather than case data.
