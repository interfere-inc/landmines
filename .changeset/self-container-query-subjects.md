---
"@interfere/landmines": patch
---

`no-self-container-query` allows container query variants on `space-x`, `space-y` and `divide` utilities, which style the children, and on pseudo-elements such as `@md:before:block`, `before:@md:block` or `[&::before]:@md:block`, which can query their originating element's container.
