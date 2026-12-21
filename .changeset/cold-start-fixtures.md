---
"@interfere/landmines": patch
---

Report `no-cold-start-in-test` cold starts inside test-scoped `test.extend` fixtures, which count against the test timeout; fixtures declared with `{ scope: "file" }` or `{ scope: "worker" }` stay allowed.
