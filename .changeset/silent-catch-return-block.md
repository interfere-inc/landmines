---
"@interfere/landmines": patch
---

`no-silent-catch` now reports a rejection handler whose block body only returns nothing, `undefined` or `null`, such as `void p.catch(() => { return undefined; })`, like the expression form `() => undefined`.
