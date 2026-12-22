---
"@interfere/landmines": minor
---

Add `no-early-focus-assertion`, which reports a `toHaveFocus()` assertion that
follows an Escape keypress in a browser test without awaiting the popup's
removal. Focus returns to the trigger only after the popup unmounts, so the
assertion races the close and passes or fails by timing.
