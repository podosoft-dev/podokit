# @podosoft/podokit-module-blog

## 1.2.3

### Patch Changes

- [#380](https://github.com/podosoft-dev/podokit/pull/380) [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9) Thanks [@korone00](https://github.com/korone00)! - The blog works with every object storage provider. It imported files that only the `object-storage-s3` module has, so in a project with `object-storage` set to `local` the API did not type-check or start after `podo add blog`. Its images now go through the project's selected provider, under the same keys, so images that are in S3 already stay where they are.
  
  An image that the storage cannot deliver at the moment is now answered as a server error instead of 404, which only a missing image gets.

- [#380](https://github.com/podosoft-dev/podokit/pull/380) [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9) Thanks [@korone00](https://github.com/korone00)! - The count under the list of posts reads "Posts: 1" instead of "1 posts" in English.

- [#380](https://github.com/podosoft-dev/podokit/pull/380) [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9) Thanks [@korone00](https://github.com/korone00)! - A module can say which providers it works with: `supportedProviders` in `module.manifest.json`, such as `{ "database": ["postgres"] }`. `podo add` refuses the module in a project with another one, also when a module you add requires it, and `podo provider set` refuses to switch to one that an installed module does not support. Both stop before anything is written, and say what to do.
  
  The blog and analytics modules declare PostgreSQL. Their migrations use PostgreSQL's types and functions, so on SQLite `podo add blog` succeeded and `migrate:all` failed afterwards.

- [#380](https://github.com/podosoft-dev/podokit/pull/380) [`353c463`](https://github.com/podosoft-dev/podokit/commit/353c4632eeedd7d7c12ca72737d77c3fb1b375f9) Thanks [@korone00](https://github.com/korone00)! - The managed browser specs no longer find a tab, a button, or a message by its Korean name. An app that keeps Korean out of its public code failed its own check on them. They use the value of the tab, or read the words from the app's message catalogs with the new `tests/helpers/words.ts`, so they also hold for an app that changed a translation or added a language. Korean is left only in the specs that are about it: languages, dates, and names without Latin letters.

## 1.2.2

### Patch Changes

- [#358](https://github.com/podosoft-dev/podokit/pull/358) [`eff404b`](https://github.com/podosoft-dev/podokit/commit/eff404b65d4ccbbae0b1e5769bb88471a4759391) Thanks [@korone00](https://github.com/korone00)! - The analytics dashboard and the blog admin page follow PodoKit's design rules: the shared page header, figures at `text-xl` and section titles at `text-base` (were `text-3xl`, `text-2xl` and `text-lg`), the blog's delete button as `variant="destructive"`, and the blog editor's error text as `text-status-danger`. An app on PodoKit 1.13.0 with either module no longer fails the design-rules check. Both modules now need the page header from PodoKit 1.13.0: on an older project, `podo add` asks for `podo update --apply` first.

## 1.2.1

### Patch Changes

- [#351](https://github.com/podosoft-dev/podokit/pull/351) [`a854250`](https://github.com/podosoft-dev/podokit/commit/a854250183284d5d0d5d955713d22e806d663dfd) Thanks [@korone00](https://github.com/korone00)! - Stop the account page from scrolling sideways. The profile image picker is a visually hidden file input opened by the *Upload image* button, but shadcn's file `Input` adds `w-full`, which outweighs `sr-only`, so the absolutely positioned input was as wide as the viewport and pushed the page width past the screen (592px of sideways scroll at 1440px). It is now a plain `<input type="file" class="sr-only">`: still focusable and labelled, and opened by the same button. The blog editor's image and cover pickers had the same markup and get the same fix. Run `podo update` to receive both.

## 1.2.0

### Minor Changes

- [#349](https://github.com/podosoft-dev/podokit/pull/349) [`b720ad4`](https://github.com/podosoft-dev/podokit/commit/b720ad40604e82302a717127bdc171268227fe3e) Thanks [@korone00](https://github.com/korone00)! - Show an icon before each table column name, the way Notion marks a property's type. `DataTableColumn` in the admin-dashboard's `#lib/components/data-table.svelte` gains an optional `icon` (a Lucide component), drawn 14 pixels and muted before the label in both sortable and plain headers. The icon is hidden from assistive technology, so the label stays the header's accessible name, and a column with a `head` snippet ignores it. Every table the templates and modules generate now sets one, with one icon per concept across screens: `Type` for names and titles, `AtSign` for email, `ShieldUser` for role, `CircleDot` for status, `Calendar` for dates, `Globe` for IP, `MonitorSmartphone` for device, `User` for user, actor, and author, `Zap` for actions and events, and so on (the full table is in `docs/development.md`, "Data tables"). Actions columns have none. The blog and analytics tables use the new `icon` option, so update `@podosoft/podokit` and run `podo update` before adding these module versions to an existing app. The analytics module's admin Settings tab now shows its chart icon like the other tabs.

## 1.1.2

### Patch Changes

- [#238](https://github.com/podosoft-dev/podokit/pull/238) [`a514856`](https://github.com/podosoft-dev/podokit/commit/a514856c2b2434bbd6904d33caff8206652a2bff) Thanks [@korone00](https://github.com/korone00)! - Keep the generated e2e specs from depending on data other tests change at the same time. `clearMailpit()` and `clearSms()` are removed, because emptying the shared Mailpit inbox or SMS sink lost the messages other tests were waiting for; every spec already mails and texts recipients of its own. The organization spec picks the seeded user as a manager instead of the first user listed, and the blog comment validation spec posts to a post of its own.

## 1.1.1

### Patch Changes

- [#225](https://github.com/podosoft-dev/podokit/pull/225) [`76ac9ea`](https://github.com/podosoft-dev/podokit/commit/76ac9ea4ec3f757e94aa874424695ccaff8f3b92) Thanks [@korone00](https://github.com/korone00)! - Stop the blog migration from skipping the author foreign keys when Better Auth's `user` table does not exist yet, which happened when `migration:run` ran on a new database and left it migrated without them. The migration now stops with a message that names `bun run --cwd apps/api migrate:all`, and the install instructions use that command.

## 1.1.0

### Minor Changes

- [#222](https://github.com/podosoft-dev/podokit/pull/222) [`b41f088`](https://github.com/podosoft-dev/podokit/commit/b41f0883ce9b02497097df2e849df73946c17791) Thanks [@korone00](https://github.com/korone00)! - Ship the shadcn-svelte `textarea` in the generated UI set at `apps/web/src/lib/components/ui/textarea`, vendored from the official registry for the template's `nova` style like the other primitives. `components.json` now maps the `utils`, `hooks`, and `lib` aliases to the `#lib` import map, so `bunx --bun shadcn-svelte@latest add <component>` works in a generated app; it stopped with an invalid `hooks` alias and wrote `#lib/utils.js.js` imports before. The blog and analytics modules no longer ship their own textarea copy, which `podo remove` could delete from under other pages; they declare the shared component as a required project file, so `podo add` asks an older project to run `podo update --apply` first.

## 1.0.3

### Patch Changes

- [#219](https://github.com/podosoft-dev/podokit/pull/219) [`77ad3b9`](https://github.com/podosoft-dev/podokit/commit/77ad3b9a895efa812588e56b62abdd3bb1fed79f) Thanks [@korone00](https://github.com/korone00)! - Keep the public blog up during API outages. `loadBlogPosts` and `loadBlogComments` return an empty page marked `unavailable` when the API cannot answer, a missing post answers 404 instead of 500, a post page answers a retryable 503 during an outage, and `/blog/mine` checks backend availability before redirecting to sign in, like `/blog/write` and the edit page. The seeded list and post pages show the new `blog.unavailable` and `blog.commentsUnavailable` messages.

## 1.0.2

### Patch Changes

- [#179](https://github.com/podosoft-dev/podokit/pull/179) [`12b51dd`](https://github.com/podosoft-dev/podokit/commit/12b51dd6978db53d89e1983309afc369f90618e9) Thanks [@korone00](https://github.com/korone00)! - Keep the faithful generated-app suite below its shared rate-limit ceiling, surface failed feature-toggle writes directly, and send same-origin headers for browser-context blog deletion checks.

## 1.0.1

### Patch Changes

- [#175](https://github.com/podosoft-dev/podokit/pull/175) [`610e542`](https://github.com/podosoft-dev/podokit/commit/610e542ba32226fc01dc4d2c132b78167da7e5c5) Thanks [@korone00](https://github.com/korone00)! - Bind blog tags as native JSON arrays with Bun SQL, isolate browser authors from
  rate-limit state across repeated test runs, and let SvelteKit page metadata own
  the document title without a conflicting static template title. Use one Elysia
  route parameter name for blog post identifiers and slugs so the router can
  compile every blog endpoint together.

## 1.0.0

### Major Changes

- [#171](https://github.com/podosoft-dev/podokit/pull/171) [`46352bc`](https://github.com/podosoft-dev/podokit/commit/46352bc6187dcc1aabff86789c214ccf7efad36a) Thanks [@korone00](https://github.com/korone00)! - Generate Bun 1.4.0 applications with an Elysia request path, native Bun SQL,
  Redis, and S3 integrations, Alpine production images, merged OpenAPI documents,
  and executable endpoint-contract verification.

  Replace the former runtime-selection and conversion surface with a Bun-only v1
  project model. Existing PodoKit 0.x applications must remain on the final 0.x
  CLI instead of being converted in place.

  Port the Blog and Analytics external modules to the Elysia service registry and
  Bun SQL while preserving their documented HTTP behavior and UI features.

### Patch Changes

- [#174](https://github.com/podosoft-dev/podokit/pull/174) [`d010fd9`](https://github.com/podosoft-dev/podokit/commit/d010fd9466617d4219a0573eefa90031066df3fb) Thanks [@korone00](https://github.com/korone00)! - Complete SvelteKit 3 package-import migration and synchronize self-contained web builds safely.

## 0.5.0

### Minor Changes

- [#123](https://github.com/podosoft-dev/podokit/pull/123) [`4525328`](https://github.com/podosoft-dev/podokit/commit/4525328016cb3af38f5520ea41e170f6fe59cef6) Thanks [@korone00](https://github.com/korone00)! - Separate the generated admin-only console into the `(admin)` route group, keep `(app)` available for protected product pages, and migrate existing admin routes safely during `podo update`.

- [#119](https://github.com/podosoft-dev/podokit/pull/119) [`cd7e13b`](https://github.com/podosoft-dev/podokit/commit/cd7e13b7a93b4fea7588ffed87c82ac5be8073ee) Thanks [@korone00](https://github.com/korone00)! - Show the shared signed-in account menu across blog pages and document the owned route-wrapper changes required when upgrading from 0.3.x to 0.4.x.

## 0.4.0

### Minor Changes

- [#115](https://github.com/podosoft-dev/podokit/pull/115) [`8a19cc6`](https://github.com/podosoft-dev/podokit/commit/8a19cc6a93caf293debf80be646ded4b2a6b6690) Thanks [@korone00](https://github.com/korone00)! - Start posts as private drafts, add author visibility controls and cover image uploads, and preserve the original publication time when posts are hidden and shown again.

## Unreleased

### Minor Changes

- Start posts as private drafts, add author draft management and cover image uploads,
  and preserve the original publication time when visibility changes.

## 0.3.1

### Patch Changes

- [#108](https://github.com/podosoft-dev/podokit/pull/108) [`752ae13`](https://github.com/podosoft-dev/podokit/commit/752ae13e6d379dbc0db03faae694d8119f92c1f9) Thanks [@korone00](https://github.com/korone00)! - Return 503 for protected pages when session or site policy checks cannot reach the backend, while preserving session cookies and public-page fallbacks.

## 0.3.0

### Minor Changes

- [#99](https://github.com/podosoft-dev/podokit/pull/99) [`b048480`](https://github.com/podosoft-dev/podokit/commit/b048480b8a35f1e26ad8c1c354822e1ea3477d22) Thanks [@korone00](https://github.com/korone00)! - Add split JSON locale catalogs, runtime fallback composition, locale management commands, and a generated locale workflow skill.

## 0.2.1

### Patch Changes

- [#85](https://github.com/podosoft-dev/podokit/pull/85) [`1b951ca`](https://github.com/podosoft-dev/podokit/commit/1b951ca439c7bd4b8ca5d467d79298dad91c3420) Thanks [@korone00](https://github.com/korone00)! - Stabilize the publishing UI test and require the exact created post URL before validating rendered Markdown.

## 0.2.0

### Minor Changes

- [#83](https://github.com/podosoft-dev/podokit/pull/83) [`c9d9bdf`](https://github.com/podosoft-dev/podokit/commit/c9d9bdf19c8b6ab77fcef8e619c0ccb79458ef8d) Thanks [@korone00](https://github.com/korone00)! - Publish the blog module with authenticated authoring, ownership-aware deletion, pagination, comments, Markdown previews, and image uploads.
