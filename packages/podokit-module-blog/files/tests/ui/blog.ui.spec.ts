import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { USER, adminState, anonState, type Account } from "../helpers/accounts";
import { ready } from "../helpers/hydration";

const base = process.env.E2E_BASE_URL ?? "http://localhost:5001";
const PNG_PIXEL = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  "base64",
);

const CATALOGS = join(__dirname, "../../apps/web/src/lib/i18n/catalogs");
const catalogs = readdirSync(CATALOGS, { recursive: true, encoding: "utf8" })
  .filter((file) => file.endsWith(".json"))
  .map((file) => JSON.parse(readFileSync(join(CATALOGS, file), "utf8")) as unknown);

/** The message `key` as a whole, in any language of the app and with the app's own wording. */
function word(key: string): RegExp {
  const texts = catalogs
    .map((messages) => key.split(".").reduce<unknown>((at, part) => (at as Record<string, unknown> | undefined)?.[part], messages))
    .filter((text) => typeof text === "string");
  expect(texts, key).not.toEqual([]);
  return new RegExp(`^\\s*(?:${texts.join("|")})\\s*$`);
}

test("blog list renders pagination-ready content @smoke", async ({ page }) => {
  await ready(page, "/blog");
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  await expect(page.locator("main")).toBeVisible();
});

test("a missing post answers 404 instead of a server error", async ({ page }) => {
  const response = await page.goto(`/blog/missing-${Date.now()}`);
  expect(response?.status()).toBe(404);
});

