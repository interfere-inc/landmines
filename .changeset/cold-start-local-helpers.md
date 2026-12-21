---
"@interfere/landmines": patch
---

Follow helpers imported from a relative path in `no-cold-start-in-test`, so a test that calls an exported function (or object method) whose body starts a process in another module is reported.
