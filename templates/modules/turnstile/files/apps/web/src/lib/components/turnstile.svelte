<script lang="ts">
  // Cloudflare Turnstile human check for public forms. Bind `token` and send it
  // with the form; the API verifies it with requireHuman(). The component shows
  // no text of its own: render your localized messages from `status`.
  import { PUBLIC_TURNSTILE_SITE_KEY } from "$app/env/public";
  import { cn } from "#lib/utils.js";
  import { loadTurnstile, type TurnstileApi, type TurnstileStatus, type TurnstileTheme } from "#lib/turnstile.js";

  interface Props {
    /** Defaults to PUBLIC_TURNSTILE_SITE_KEY; without one the check is off and nothing renders. */
    siteKey?: string;
    token?: string;
    status?: TurnstileStatus;
    /** Sent to Cloudflare and checked by requireHuman({ expectedAction }). */
    action?: string;
    language?: string;
    theme?: TurnstileTheme;
    class?: string;
  }

  let {
    siteKey = PUBLIC_TURNSTILE_SITE_KEY,
    token = $bindable(""),
    // No fallback: a parent may bind an undefined `status` state.
    status = $bindable(),
    action,
    language = "auto",
    theme = "auto",
    class: className,
  }: Props = $props();

  const key = $derived(siteKey?.trim() ?? "");
  let container: HTMLDivElement | undefined = $state();
  let api: TurnstileApi | null = null;
  let widgetId: string | null = null;

  $effect.pre(() => {
    if (!key) {
      token = "";
      status = "disabled";
    }
  });

  $effect(() => {
    const target = container;
    const sitekey = key;
    if (!target || !sitekey) return;
    const options = {
      ...(action ? { action } : {}),
      ...(language ? { language } : {}),
      ...(theme ? { theme } : {}),
    };
    let active = true;
    token = "";
    status = "loading";
    loadTurnstile().then(
      (turnstile) => {
        if (!active) return;
        api = turnstile;
        status = "ready";
        widgetId =
          turnstile.render(target, {
            sitekey,
            ...options,
            callback: (value) => {
              token = value;
              status = "verified";
            },
            "expired-callback": () => {
              token = "";
              status = "expired";
            },
            "error-callback": () => {
              token = "";
              status = "error";
              return true;
            },
          }) ?? null;
      },
      () => {
        if (active) status = "unavailable";
      },
    );
    return () => {
      active = false;
      if (api && widgetId !== null) api.remove(widgetId);
      widgetId = null;
    };
  });

  /** Run the check again and clear the token, for example after a failed submit. */
  export function reset(): void {
    token = "";
    if (api && widgetId !== null) {
      api.reset(widgetId);
      status = "ready";
    }
  }
</script>

{#if key}
  <div bind:this={container} class={cn("min-h-[65px]", className)} data-testid="turnstile" data-status={status ?? "loading"}></div>
{/if}
