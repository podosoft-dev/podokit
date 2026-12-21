---
"@podosoft/podokit": minor
---

`admin-dashboard` has a component for supplementary explanations: `#lib/components/info-hint.svelte`, a circled i beside a title or a label. Pointing at it, the keyboard, a click and a tap open the text; Escape closes it and leaves the dialog around it open. On touch the button can be pressed in an area of 44 px without making the line higher. A screen reader reads the text with the button, and with the field that names its `descriptionId`. `#lib/components/info-hint-menu-row.svelte` is the form for an item of a menu, and `focusPastHint` keeps the focus of an opening dialog off a hint beside its title. The shadcn-svelte `popover` component comes with it as an owned file.

`docs/DESIGN.md` says under "Explanations" which texts go behind a hint, which stay on the page, and how to place one.
