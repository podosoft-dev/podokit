import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  APP_PROXY_TIMEOUTS_PATH,
  parseAppProxyTimeouts,
  readAppProxyTimeouts,
} from "./app-proxy-timeouts";

const TEMPLATE = resolve(process.cwd(), "..", "..", "templates", "fullstack", APP_PROXY_TIMEOUTS_PATH);
const created: string[] = [];

afterEach(() => {
  for (const directory of created.splice(0)) rmSync(directory, { recursive: true, force: true });
});

function declare(entries: string): string {
  return (
    "// A comment that mentions APP_PROXY_TIMEOUTS = [nonsense]\n" +
    "export const APP_PROXY_TIMEOUTS: ReadonlyArray<{ pathPrefix: string; timeoutMs: number | null }> = [\n" +
    `${entries}\n];\n`
  );
}

describe("APP_PROXY_TIMEOUTS parsing", () => {
  it("reads the generated module as an empty list", () => {
    expect(parseAppProxyTimeouts(readFileSync(TEMPLATE, "utf8"))).toEqual([]);
  });

  it("reads literal entries, comments, separators, products, and trailing commas", () => {
    const source = declare(
      [
        "  /* a block comment, with { braces } */",
        '  { pathPrefix: "/api/hosts/:hostId/file-transfers", timeoutMs: null }, // no deadline',
        "  { timeoutMs: 120_000, pathPrefix: '/api/exports/' },",
        '  { "pathPrefix": `/api/reports/`, "timeoutMs": 5 * 60 * 1000, },',
      ].join("\n"),
    ).replace("];", "] as const;");
    expect(parseAppProxyTimeouts(source)).toEqual([
      { pathPrefix: "/api/hosts/:hostId/file-transfers", timeoutMs: null },
      { pathPrefix: "/api/exports/", timeoutMs: 120_000 },
      { pathPrefix: "/api/reports/", timeoutMs: 300_000 },
    ]);
  });

  it.each<[string, string]>([
    ["  ...SHARED_TIMEOUTS,", '`{` or `]` expected, found "..." on line 3'],
    ['  { pathPrefix: "/api/a/", timeoutMs: LONG },', 'null or a number expected, found "LONG" on line 3'],
    ['  { pathPrefix: "/api/a/", timeoutMs: minutes(5) },', 'null or a number expected, found "minutes"'],
    ['  { pathPrefix: `/api/${base}/`, timeoutMs: 1000 },', "a template literal with an expression on line 3"],
    ['  { pathPrefix: "/api/a/", timeoutMs: -1 },', 'null or a number expected, found "-"'],
    ['  { pathPrefix: "/api/a/", timeoutMs: 1.5 },', "not a positive whole number of milliseconds"],
    ['  { pathPrefix: "/api/a/" },', "an entry without pathPrefix or timeoutMs"],
    ['  { pathPrefix: "/api/a/", timeoutMs: 1000, methods: ["GET"] },', 'pathPrefix or timeoutMs expected, found "methods"'],
    ['  { pathPrefix: "/api/a/", timeoutMs: 1_000_ },', "an invalid number 1_000_"],
  ])("refuses what it cannot read without running it: %s", (entries, message) => {
    expect(() => parseAppProxyTimeouts(declare(entries))).toThrow(message);
  });

  it("refuses a module that builds the list some other way", () => {
    expect(() => parseAppProxyTimeouts("export const APP_PROXY_TIMEOUTS = load();\n")).toThrow(
      'an array literal expected, found "load" on line 1',
    );
    expect(() => parseAppProxyTimeouts("export { APP_PROXY_TIMEOUTS } from './shared';\n")).toThrow(
      "no `const APP_PROXY_TIMEOUTS` declaration",
    );
  });

  function projectFolder(): string {
    const root = mkdtempSync(join(tmpdir(), "podokit-proxy-timeouts-"));
    created.push(root);
    return root;
  }

  it("treats a project without the web module as having no deadlines", () => {
    const root = projectFolder();
    expect(readAppProxyTimeouts(root)).toEqual({ entries: [] });
    // The API's own source is not the web module.
    mkdirSync(join(root, "apps/api/src"), { recursive: true });
    expect(readAppProxyTimeouts(root)).toEqual({ entries: [] });
  });

  it("reads a file with no entries as no deadlines", () => {
    const root = projectFolder();
    mkdirSync(dirname(join(root, APP_PROXY_TIMEOUTS_PATH)), { recursive: true });
    writeFileSync(join(root, APP_PROXY_TIMEOUTS_PATH), readFileSync(TEMPLATE));
    expect(readAppProxyTimeouts(root)).toEqual({ entries: [] });
  });

  it("refuses a project with the web server source and no file that holds the deadlines", () => {
    const root = projectFolder();
    mkdirSync(join(root, "apps/web/src/lib/server"), { recursive: true });
    writeFileSync(join(root, "apps/web/src/lib/server/api.ts"), "export {};\n");
    const result = readAppProxyTimeouts(root);
    expect("error" in result && result.error).toContain(`${APP_PROXY_TIMEOUTS_PATH} is missing`);
    expect("error" in result && result.error).toContain("set CONNECTION_IDLE_TIMEOUT and API_IDLE_TIMEOUT");
  });

  describe("with the /api proxy and no file that holds the deadlines", () => {
    const PROXY = "apps/web/src/lib/server/backend-proxy.ts";
    const IMPORT = 'import { APP_PROXY_TIMEOUTS } from "./proxy-timeouts";\n';
    const current = readFileSync(resolve(dirname(TEMPLATE), "backend-proxy.ts"), "utf8");

    function projectWithProxy(source: string): string {
      const root = projectFolder();
      mkdirSync(dirname(join(root, PROXY)), { recursive: true });
      writeFileSync(join(root, PROXY), source);
      return root;
    }

    it("reads a web server that does not load the file, as before PodoKit 1.5.0, as having no deadlines", () => {
      expect(current).toContain(IMPORT);
      expect(readAppProxyTimeouts(projectWithProxy(current.replace(IMPORT, "")))).toEqual({ entries: [] });
    });

    it("refuses a web server that loads the file", () => {
      const result = readAppProxyTimeouts(projectWithProxy(current));
      expect("error" in result && result.error).toContain(`${APP_PROXY_TIMEOUTS_PATH} is missing`);
      expect("error" in result && result.error).toContain("podo update");
    });
  });

  it("refuses a project that records the web server's files without its source", () => {
    const root = projectFolder();
    mkdirSync(join(root, ".podokit"), { recursive: true });
    const entry = { tier: "managed", hash: "sha256:x" };
    writeFileSync(
      join(root, ".podokit/files.lock"),
      JSON.stringify({ schemaVersion: 1, files: { "apps/web/src/lib/server/backend-proxy.ts": entry } }),
    );
    const result = readAppProxyTimeouts(root);
    expect("error" in result && result.error).toContain(`${APP_PROXY_TIMEOUTS_PATH} is missing`);
  });

  it("explains an unreadable file", () => {
    const root = projectFolder();
    const path = join(root, APP_PROXY_TIMEOUTS_PATH);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, declare("  ...SHARED,"));
    const result = readAppProxyTimeouts(root);
    expect("error" in result && result.error).toContain(
      `Cannot read APP_PROXY_TIMEOUTS from ${APP_PROXY_TIMEOUTS_PATH} without running it: ` +
        '`{` or `]` expected, found "..." on line 3.',
    );
    expect("error" in result && result.error).toContain("set CONNECTION_IDLE_TIMEOUT and API_IDLE_TIMEOUT");
  });
});
