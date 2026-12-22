---
"@interfere/landmines": minor
---

Add `no-browser-module-mock`, which reports `vi.mock()` and `vi.doMock()` in
browser-mode test files. Files in one browser page share its module graph, so a
module mock only applies if the mocked module has not been loaded there yet;
whether it has depends on which file ran first, and the same file passes or
fails on shard order. Observe the behaviour through a recording transport or an
injected dependency instead.
