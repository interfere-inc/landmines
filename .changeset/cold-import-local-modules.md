---
"@interfere/landmines": patch
---

Report a test's call into a function or object method imported from a relative module when that function runs a dynamic `import()` the test file never warms, such as the lazy route behind a Worker's `fetch`, in `no-cold-import-in-test`.
