---
"@podosoft/podokit": patch
---

`cn()` knows the theme's own text sizes, `text-ui` (13 px) and `text-2xs` (11 px). It took `text-ui` for a colour, so `cn("text-muted-foreground", "text-ui")` dropped the muted colour, and a colour that came later dropped the size. Text that carries both classes through a component now has both. In the admin console that is the breadcrumb, whose links are muted again beside the current page, and the line with the address on the dashboard's cards. `apps/web/src/lib/utils.ts` is managed: `podo update` brings this to an existing app.
