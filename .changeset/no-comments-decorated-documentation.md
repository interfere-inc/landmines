---
"@interfere/landmines": patch
---

Preserve public API TSDoc written above a class's decorators in `no-comments`, as in Stencil, Angular and Lit components (`/** … */ @Component(…) export class …`). Documentation between the decorators and the class keeps working, and comments that aren't TSDoc or that document internal classes are still reported.
