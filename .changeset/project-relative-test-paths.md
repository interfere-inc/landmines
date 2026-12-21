---
"@interfere/landmines": patch
---

Match test and generated directory names only below the project root (the nearest `.git`, else `package.json`), so a checkout under a folder named `test`, `tests`, `__tests__` or `e2e` no longer flips `no-silent-catch`, `no-shared-signal`, `no-unsignaled-poll` and the size rules.
