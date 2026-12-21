---
"@interfere/landmines": patch
---

Accept an `allow` per-file exact-count map in `no-inline-hex-encoding`, so a project can keep its one shared hex helper while `Uint8Array.prototype.toHex()` is unavailable.
