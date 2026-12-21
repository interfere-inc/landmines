---
"@interfere/landmines": patch
---

`no-elapsed-time-bound` now respects the subtraction's direction, reports `end - start` between two clock reads in a test, and no longer lets `useFakeTimers({ toFake })` without `Date` or `performance`, or fake timers undone by `useRealTimers()`, hide a real-clock bound.
