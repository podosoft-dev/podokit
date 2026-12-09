---
"@podosoft/podokit": patch
---

Translate the admin-dashboard table pager. The shared `TablePagination` footer now passes localized Previous/Next text and accessible labels to the shadcn-svelte pagination buttons instead of relying on their fixed English fallback, so every `DataTable` in a non-English UI shows the active locale.
