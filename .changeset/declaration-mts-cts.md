---
"@interfere/landmines": patch
---

`max-file-lines`, `max-exports-per-module` and `max-files-per-directory` now skip `.d.mts` and `.d.cts` declaration files, as they already skip `.d.ts`.
