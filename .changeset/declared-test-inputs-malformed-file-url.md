---
"@interfere/landmines": patch
---

Fix `declared-test-inputs` crashing with `URIError: URI malformed` on a `file:` URL with invalid percent-encoding, such as `new URL("file:///tmp/%E0%A4%A")`. The rule now treats that URL as an unresolvable path.