test.describe("signed-in blog author", () => {
  test.use({ storageState: anonState });

  let activeAccount: Account;

  test.beforeEach(async ({ page }) => {
    const marker = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    activeAccount = {
      name: `Blog Author ${marker}`,
      email: `blog-ui-${marker}@example.com`,
      password: USER.password,
    };
    const signUp = await page.request.post(`${base}/api/auth/sign-up/email`, {
      data: activeAccount,
      headers: { origin: base },
    });
    expect(signUp.ok(), `sign up ${activeAccount.email}`).toBeTruthy();
  });

  test("shows the signed-in account menu on blog pages", async ({ page }) => {
    await ready(page, "/blog");
    await page.getByTestId("account-menu").click();
    const label = page.getByRole("menu").locator('[data-slot="dropdown-menu-label"]');
    await expect(label.getByText(activeAccount.name, { exact: true })).toBeVisible();
    await expect(label.getByText(activeAccount.email, { exact: true })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: word("nav.account") })).toBeVisible();
  });

  // The image pickers are visually hidden file inputs opened by buttons; they
  // must not widen the page (shadcn's file Input `w-full` outweighs `sr-only`).
  for (const width of [1440, 320]) {
    test(`the editor does not scroll sideways at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 900 });
      await ready(page, "/blog/write");
      await expect(page.locator("#blog-image")).toBeAttached();
      const viewport = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth,
        innerWidth: window.innerWidth,
      }));
      expect(viewport.scrollWidth).toBeLessThanOrEqual(viewport.clientWidth);
      for (const id of ["#blog-image", "#blog-cover-file"]) {
        const input = await page.locator(id).evaluate((element) => {
          const rect = element.getBoundingClientRect();
          return { left: rect.left, right: rect.right, width: rect.width };
        });
        expect(input.width, id).toBeLessThanOrEqual(1);
        expect(input.left, id).toBeGreaterThanOrEqual(-1);
        expect(input.right, id).toBeLessThanOrEqual(viewport.innerWidth);
      }
    });
  }

  test("renders the same safe Markdown before and after publishing", async ({
    page,
  }) => {
    const marker = Date.now();
    const title = `Preview parity ${marker}`;
    const body = `# ${title}\n\n## Section\n\n> Quoted text\n\n1. First\n2. Second\n\n| State | Value |\n| --- | --- |\n| Ready | Yes |\n\n<script>alert(1)</script>`;
    await ready(page, "/blog/write");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    const visibility = page.getByRole("switch", {
      name: word("blog.showPost"),
    });
    await expect(visibility).not.toBeChecked();
    await page.getByLabel(word("blog.postTitle")).fill(title);
    const bodyInput = page.getByLabel(word("blog.body"));
    await bodyInput.fill(body);
    await expect(
      page.getByRole("button", { name: word("blog.addImage") }),
    ).toBeVisible();
    await page.locator("#blog-image").setInputFiles({
      name: "preview-pixel.png",
      mimeType: "image/png",
      buffer: PNG_PIXEL,
    });
    await expect(bodyInput).toHaveValue(
      /!\[preview-pixel\]\(\/api\/blog\/images\/.+\.png\)/,
    );
    await page.locator("#blog-cover-file").setInputFiles({
      name: "cover-pixel.png",
      mimeType: "image/png",
      buffer: PNG_PIXEL,
    });
    await expect(page.locator('img[src*="/api/blog/images/"]').first()).toBeVisible();
    await page.getByRole("tab", { name: word("blog.preview") }).click();
    const preview = page.locator("[data-blog-preview] [data-blog-prose]");
    await expect(
      preview.getByRole("heading", { name: "Section" }),
    ).toBeVisible();
    await expect(preview.locator("h1")).toHaveCount(0);
    await expect(preview.locator("blockquote")).toHaveCount(1);
    await expect(preview.locator("ol")).toHaveCount(1);
    await expect(preview.locator("table")).toHaveCount(1);
    await expect(preview.locator("img")).toHaveAttribute(
      "src",
      /\/api\/blog\/images\/.+\.png/,
    );
    await expect(preview.locator("script")).toHaveCount(0);
    const previewHtml = await preview.innerHTML();
    await visibility.click();
    await expect(visibility).toBeChecked();

    const save = page.getByRole("button", { name: word("blog.save") });
    let publishedSlug = "";
    await expect(async () => {
      const created = page.waitForResponse(
        (response) => new URL(response.url()).pathname === "/api/blog" && response.request().method() === "POST",
        { timeout: 3_000 },
      );
      await save.click();
      const response = await created;
      expect(response.ok()).toBeTruthy();
      const payload = (await response.json()) as { slug?: unknown };
      expect(typeof payload.slug).toBe("string");
      publishedSlug = String(payload.slug);
    }).toPass({ timeout: 10_000 });
    await expect(page).toHaveURL(new RegExp(`/blog/${publishedSlug}$`));
    const published = page.locator("article [data-blog-prose]");
    await expect(published).toBeVisible();
    expect(await published.innerHTML()).toBe(previewHtml);

    await page.getByRole("button", { name: word("blog.delete") }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: word("blog.delete") })
      .click();
    await expect(page).toHaveURL(/\/blog$/);
  });

  test("keeps drafts private and preserves their first publication date", async ({
    page,
  }) => {
    const marker = Date.now();
    const title = `Draft visibility ${marker}`;
    await ready(page, "/blog/write");
    await page.getByLabel(word("blog.postTitle")).fill(title);
    await page.getByLabel(word("blog.body")).fill("Draft lifecycle body");

    const created = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === "/api/blog" &&
        response.request().method() === "POST",
    );
    await page.getByRole("button", { name: word("blog.save") }).click();
    const createdResponse = await created;
    expect(createdResponse.ok()).toBeTruthy();
    const post = (await createdResponse.json()) as {
      id: string;
      slug: string;
      status: string;
      publishedAt: string | null;
    };
    expect(post.status).toBe("draft");
    expect(post.publishedAt).toBeNull();
    await expect(page).toHaveURL(new RegExp(`/blog/${post.slug}/edit$`));
    expect((await page.request.get(`/api/blog/${post.slug}`)).status()).toBe(404);

    await ready(page, "/blog/mine");
    const row = page.getByRole("row").filter({ hasText: title });
    await expect(row.getByText(word("blog.draft"))).toBeVisible();
    await row.getByRole("link", { name: word("blog.edit") }).click();

    const visibility = page.getByRole("switch", {
      name: word("blog.showPost"),
    });
    await visibility.click();
    const firstPublish = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === `/api/blog/${post.id}` &&
        response.request().method() === "PATCH",
    );
    await page.getByRole("button", { name: word("blog.save") }).click();
    const firstPublishedPost = (await (await firstPublish).json()) as {
      publishedAt: string;
    };
    await expect(page).toHaveURL(new RegExp(`/blog/${post.slug}$`));

    await page.getByRole("link", { name: word("blog.edit") }).first().click();
    await visibility.click();
    const hidden = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === `/api/blog/${post.id}` &&
        response.request().method() === "PATCH",
    );
    await page.getByRole("button", { name: word("blog.save") }).click();
    expect((await (await hidden).json()).publishedAt).toBe(
      firstPublishedPost.publishedAt,
    );
    await expect(page).toHaveURL(new RegExp(`/blog/${post.slug}/edit$`));
    expect((await page.request.get(`/api/blog/${post.slug}`)).status()).toBe(404);

    await visibility.click();
    const republished = page.waitForResponse(
      (response) =>
        new URL(response.url()).pathname === `/api/blog/${post.id}` &&
        response.request().method() === "PATCH",
    );
    await page.getByRole("button", { name: word("blog.save") }).click();
    expect((await (await republished).json()).publishedAt).toBe(
      firstPublishedPost.publishedAt,
    );
    expect(
      (
        await page.request.delete(`/api/blog/${post.id}`, {
          headers: { origin: base },
        })
      ).status(),
    ).toBe(204);
  });

  test("can create, edit, and delete a comment", async ({
    page,
    playwright,
  }) => {
    const marker = Date.now();
    const admin = await playwright.request.newContext({
      baseURL: base,
      storageState: adminState,
      extraHTTPHeaders: { origin: base },
    });
    const created = await admin.post("/api/admin/blog", {
      data: {
        title: `Comment UI ${marker}`,
        body: "Comment interaction test",
        status: "published",
        tags: ["e2e"],
      },
    });
    expect(created.ok()).toBeTruthy();
    const post = (await created.json()) as { id: string; slug: string };

    await ready(page, `/blog/${post.slug}`);
    const initial = `Comment ${marker}`;
    const edited = `Edited comment ${marker}`;
    await page.locator("textarea").first().fill(initial);
    await page
      .getByRole("button", { name: word("blog.save") })
      .first()
      .click();
    await expect(page.getByText(initial, { exact: true })).toBeVisible();

    await page.getByRole("button", { name: word("blog.edit") }).click();
    await page.locator("textarea").nth(1).fill(edited);
    await page
      .getByRole("button", { name: word("blog.save") })
      .last()
      .click();
    await expect(page.getByText(edited, { exact: true })).toBeVisible();

    await page.getByRole("button", { name: word("blog.delete") }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("button", { name: word("blog.delete") }).click();
    await expect(page.getByText(edited, { exact: true })).toHaveCount(0);

    expect((await admin.delete(`/api/admin/blog/${post.id}`)).status()).toBe(
      204,
    );
    await admin.dispose();
  });
});
