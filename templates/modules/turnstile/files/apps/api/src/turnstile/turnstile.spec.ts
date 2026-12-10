import { afterEach, beforeEach, describe, expect, spyOn, test } from "bun:test";
import { AppException } from "../common/app-exception";
import {
  HUMAN_CHECK_FAILED,
  TURNSTILE_VERIFY_URL,
  requireHuman,
  turnstileConfigured,
  verifyTurnstile,
} from "./turnstile";

const SECRET = "1x0000000000000000000000000000000AA";
const TOKEN = "XXXX.DUMMY.TOKEN.XXXX";

interface Call {
  url: string;
  init: RequestInit | undefined;
}

/** A fetch that records each request and answers with `respond`. */
function fakeFetch(respond: (init: RequestInit | undefined) => Promise<Response> | Response): {
  fetch: typeof fetch;
  calls: Call[];
} {
  const calls: Call[] = [];
  const fn = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    calls.push({ url: String(input), init });
    return await respond(init);
  };
  return { fetch: fn as typeof fetch, calls };
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

function form(call: Call | undefined): URLSearchParams {
  return new URLSearchParams(String(call?.init?.body ?? ""));
}

const ENV_KEYS = ["TURNSTILE_SECRET_KEY", "TURNSTILE_VERIFY_TIMEOUT_MS"] as const;
const savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
let warn: ReturnType<typeof spyOn>;

