import type { Page } from "@playwright/test";

/** The script the Turnstile component loads. */
export const TURNSTILE_SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
/**
 * Cloudflare's dummy token. Its test secret key 1x0000000000000000000000000000000AA
 * accepts only this token, and production secret keys reject it.
 */
export const TURNSTILE_DUMMY_TOKEN = "XXXX.DUMMY.TOKEN.XXXX";

export interface MockTurnstileOptions {
  /** The token every passed check produces. Defaults to TURNSTILE_DUMMY_TOKEN. */
  token?: string;
  /** Fail every check: widgets call their error callback, so the component shows `error`. */
  fail?: boolean;
  /** Fail the script load, so the component shows `unavailable`. */
  unavailable?: boolean;
}

/** A rendered stand-in widget, as `turnstileWidgets()` reports it. */
export interface MockTurnstileWidget {
  sitekey: string;
  action: string | null;
  response: string | null;
}

/**
 * Serve a stand-in for Cloudflare's Turnstile script, so e2e tests need neither
 * the internet nor real keys. Call it before the page loads the widget. The
 * stand-in defines `window.turnstile` (`render`, `reset`, `remove`,
 * `getResponse`, `isExpired`); each rendered widget passes its check right away
 * with `options.token`, or fails it with `options.fail`. Every other request to
 * challenges.cloudflare.com is refused.
 */
export async function mockTurnstile(page: Page, options: MockTurnstileOptions = {}): Promise<void> {
  const config = { token: options.token ?? TURNSTILE_DUMMY_TOKEN, fail: options.fail === true };
  await page.route("https://challenges.cloudflare.com/**", async (route) => {
    const { pathname } = new URL(route.request().url());
    if (options.unavailable || pathname !== "/turnstile/v0/api.js") {
      await route.abort("failed");
      return;
    }
    await route.fulfill({ status: 200, contentType: "text/javascript", body: stubSource(config) });
  });
}

/** Expire every rendered stand-in widget, as Turnstile does to an unused token after 300 seconds. */
export async function expireTurnstile(page: Page): Promise<void> {
  await page.evaluate(() => {
    const mock = (window as unknown as { __podokitTurnstileMock?: { expire(): void } }).__podokitTurnstileMock;
    if (!mock) throw new Error("mockTurnstile() has not served the Turnstile script to this page");
    mock.expire();
  });
}

/** The stand-in widgets rendered on the page, for checking the site key and action. */
export async function turnstileWidgets(page: Page): Promise<MockTurnstileWidget[]> {
  return await page.evaluate(() => {
    const mock = (window as unknown as { __podokitTurnstileMock?: { widgets(): MockTurnstileWidget[] } })
      .__podokitTurnstileMock;
    return mock ? mock.widgets() : [];
  });
}

function stubSource(config: { token: string; fail: boolean }): string {
  return `(() => {
  const config = ${JSON.stringify(config)};
  const widgets = new Map();
  let next = 0;
  const idOf = (id) => (id === undefined ? widgets.keys().next().value : id);
  const run = (id) => {
    const widget = widgets.get(id);
    if (!widget) return;
    widget.response = undefined;
    widget.expired = false;
    setTimeout(() => {
      if (!widgets.has(id)) return;
      if (config.fail) {
        widget.options["error-callback"]?.("mock-failure");
        return;
      }
      widget.response = config.token;
      widget.options.callback?.(config.token);
    }, 0);
  };
  window.turnstile = {
    render(container, options) {
      const parent = typeof container === "string" ? document.querySelector(container) : container;
      if (!parent) throw new Error("Turnstile mock: container not found");
      const id = "mock-widget-" + ++next;
      const element = document.createElement("div");
      element.setAttribute("data-testid", "turnstile-mock");
      parent.append(element);
      widgets.set(id, { element, options, response: undefined, expired: false });
      run(id);
      return id;
    },
    reset(id) {
      run(idOf(id));
    },
    remove(id) {
      const key = idOf(id);
      const widget = widgets.get(key);
      if (!widget) return;
      widget.element.remove();
      widgets.delete(key);
    },
    getResponse(id) {
      return widgets.get(idOf(id))?.response;
    },
    isExpired(id) {
      return widgets.get(idOf(id))?.expired === true;
    },
  };
  window.__podokitTurnstileMock = {
    expire() {
      for (const widget of widgets.values()) {
        widget.response = undefined;
        widget.expired = true;
        widget.options["expired-callback"]?.();
      }
    },
    widgets() {
      return [...widgets.values()].map((widget) => ({
        sitekey: widget.options.sitekey,
        action: widget.options.action ?? null,
        response: widget.response ?? null,
      }));
    },
  };
})();
`;
}
