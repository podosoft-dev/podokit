import { AppException } from "../common/app-exception";

/** Error code `requireHuman` throws with HTTP 403. */
export const HUMAN_CHECK_FAILED = "HUMAN_CHECK_FAILED";

export const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const DEFAULT_TURNSTILE_TIMEOUT_MS = 5000;
/** Cloudflare's limit on the length of a Turnstile token. */
export const MAX_TURNSTILE_TOKEN_LENGTH = 2048;

export interface TurnstileVerifyInput {
  /** The token the widget produced, as the form sent it. */
  token: string | null | undefined;
  /** The visitor's address, such as `clientAddressOf(request.headers)`. */
  remoteIp?: string | null;
  /** The `action` the widget was rendered with; a token for another action fails. */
  expectedAction?: string;
  /** A UUID that makes a retried verification of the same token safe. */
  idempotencyKey?: string;
}

export type TurnstileVerifyResult =
  | { success: true; skipped: boolean; hostname?: string; action?: string }
  | { success: false; errorCodes: string[] };

export interface TurnstileOptions {
  /** Defaults to TURNSTILE_SECRET_KEY. */
  secretKey?: string;
  /** Defaults to TURNSTILE_VERIFY_TIMEOUT_MS, then 5000. */
  timeoutMs?: number;
  /** Replaces the global fetch, for tests. */
  fetch?: typeof fetch;
  /** Defaults to Cloudflare's siteverify endpoint. */
  verifyUrl?: string;
}

// Error codes that point at the deployment rather than at the visitor, so an
// operator should see them in the log.
const OPERATOR_ERRORS = new Set([
  "missing-input-secret",
  "invalid-input-secret",
  "bad-request",
  "internal-error",
  "timeout",
  "siteverify-unavailable",
]);

let skipWarned = false;

/** Whether a Turnstile secret key is set, so human checks run instead of being skipped. */
export function turnstileConfigured(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(env.TURNSTILE_SECRET_KEY?.trim());
}

function timeoutFrom(options: TurnstileOptions): number {
  if (options.timeoutMs !== undefined) {
    if (!Number.isFinite(options.timeoutMs) || options.timeoutMs <= 0) {
      throw new Error("Turnstile timeoutMs must be a positive number");
    }
    return options.timeoutMs;
  }
  const raw = process.env.TURNSTILE_VERIFY_TIMEOUT_MS?.trim();
  if (!raw) return DEFAULT_TURNSTILE_TIMEOUT_MS;
  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) {
    throw new Error("TURNSTILE_VERIFY_TIMEOUT_MS must be a positive integer");
  }
  return parsed;
}

function failed(errorCodes: string[]): TurnstileVerifyResult {
  if (errorCodes.some((code) => OPERATOR_ERRORS.has(code))) {
    console.warn("[turnstile] Verify human check failed", JSON.stringify({ errorCodes }));
  }
  return { success: false, errorCodes };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Verify a Turnstile token with Cloudflare's siteverify API. Without a secret key
 * the check is skipped and succeeds, so development works without Cloudflare.
 * Never throws for a failed check or an unreachable Cloudflare: the result says why.
 */
export async function verifyTurnstile(
  input: TurnstileVerifyInput,
  options: TurnstileOptions = {},
): Promise<TurnstileVerifyResult> {
  const secret = (options.secretKey ?? process.env.TURNSTILE_SECRET_KEY ?? "").trim();
  if (!secret) {
    if (!skipWarned) {
      skipWarned = true;
      console.warn("[turnstile] Skip human checks: TURNSTILE_SECRET_KEY is not set");
    }
    return { success: true, skipped: true };
  }

  const token = input.token?.trim() ?? "";
  if (!token) return failed(["missing-input-response"]);
  if (token.length > MAX_TURNSTILE_TOKEN_LENGTH) return failed(["invalid-input-response"]);

  const body = new URLSearchParams({ secret, response: token });
  const remoteIp = input.remoteIp?.trim();
  if (remoteIp) body.set("remoteip", remoteIp);
  if (input.idempotencyKey) body.set("idempotency_key", input.idempotencyKey);

  const timeoutMs = timeoutFrom(options);
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  let data: unknown;
  try {
    const response = await (options.fetch ?? fetch)(options.verifyUrl ?? TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: body.toString(),
      signal: controller.signal,
    });
    if (!response.ok) return failed(["siteverify-unavailable"]);
    data = JSON.parse(await response.text());
  } catch {
    return failed([timedOut ? "timeout" : "siteverify-unavailable"]);
  } finally {
    clearTimeout(timer);
  }

  if (!isRecord(data) || typeof data.success !== "boolean") return failed(["siteverify-unavailable"]);
  if (!data.success) {
    const codes = data["error-codes"];
    return failed(Array.isArray(codes) ? codes.filter((code): code is string => typeof code === "string") : []);
  }
  const action = typeof data.action === "string" ? data.action : undefined;
  // Cloudflare's test secret keys answer without an action, so only a different
  // action fails the check.
  if (input.expectedAction !== undefined && action !== undefined && action !== input.expectedAction) {
    return failed(["action-mismatch"]);
  }
  return {
    success: true,
    skipped: false,
    ...(typeof data.hostname === "string" ? { hostname: data.hostname } : {}),
    ...(action !== undefined ? { action } : {}),
  };
}

/** Throws AppException(HUMAN_CHECK_FAILED, ..., 403) unless verifyTurnstile succeeds (skipped counts as success). */
export async function requireHuman(input: TurnstileVerifyInput, options?: TurnstileOptions): Promise<void> {
  const result = await verifyTurnstile(input, options);
  if (!result.success) {
    throw new AppException(HUMAN_CHECK_FAILED, "Human verification failed. Try the check again.", 403);
  }
}
