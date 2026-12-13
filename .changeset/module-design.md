---
"@podosoft/podokit-module-analytics": patch
"@podosoft/podokit-module-blog": patch
---

The analytics dashboard and the blog admin page follow PodoKit's design rules: the shared page header, figures at `text-xl` and section titles at `text-base` (were `text-3xl`, `text-2xl` and `text-lg`), the blog's delete button as `variant="destructive"`, and the blog editor's error text as `text-status-danger`. An app on PodoKit 1.13.0 with either module no longer fails the design-rules check. Both modules now need the page header from PodoKit 1.13.0: on an older project, `podo add` asks for `podo update --apply` first.
