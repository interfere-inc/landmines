---
"@interfere/landmines": patch
---

`no-conditional-expect` now reports an `expect` inside a promise rejection callback (`.catch(cb)` or the second argument of `.then`) and one that follows an `if (…) return` guard in the same block.
