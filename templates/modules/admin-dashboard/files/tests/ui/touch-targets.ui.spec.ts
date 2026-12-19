import { expect, test, type Locator, type Page } from "@playwright/test";
import { ready } from "../helpers/hydration";

// admin storageState (project default). What a finger presses is at least 44 px high and wide on a touch
// screen and keeps its size for a mouse. A phone is 390 px wide. `hasTouch` + `isMobile` make
// `(pointer: coarse)` match, which the `pointer-coarse:` classes follow.
const base = process.env.E2E_BASE_URL ?? "http://localhost:5001";
const headers = { origin: base };
const stamp = Date.now();
const PHONE = { width: 390, height: 844 };
const MIN = 44;
// What the same controls measure for a mouse.
const MOUSE = { language: 32, theme: 32, sort: 26, head: 36 };
const MOUSE_BACK = 32;
const MOUSE_ITEM = 28;

async function setTeams(page: Page, on: boolean): Promise<void> {
  const res = await page.request.put("/api/account/settings", { data: { teams: on }, headers });
  expect(res.ok(), await res.text()).toBeTruthy();
  await expect
    .poll(async () => (await (await page.request.get("/api/account/capabilities")).json()).teams, { timeout: 8000 })
    .toBe(on);
}

type Size = { width: number; height: number };

async function size(target: Locator): Promise<Size> {
  const box = await target.first().boundingBox();
  expect(box, "the control is on the screen").not.toBeNull();
  return { width: Math.round(box!.width), height: Math.round(box!.height) };
}

async function stayOnScreen(page: Page, targets: Locator[], width: number): Promise<void> {
  expect(await page.evaluate(() => document.documentElement.scrollWidth), "the page does not scroll sideways").toBeLessThanOrEqual(width);
  for (const target of targets) {
    const box = (await target.first().boundingBox())!;
    expect(box.x + box.width, "the control stays on the screen").toBeLessThanOrEqual(width);
    expect(box.x, "the control stays on the screen").toBeGreaterThanOrEqual(0);
  }
}

for (const pointer of ["coarse", "fine"] as const) {
  test.describe(`${pointer} pointer`, () => {
    test.use(pointer === "coarse" ? { viewport: PHONE, hasTouch: true, isMobile: true } : { viewport: PHONE });

    test(`the controls of the admin header and of a table head on a phone, ${pointer} pointer`, async ({ page }) => {
      await ready(page, "/admin/users");
      expect(await page.evaluate(() => matchMedia("(pointer: coarse)").matches)).toBe(pointer === "coarse");
      const language = page.getByRole("button", { name: "Language" });
      const theme = page.getByTestId("theme-toggle");
      const sort = page.locator("thead th button").first();
      const head = page.locator("thead tr").first();
      const sizes = { language: await size(language), theme: await size(theme), sort: await size(sort), head: await size(head) };
      await page.screenshot({ path: test.info().outputPath(`header-and-head-${pointer}.png`) });
      await stayOnScreen(page, [language, theme, sort], PHONE.width);
      if (pointer === "coarse") {
        for (const name of ["language", "theme", "sort"] as const) {
          expect(sizes[name].height, `${name} is tall enough`).toBeGreaterThanOrEqual(MIN);
          expect(sizes[name].width, `${name} is wide enough`).toBeGreaterThanOrEqual(MIN);
        }
      } else {
        // A mouse keeps the compact controls, and the head row keeps its height.
        expect({ language: sizes.language.height, theme: sizes.theme.height, sort: sizes.sort.height, head: sizes.head.height }).toEqual(MOUSE);
      }
    });

    test(`the items of the language and theme menus on a phone, ${pointer} pointer`, async ({ page }) => {
      await ready(page, "/admin/users");
      for (const [name, trigger] of [["language", page.getByRole("button", { name: "Language" })], ["theme", page.getByTestId("theme-toggle")]] as const) {
        await trigger.click();
        const items = page.getByRole("menuitem");
        await expect(items.first()).toBeVisible();
        // The menu grows into place: read the heights once it rests.
        await expect.poll(async () => (await size(items)).height).toBeGreaterThanOrEqual(pointer === "coarse" ? MIN : MOUSE_ITEM);
        const heights = await items.evaluateAll((elements) => elements.map((element) => Math.round(element.getBoundingClientRect().height)));
        await page.screenshot({ path: test.info().outputPath(`${name}-menu-${pointer}.png`) });
        if (pointer === "coarse") expect(Math.min(...heights), `${name} items are tall enough`).toBeGreaterThanOrEqual(MIN);
        else expect(new Set(heights), `${name} items keep their height for a mouse`).toEqual(new Set([MOUSE_ITEM]));
        await page.keyboard.press("Escape");
        await expect(items).toHaveCount(0);
      }
    });

    test(`the back button of a page header and the items of a select on a phone, ${pointer} pointer`, { tag: "@exclusive" }, async ({ page }) => {
      test.slow();
      const caps = await (await page.request.get("/api/account/capabilities")).json();
      test.skip(!caps?.organization, "organizations not enabled");
      const initial = caps.teams === true;
      const created: string[] = [];
      try {
        await setTeams(page, true);
        for (const name of ["a", "b"]) {
          const org = await page.request.post("/api/auth/organization/create", { data: { name: `Touch ${pointer} ${name} ${stamp}`, slug: `touch-${pointer}-${name}-${stamp}` }, headers });
          expect(org.ok(), await org.text()).toBeTruthy();
          created.push(((await org.json()) as { id: string }).id);
        }
        const team = await page.request.post("/api/auth/organization/create-team", { data: { name: "Design", organizationId: created[0] }, headers });
        expect(team.ok(), await team.text()).toBeTruthy();
        const teamId = ((await team.json()) as { id: string }).id;

        await ready(page, `/teams/${teamId}`);
        const back = page.locator('[data-slot="page-header"] a').first();
        const backSize = await size(back);
        await page.screenshot({ path: test.info().outputPath(`page-header-${pointer}.png`) });
        await stayOnScreen(page, [back], PHONE.width);
        await expect(page.getByRole("heading", { name: "Design", level: 1 })).toBeVisible();

        await ready(page, "/admin/organizations");
        await page.getByRole("button", { name: "New organization" }).click();
        await page.getByRole("dialog").locator("#o-parent").click();
        const item = page.getByRole("option").first();
        await expect(item).toBeVisible();
        const itemSize = await size(item);
        await page.screenshot({ path: test.info().outputPath(`select-items-${pointer}.png`) });
        if (pointer === "coarse") {
          expect(backSize.height, "the back button is tall enough").toBeGreaterThanOrEqual(MIN);
          expect(backSize.width, "the back button is wide enough").toBeGreaterThanOrEqual(MIN);
          expect(itemSize.height, "a select item is tall enough").toBeGreaterThanOrEqual(MIN);
        } else {
          expect(backSize.height).toBe(MOUSE_BACK);
          expect(itemSize.height).toBe(MOUSE_ITEM);
        }
      } finally {
        for (const organizationId of created) await page.request.post("/api/auth/organization/delete", { data: { organizationId }, headers });
        await setTeams(page, initial);
      }
    });
  });
}
