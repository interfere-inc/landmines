---
"@interfere/landmines": minor
---

Add `no-workflow-command-in-test`, which reports a test file printing a GitHub Actions workflow command (`::error`, `::warning`, `::notice`, `::group` or `::set-output`) through `console.*` or `process.stdout.write`/`process.stderr.write`, where CI annotates it and log scanners read a passing test as a failure.
