import { beforeEach, describe, expect, it, vi } from "vitest";
import type { TurnstileApi, TurnstileHost } from "./turnstile";

type Listener = () => void;

/** A script element that records its listeners so the test can fire load or error. */
class FakeScript {
  src = "";
  async = false;
  removed = false;
  private listeners = new Map<string, Listener[]>();

  addEventListener(type: string, listener: Listener): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  fire(type: "load" | "error"): void {
    for (const listener of this.listeners.get(type) ?? []) listener();
  }

  remove(): void {
    this.removed = true;
  }
}

function fakeHost(existing: FakeScript | null = null): {
  host: TurnstileHost;
  scripts: FakeScript[];
  win: { turnstile?: TurnstileApi };
} {
  const scripts: FakeScript[] = [];
  const win: { turnstile?: TurnstileApi } = {};
  const fakeDocument = {
    createElement: () => {
      const script = new FakeScript();
      scripts.push(script);
      return script;
    },
    head: { append: () => undefined },
    querySelector: () => existing,
  };
  return { host: { document: fakeDocument as unknown as TurnstileHost["document"], window: win }, scripts, win };
}

const api: TurnstileApi = {
  render: () => "widget-1",
  reset: () => undefined,
  remove: () => undefined,
  getResponse: () => undefined,
};

// Each test gets a fresh module, so the page-wide shared load starts empty.
async function freshLoader(): Promise<typeof import("./turnstile")> {
  vi.resetModules();
  return await import("./turnstile");
}

describe("loadTurnstile", () => {
  beforeEach(() => {
    vi.resetModules();
  });

  it("adds Cloudflare's explicit-render script once and shares the load", async () => {
    const { loadTurnstile, TURNSTILE_SCRIPT_URL } = await freshLoader();
    const { host, scripts, win } = fakeHost();

    const first = loadTurnstile(host);
    const second = loadTurnstile(host);
    expect(second).toBe(first);
    expect(scripts).toHaveLength(1);
    expect(scripts[0]?.src).toBe(TURNSTILE_SCRIPT_URL);
    expect(TURNSTILE_SCRIPT_URL).toBe("https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit");

    win.turnstile = api;
    scripts[0]?.fire("load");
    await expect(first).resolves.toBe(api);
    // Once loaded, later widgets use the global directly.
    await expect(loadTurnstile(host)).resolves.toBe(api);
    expect(scripts).toHaveLength(1);
  });

  it("rejects when the script fails, and tries again on the next call", async () => {
    const { loadTurnstile } = await freshLoader();
    const { host, scripts, win } = fakeHost();

    const failed = loadTurnstile(host);
    scripts[0]?.fire("error");
    await expect(failed).rejects.toThrow("failed to load");
    expect(scripts[0]?.removed).toBe(true);

    const retry = loadTurnstile(host);
    expect(scripts).toHaveLength(2);
    win.turnstile = api;
    scripts[1]?.fire("load");
    await expect(retry).resolves.toBe(api);
  });

  it("rejects when the script loads without defining window.turnstile", async () => {
    const { loadTurnstile } = await freshLoader();
    const { host, scripts } = fakeHost();

    const loading = loadTurnstile(host);
    scripts[0]?.fire("load");
    await expect(loading).rejects.toThrow("without window.turnstile");
  });

  it("waits for a script tag the page already has", async () => {
    const { loadTurnstile } = await freshLoader();
    const existing = new FakeScript();
    const { host, scripts, win } = fakeHost(existing);

    const loading = loadTurnstile(host);
    expect(scripts).toHaveLength(0);
    win.turnstile = api;
    existing.fire("load");
    await expect(loading).resolves.toBe(api);
  });
});
