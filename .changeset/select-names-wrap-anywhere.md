---
"@podosoft/podokit": patch
---

A long name without spaces no longer runs out of the open list of a select. The name in the select item and in the team member picker wraps with `wrap-anywhere` instead of `break-words`, because `break-word` does not lower the minimum width of a list whose width comes from its content. A name that has spaces wraps at them as before. The components are managed: `podo update` brings this to an existing app.
