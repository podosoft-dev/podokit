---
"@podosoft/podokit": patch
---

The browser specs for touch targets and for tables on a phone no longer fail in an app that changed its own pages or its own `ui/` components. They compared the size of a control for a mouse with the pixels of a new app, and expected the columns and the page size of the generated organizations page. They now check what PodoKit adds (44 px for a finger and not for a mouse, page buttons that stay in the frame), and skip with a reason on a page that does not have the control.
