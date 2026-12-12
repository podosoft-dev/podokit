---
"@podosoft/podokit": patch
---

The admin-dashboard audit log spec checks the current page button by its accessible name. Since page buttons carry a visually hidden translated name, their text content reads "Page 2 2", so the old text assertion failed in apps with more than one page of audit entries.
