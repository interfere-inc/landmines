---
"@interfere/landmines": patch
---

`no-test-doubles` now reports object literals cast to a Workers runtime type such as `Env`, `ExecutionContext` or `DurableObjectState`, and test classes that implement one, so hand-built fake bindings no longer pass.
