/** Cloudflare's widget script, loaded for explicit rendering. */
export const TURNSTILE_SCRIPT_URL = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

export type TurnstileStatus = "disabled" | "loading" | "ready" | "verified" | "expired" | "error" | "unavailable";
export type TurnstileTheme = "auto" | "light" | "dark";

/** The widget options this module passes to `turnstile.render()`. */
export interface TurnstileRenderOptions {
  sitekey: string;
  action?: string;
  language?: string;
  theme?: TurnstileTheme;
  callback: (token: string) => void;
  "expired-callback": () => void;
  /** Returning true tells Turnstile the error was handled. */
  "error-callback": (code?: string) => boolean;
}

/** The part of `window.turnstile` this module uses. */
export interface TurnstileApi {
  render(container: HTMLElement | string, options: TurnstileRenderOptions): string | null | undefined;
  reset(widgetId?: string): void;
  remove(widgetId?: string): void;
  getResponse(widgetId?: string): string | undefined;
}

/** Where the loader looks for the script and the global it defines. */
export interface TurnstileHost {
  document: Pick<Document, "createElement" | "head" | "querySelector">;
  window: { turnstile?: TurnstileApi };
}

let pending: Promise<TurnstileApi> | null = null;

function browserHost(): TurnstileHost {
  return { document, window: window as TurnstileHost["window"] };
}

/**
 * Load Cloudflare's script once per page and resolve with `window.turnstile`.
 * Every widget on the page shares the same load. A failed load rejects, and the
 * next call tries again.
 */
export function loadTurnstile(host: TurnstileHost = browserHost()): Promise<TurnstileApi> {
  const ready = host.window.turnstile;
  if (ready) return Promise.resolve(ready);
  if (pending) return pending;

  pending = new Promise<TurnstileApi>((resolve, reject) => {
    const existing = host.document.querySelector<HTMLScriptElement>(`script[src="${TURNSTILE_SCRIPT_URL}"]`);
    const script = existing ?? host.document.createElement("script");
    const fail = (reason: string): void => {
      pending = null;
      script.remove();
      reject(new Error(reason));
    };
    script.addEventListener("load", () => {
      const api = host.window.turnstile;
      if (api) resolve(api);
      else fail("Turnstile script loaded without window.turnstile");
    });
    script.addEventListener("error", () => fail("Turnstile script failed to load"));
    if (!existing) {
      script.src = TURNSTILE_SCRIPT_URL;
      script.async = true;
      host.document.head.append(script);
    }
  });
  return pending;
}
