---
"@interfere/landmines": patch
---

Stop `no-cold-import-in-test` from reporting dynamic imports in production callbacks such as vue-router's `router.beforeEach`. A hook name called as a method now counts only on `test`, `it`, `describe`, or `suite`, or inside a test support file. Remove any `allow` entries added for those reports.
