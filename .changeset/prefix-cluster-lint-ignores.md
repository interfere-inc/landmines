---
"@interfere/landmines": patch
---

`no-prefix-cluster` skips files that `.gitignore` or `.oxlintrc.json` `ignorePatterns` exclude, so an ignored file no longer hides a cluster or counts toward it. `test-dir-only-cross-functional` and `no-scripts-directory` skip them when they count a folder with an `allow` entry.
