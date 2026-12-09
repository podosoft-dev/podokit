import { render } from "svelte/server";
import { describe, expect, it, vi } from "vitest";
import Turnstile from "./turnstile.svelte";

vi.mock("$app/env/public", () => ({ PUBLIC_TURNSTILE_SITE_KEY: "1x00000000000000000000AA" }));

describe("Turnstile", () => {
  it("renders the widget container with PUBLIC_TURNSTILE_SITE_KEY", () => {
    const { body } = render(Turnstile, { props: { class: "mx-auto" } });

    expect(body).toContain('data-testid="turnstile"');
    expect(body).toContain('data-status="loading"');
    expect(body).toContain("mx-auto");
  });

  it("renders nothing without a site key", () => {
    const { body } = render(Turnstile, { props: { siteKey: " " } });

    expect(body).not.toContain('data-testid="turnstile"');
  });
});
