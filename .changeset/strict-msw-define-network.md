---
"@interfere/landmines": patch
---

Check msw 3 networks built with `defineNetwork` in `strict-msw`. `network.enable()` is now reported unless `defineNetwork` or a `configure` call on the same binding sets `onUnhandledFrame` to `"error"` or a handler.
