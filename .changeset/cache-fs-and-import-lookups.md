---
"@interfere/landmines": patch
---

Cache hot filesystem and parser lookups (`fileImports`, `manifest`, `packageDirectory`, `repositoryRoot`), check `inScope` before reading `package.json` in `declared-test-inputs`, and skip registering test-only and Vitest-config-only AST visitors in `no-test-doubles` on files that do not match them.
