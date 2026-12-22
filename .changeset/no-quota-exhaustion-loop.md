---
"@interfere/landmines": minor
---

Add `no-quota-exhaustion-loop`, which reports awaited rate-limiter calls in a test loop that use up a quota on the real clock before the test asserts a rejection.
