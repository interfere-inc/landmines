---
"@interfere/landmines": patch
---

Report `no-fixed-sleep` for awaited `async` helpers that await a sleep, including a `Promise.withResolvers()` promise resolved by `setTimeout`, and for sleep helpers imported from a relative path.
