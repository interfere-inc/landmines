---
"@interfere/landmines": patch
---

Report `no-unsignaled-poll` polls on recorder arrays read from an awaited call, such as `(await commands.readFixture()).requests` and its `.length`.
