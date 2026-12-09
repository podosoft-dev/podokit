import { expect, test, type Page } from "@playwright/test";
import { paths } from "../helpers/paths";
import {
  expireTurnstile,
  mockTurnstile,
  turnstileWidgets,
  TURNSTILE_DUMMY_TOKEN,
  TURNSTILE_SCRIPT_URL,
} from "../helpers/turnstile";

// The managed Turnstile component appears only on the application's own forms,
// so these specs check the stand-in that those forms' tests use: it must load in
// place of Cloudflare's script and drive a widget through each state offline.

type Event = { type: "token"; value: string } | { type: "expired" } | { type: "error" };

interface Probe {
  turnstile: {
    render(container: HTMLElement, options: Record<string, unknown>): string;
    reset(id?: string): void;
    remove(id?: string): void;
    getResponse(id?: string): string | undefined;
    isExpired(id?: string): boolean;
  };
  turnstileEvents: Event[];
  turnstileWidgetId: string;
}

/** Load the stand-in script on a real page and render one widget that records its callbacks. */
async function renderWidget(page: Page, options: { action?: string } = {}): Promise<void> {
  await page.goto(paths.home);
  await page.addScriptTag({ url: TURNSTILE_SCRIPT_URL });
  await page.evaluate((action) => {
    const probe = window as unknown as Probe;
    const container = document.createElement("div");
    document.body.append(container);
    probe.turnstileEvents = [];
    probe.turnstileWidgetId = probe.turnstile.render(container, {
      sitekey: "1x00000000000000000000AA",
      ...(action ? { action } : {}),
      callback: (value: string) => probe.turnstileEvents.push({ type: "token", value }),
      "expired-callback": () => probe.turnstileEvents.push({ type: "expired" }),
      "error-callback": () => {
        probe.turnstileEvents.push({ type: "error" });
        return true;
      },
    });
  }, options.action);
}

async function events(page: Page): Promise<Event[]> {
  return await page.evaluate(() => (window as unknown as Probe).turnstileEvents);
}

test("Turnstile stand-in passes the check with the dummy token", async ({ page }) => {
  const outside: string[] = [];
  page.on("request", (request) => {
    if (request.url().startsWith("https://challenges.cloudflare.com/")) outside.push(request.url());
  });
  await mockTurnstile(page);
  await renderWidget(page, { action: "contact" });

  await expect.poll(() => events(page)).toEqual([{ type: "token", value: TURNSTILE_DUMMY_TOKEN }]);
  expect(await turnstileWidgets(page)).toEqual([
    { sitekey: "1x00000000000000000000AA", action: "contact", response: TURNSTILE_DUMMY_TOKEN },
  ]);
  await expect(page.getByTestId("turnstile-mock")).toHaveCount(1);

  // reset() runs the check again; remove() takes the widget away.
  await page.evaluate(() => {
    const probe = window as unknown as Probe;
    probe.turnstile.reset(probe.turnstileWidgetId);
  });
  await expect.poll(() => events(page)).toHaveLength(2);
  await page.evaluate(() => {
    const probe = window as unknown as Probe;
    probe.turnstile.remove(probe.turnstileWidgetId);
  });
  await expect(page.getByTestId("turnstile-mock")).toHaveCount(0);
  expect(await turnstileWidgets(page)).toEqual([]);
  // The only request to Cloudflare's host is the script the route answered.
  expect(outside).toEqual([TURNSTILE_SCRIPT_URL]);
});

test("Turnstile stand-in expires a token and produces a chosen one", async ({ page }) => {
  await mockTurnstile(page, { token: "custom-token" });
  await renderWidget(page);
  await expect.poll(() => events(page)).toEqual([{ type: "token", value: "custom-token" }]);

  await expireTurnstile(page);

  expect(await events(page)).toEqual([{ type: "token", value: "custom-token" }, { type: "expired" }]);
  expect(
    await page.evaluate(() => {
      const probe = window as unknown as Probe;
      return [probe.turnstile.getResponse(probe.turnstileWidgetId) ?? null, probe.turnstile.isExpired(probe.turnstileWidgetId)];
    }),
  ).toEqual([null, true]);
});

test("Turnstile stand-in fails the check when asked", async ({ page }) => {
  await mockTurnstile(page, { fail: true });
  await renderWidget(page);

  await expect.poll(() => events(page)).toEqual([{ type: "error" }]);
});

test("Turnstile stand-in can make the script unavailable", async ({ page }) => {
  await mockTurnstile(page, { unavailable: true });
  await page.goto(paths.home);

  await expect(page.addScriptTag({ url: TURNSTILE_SCRIPT_URL })).rejects.toThrow();
  expect(await page.evaluate(() => "turnstile" in window)).toBe(false);
});
