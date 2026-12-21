# @podosoft/podokit-module-blog

Authenticated publishing, Markdown image uploads, flat comments, pagination,
and admin management for a PodoKit application. Backend and reusable web logic remain PodoKit-managed;
route wrappers are app-owned so each site can supply its own visual design and
SEO policy.

## Install

```bash
bun add --dev @podosoft/podokit-module-blog
podo add blog
bun install
bun run --cwd apps/api migrate:all
```

The module needs PostgreSQL: its migration and queries do not run on SQLite, so
`podo add blog` refuses a project whose database provider is `sqlite`.

The module uses the shadcn-svelte `textarea` from the application's
`apps/web/src/lib/components/ui/` set. Projects generated before PodoKit shipped
that component get it from `podo update --apply`; `podo add blog` stops with a
"newer PodoKit project baseline" message until then.

When adopting an existing blog whose backend paths are currently app-owned, use
`podo add blog --adopt`. Review `podo diff` before applying later module updates.

## Update

```bash
bun update @podosoft/podokit-module-blog
podo update
podo update --apply
```

Route wrappers remain application-owned and are not overwritten by `podo
update`. When upgrading from 0.3.x to 0.4.x, update each owned `BlogEditor`
wrapper to pass `showPost`, `showPostHelp`, `uploadCover`, and `removeCover` in
its `BlogEditorLabels`. Remove the former `admin` prop from the admin wrapper.
The corresponding strings arrive in the managed blog catalog. The current seed
also adds `routes/blog/+layout.svelte`, which renders the shared `AccountMenu` in
the top-right corner. Existing customized blog layouts should place the same
managed component in their site header instead of duplicating its menu logic.

The managed loaders in `#lib/blog/blog-data.server.js` keep the public blog up
while the API is unavailable. `loadBlogPosts` and `loadBlogComments` return an
empty page with `unavailable: true` instead of failing, a post page answers 404
for a missing post and a retryable 503 during an outage, and other API errors
pass through. Owned wrappers created before 1.0.3 should show a message when
`posts.unavailable` or `comments.unavailable` is set (the `blog.unavailable` and
`blog.commentsUnavailable` strings arrive in the managed catalog), and
`routes/blog/mine/+page.server.ts` should call `requireBackendAvailable(event.locals)`
before its sign-in redirect, as the write and edit loaders do.

The admin wrapper lives under `routes/(admin)/admin/blog`. When upgrading
alongside the admin-dashboard route-group migration, update this package before
running `podo update`; the CLI then moves the owned wrapper with the rest of the
admin route tree without overwriting local changes.

Posts start as drafts for every authenticated author. The **Show post** switch
includes a post in public lists and detail pages; turning it off hides the post
without changing its first publication time or list position. Authors can find
both drafts and published posts under `/blog/mine`, edit or delete their own
posts and comments, and admins can manage all content. Deleting a user keeps
their content with its author snapshot, while deleting a post also deletes its
comments.

`BlogEditor` and `BlogProse` share the same safe GFM renderer, so blockquotes,
ordered lists, tables, and other supported Markdown have the same markup and
presentation before and after publishing. Application-owned article routes should
render the body with `BlogProse`, passing both `markdown` and the post `title`.

Signed-in authors can select **Add image** in `BlogEditor`. PNG, JPEG, GIF, WebP,
and AVIF files up to 5 MB are stored with the project's `object-storage` provider (`s3` or
`local`) and inserted at the current cursor as Markdown. Blog images use the stable public path `/api/blog/images/:id`;
they do not use expiring presigned URLs. SVG uploads are intentionally unsupported.
The same upload flow supports a cover image, with an immediate editor preview.
