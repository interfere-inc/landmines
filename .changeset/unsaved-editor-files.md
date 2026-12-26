---
"@interfere/landmines": patch
---

`declared-test-inputs`, `test-dir-only-cross-functional`, `max-files-per-directory`, `no-prefix-cluster` and `no-scripts-directory` no longer crash on a file the editor has not saved yet, which also hid every other rule's reports for that file.
