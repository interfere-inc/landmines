---
"@interfere/landmines": minor
---

Add `no-test-owned-infra`, which reports a test, fixture or setup file that starts its own container, Miniflare or Wrangler runtime or `pg` client, or gives a runtime a literal persist path. `harness` lists the paths that may start them, and `constructors` adds your own.