function restoreEnv(): void {
  for (const key of ENV_KEYS) {
    const value = savedEnv[key];
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

beforeEach(() => {
  for (const key of ENV_KEYS) delete process.env[key];
  warn = spyOn(console, "warn").mockImplementation(() => undefined);
});

afterEach(() => {
  warn.mockRestore();
  restoreEnv();
});

function logged(): string {
  return warn.mock.calls.map((args: unknown[]) => args.map(String).join(" ")).join("\n");
}

// This test must run first: the skip warning is logged once per process.
describe("without a secret key", () => {
  test("skips the check, logs one warning, and calls nobody", async () => {
    const { fetch, calls } = fakeFetch(() => json({ success: false }));

    expect(await verifyTurnstile({ token: "" }, { fetch })).toEqual({ success: true, skipped: true });
    expect(await verifyTurnstile({ token: TOKEN }, { fetch, secretKey: " " })).toEqual({ success: true, skipped: true });
    await requireHuman({ token: undefined }, { fetch });

    expect(calls).toHaveLength(0);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(logged()).toContain("TURNSTILE_SECRET_KEY is not set");
  });

  test("reports whether checks are configured", () => {
    expect(turnstileConfigured({})).toBe(false);
    expect(turnstileConfigured({ TURNSTILE_SECRET_KEY: "  " })).toBe(false);
    expect(turnstileConfigured({ TURNSTILE_SECRET_KEY: SECRET })).toBe(true);
    process.env.TURNSTILE_SECRET_KEY = SECRET;
    expect(turnstileConfigured()).toBe(true);
  });
});

describe("token checks before any request", () => {
  test("fails a missing or empty token", async () => {
    const { fetch, calls } = fakeFetch(() => json({ success: true }));
    for (const token of [null, undefined, "", "   "]) {
      expect(await verifyTurnstile({ token }, { fetch, secretKey: SECRET })).toEqual({
        success: false,
        errorCodes: ["missing-input-response"],
      });
    }
    expect(calls).toHaveLength(0);
  });

  test("fails a token longer than 2048 characters", async () => {
    const { fetch, calls } = fakeFetch(() => json({ success: true }));
    expect(await verifyTurnstile({ token: "a".repeat(2049) }, { fetch, secretKey: SECRET })).toEqual({
      success: false,
      errorCodes: ["invalid-input-response"],
    });
    expect(calls).toHaveLength(0);
  });
});

describe("siteverify request", () => {
  test("posts the secret, token, address, and idempotency key as a form", async () => {
    const { fetch, calls } = fakeFetch(() =>
      json({ success: true, hostname: "example.com", action: "contact", challenge_ts: "2026-01-01T00:00:00Z" }),
    );

    const result = await verifyTurnstile(
      { token: TOKEN, remoteIp: "203.0.113.7", expectedAction: "contact", idempotencyKey: "4b0f0a52-6e4f-4c35-9a65-1d7f3a2b9c10" },
      { fetch, secretKey: SECRET },
    );

    expect(result).toEqual({ success: true, skipped: false, hostname: "example.com", action: "contact" });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe(TURNSTILE_VERIFY_URL);
    expect(calls[0]?.init?.method).toBe("POST");
    expect(new Headers(calls[0]?.init?.headers).get("content-type")).toBe("application/x-www-form-urlencoded");
    expect(Object.fromEntries(form(calls[0]))).toEqual({
      secret: SECRET,
      response: TOKEN,
      remoteip: "203.0.113.7",
      idempotency_key: "4b0f0a52-6e4f-4c35-9a65-1d7f3a2b9c10",
    });
  });

  test("leaves out the optional fields and reads the secret from the environment", async () => {
    process.env.TURNSTILE_SECRET_KEY = SECRET;
    const { fetch, calls } = fakeFetch(() => json({ success: true }));

    expect(await verifyTurnstile({ token: TOKEN, remoteIp: null }, { fetch, verifyUrl: "http://localhost:8095/siteverify" })).toEqual({
      success: true,
      skipped: false,
    });
    expect(calls[0]?.url).toBe("http://localhost:8095/siteverify");
    expect([...form(calls[0]).keys()]).toEqual(["secret", "response"]);
  });

  test("returns Cloudflare's error codes when it rejects the token", async () => {
    const { fetch } = fakeFetch(() => json({ success: false, "error-codes": ["timeout-or-duplicate", 7] }));
    expect(await verifyTurnstile({ token: TOKEN }, { fetch, secretKey: SECRET })).toEqual({
      success: false,
      errorCodes: ["timeout-or-duplicate"],
    });
    // A visitor's failure is not an operator problem.
    expect(warn).not.toHaveBeenCalled();
  });

  test("logs configuration errors without the token or secret", async () => {
    const { fetch } = fakeFetch(() => json({ success: false, "error-codes": ["invalid-input-secret"] }));
    expect(await verifyTurnstile({ token: TOKEN }, { fetch, secretKey: SECRET })).toEqual({
      success: false,
      errorCodes: ["invalid-input-secret"],
    });
    expect(logged()).toContain("invalid-input-secret");
    expect(logged()).not.toContain(TOKEN);
    expect(logged()).not.toContain(SECRET);
  });

  test("fails a token issued for another action", async () => {
    const { fetch } = fakeFetch(() => json({ success: true, hostname: "example.com", action: "login" }));
    expect(await verifyTurnstile({ token: TOKEN, expectedAction: "contact" }, { fetch, secretKey: SECRET })).toEqual({
      success: false,
      errorCodes: ["action-mismatch"],
    });
  });

  test("accepts an answer without an action, as Cloudflare's test keys give", async () => {
    const { fetch } = fakeFetch(() => json({ success: true, hostname: "example.com" }));
    expect(await verifyTurnstile({ token: TOKEN, expectedAction: "contact" }, { fetch, secretKey: SECRET })).toEqual({
      success: true,
      skipped: false,
      hostname: "example.com",
    });
  });
});

describe("siteverify failures", () => {
  test("fails a non-2xx answer as unavailable", async () => {
    const { fetch } = fakeFetch(() => json({ success: true }, 503));
    expect(await verifyTurnstile({ token: TOKEN }, { fetch, secretKey: SECRET })).toEqual({
      success: false,
      errorCodes: ["siteverify-unavailable"],
    });
    expect(logged()).toContain("siteverify-unavailable");
  });

  test("fails an answer that is not JSON, or not a siteverify result, as unavailable", async () => {
    for (const body of ["<html>bad gateway</html>", "[]", JSON.stringify({ hostname: "example.com" })]) {
      const { fetch } = fakeFetch(() => new Response(body, { status: 200 }));
      expect(await verifyTurnstile({ token: TOKEN }, { fetch, secretKey: SECRET })).toEqual({
        success: false,
        errorCodes: ["siteverify-unavailable"],
      });
    }
  });

  test("fails a network error as unavailable", async () => {
    const { fetch } = fakeFetch(() => Promise.reject(new TypeError("fetch failed")));
    expect(await verifyTurnstile({ token: TOKEN }, { fetch, secretKey: SECRET })).toEqual({
      success: false,
      errorCodes: ["siteverify-unavailable"],
    });
  });

  test("gives up after the timeout", async () => {
    // Answers only when the request is aborted, like a server that never responds.
    const hang = (init: RequestInit | undefined): Promise<Response> =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
      });
    const { fetch } = fakeFetch(hang);
    const started = Date.now();
    expect(await verifyTurnstile({ token: TOKEN }, { fetch, secretKey: SECRET, timeoutMs: 20 })).toEqual({
      success: false,
      errorCodes: ["timeout"],
    });
    expect(Date.now() - started).toBeLessThan(2000);

    process.env.TURNSTILE_VERIFY_TIMEOUT_MS = "25";
    expect(await verifyTurnstile({ token: TOKEN }, { fetch: fakeFetch(hang).fetch, secretKey: SECRET })).toEqual({
      success: false,
      errorCodes: ["timeout"],
    });
  });

  test("rejects an invalid timeout setting", async () => {
    const { fetch } = fakeFetch(() => json({ success: true }));
    process.env.TURNSTILE_VERIFY_TIMEOUT_MS = "soon";
    await expect(verifyTurnstile({ token: TOKEN }, { fetch, secretKey: SECRET })).rejects.toThrow(
      "TURNSTILE_VERIFY_TIMEOUT_MS must be a positive integer",
    );
    await expect(verifyTurnstile({ token: TOKEN }, { fetch, secretKey: SECRET, timeoutMs: 0 })).rejects.toThrow(
      "timeoutMs must be a positive number",
    );
  });
});

describe("requireHuman", () => {
  test("resolves when the check succeeds", async () => {
    const { fetch } = fakeFetch(() => json({ success: true }));
    expect(await requireHuman({ token: TOKEN }, { fetch, secretKey: SECRET })).toBeUndefined();
  });

  test("throws HUMAN_CHECK_FAILED with 403 when it fails", async () => {
    const { fetch } = fakeFetch(() => json({ success: false, "error-codes": ["invalid-input-response"] }));
    const error = await requireHuman({ token: TOKEN }, { fetch, secretKey: SECRET }).catch((cause: unknown) => cause);
    expect(error).toBeInstanceOf(AppException);
    expect(error).toMatchObject({ code: HUMAN_CHECK_FAILED, statusCode: 403 });
  });
});
