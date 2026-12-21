---
"@interfere/landmines": patch
---

Count only the files `.gitignore` and `.oxlintrc.json` `ignorePatterns` leave to oxlint in `max-files-per-directory`, and report a folder from its first linted file, so an ignored file neither raises the count nor hides the folder.
