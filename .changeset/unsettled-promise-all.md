---
"@interfere/landmines": minor
---

The new `no-unsettled-promise-all` rule (suspicious) reports `await Promise.all([...])` over two or more I/O calls (`fetch`, `fetch…` helpers, client and database methods) unless a `try` around it awaits `Promise.allSettled` over the same promises in its `catch` or `finally`, or every call shares one `AbortSignal`. The first rejection returns while the sibling requests keep running, so in a test suite they land in the next test.
