---
"@podosoft/podokit": minor
"@podosoft/podokit-module-blog": minor
"@podosoft/podokit-module-analytics": minor
---

Show an icon before each table column name, the way Notion marks a property's type. `DataTableColumn` in the admin-dashboard's `#lib/components/data-table.svelte` gains an optional `icon` (a Lucide component), drawn 14 pixels and muted before the label in both sortable and plain headers. The icon is hidden from assistive technology, so the label stays the header's accessible name, and a column with a `head` snippet ignores it. Every table the templates and modules generate now sets one, with one icon per concept across screens: `Type` for names and titles, `AtSign` for email, `ShieldUser` for role, `CircleDot` for status, `Calendar` for dates, `Globe` for IP, `MonitorSmartphone` for device, `User` for user, actor, and author, `Zap` for actions and events, and so on (the full table is in `docs/development.md`, "Data tables"). Actions columns have none. The blog and analytics tables use the new `icon` option, so update `@podosoft/podokit` and run `podo update` before adding these module versions to an existing app. The analytics module's admin Settings tab now shows its chart icon like the other tabs.
