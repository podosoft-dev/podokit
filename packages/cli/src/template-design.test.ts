import { copyFileSync, existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

type Contrast = typeof import("../../../templates/fullstack/apps/web/src/lib/design/contrast");
type Rules = typeof import("../../../templates/fullstack/apps/web/src/lib/design/design-rules");
type Themes = typeof import("../../../templates/modules/admin-dashboard/files/apps/web/src/lib/site/themes");
type ThemeTokens = import("../../../templates/modules/admin-dashboard/files/apps/web/src/lib/site/themes").ThemeTokens;

// The shipped modules are loaded from copies, because the template's tsconfig
// extends one only a generated app has.
const REPO_TEMPLATES = resolve(process.cwd(), "..", "..", "templates");
const css = readFileSync(join(REPO_TEMPLATES, "fullstack/apps/web/src/app.css"), "utf8");
let dir = "";
let contrast: Contrast;
let rules: Rules;
let themes: Themes;

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), "podokit-design-"));
  const design = join(REPO_TEMPLATES, "fullstack/apps/web/src/lib/design");
  copyFileSync(join(design, "contrast.ts"), join(dir, "contrast.ts"));
  copyFileSync(join(design, "design-rules.ts"), join(dir, "design-rules.ts"));
  copyFileSync(join(REPO_TEMPLATES, "modules/admin-dashboard/files/apps/web/src/lib/site/themes.ts"), join(dir, "themes.ts"));
  contrast = (await import(join(dir, "contrast.ts"))) as Contrast;
  rules = (await import(join(dir, "design-rules.ts"))) as Rules;
  themes = (await import(join(dir, "themes.ts"))) as Themes;
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

function presetVariables(tokens: ThemeTokens | null): Record<string, string> {
  if (!tokens) return {};
  return {
    background: tokens.background,
    card: tokens.card,
    foreground: tokens.foreground,
    "muted-foreground": tokens.mutedForeground,
    primary: tokens.primary,
    "primary-foreground": tokens.primaryForeground,
  };
}

describe("design tokens and theme contrast", () => {
  it("keeps every text colour, status colour and badge at 4.5:1 in every preset and mode", () => {
    const light = contrast.readCustomProperties(css, ":root");
    const dark = { ...light, ...contrast.readCustomProperties(css, ".dark") };
    const failures: string[] = [];
    for (const preset of themes.themePresets) {
      for (const [mode, base] of [["light", light], ["dark", dark]] as const) {
        for (const failure of contrast.contrastFailures({ ...base, ...presetVariables(preset[mode]) })) {
          failures.push(`${preset.key} (${mode}): ${failure}`);
        }
      }
    }
    expect(failures).toEqual([]);
  });

  it("maps every design token to a Tailwind utility", () => {
    const theme = /@theme inline \{([^}]*)\}/.exec(css)?.[1] ?? "";
    for (const token of [
      "surface", "surface-recess", "line-soft", "state-hover", "state-selected", "track", "scrim",
      "status-success", "status-warning", "status-danger", "status-info", "status-idle", "attention", "attention-foreground",
    ]) {
      expect(theme, token).toContain(`--color-${token}: var(--${token});`);
    }
    expect(theme).toContain("--text-2xs: 0.6875rem;");
    expect(theme).toContain("--text-ui: 0.8125rem;");
  });
});

function svelteFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === "ui" || entry.name === "node_modules" ? [] : svelteFiles(path);
    return entry.name.endsWith(".svelte") ? [path] : [];
  });
}

/**
 * Every screen and component every template and module ships, managed and owned
 * alike: a fresh app passes the check with "owned" in its tiers.
 */
function managedUiFiles(): string[] {
  const roots = [join(REPO_TEMPLATES, "fullstack"), join(REPO_TEMPLATES, "todo")];
  const modules = join(REPO_TEMPLATES, "modules");
  for (const name of readdirSync(modules)) roots.push(join(modules, name, "files"));
  // Modules shipped as packages (blog, analytics): the folders the app's check
  // covers by default (apps/web/design-rules.json), whatever their tier.
  const packages = resolve(REPO_TEMPLATES, "..", "packages");
  const packaged = readdirSync(packages)
    .filter((name) => name.startsWith("podokit-module-"))
    .flatMap((name) => {
      const web = join(packages, name, "files/apps/web/src");
      return [...svelteFiles(join(web, "routes/(admin)")), ...svelteFiles(join(web, "lib/components"))];
    });
  return [...roots.flatMap((root) => svelteFiles(join(root, "apps/web/src"))), ...packaged];
}

describe("design rules in the admin console and shared components", () => {
  it("finds files to check", () => {
    expect(managedUiFiles().length).toBeGreaterThan(20);
  });

  it("uses tokens and the type scale only (no palette colours, raw colours, sizes or weights outside the scale, no destructive text)", () => {
    const found = managedUiFiles().flatMap((file) =>
      rules.findDesignViolations(readFileSync(file, "utf8")).map(
        (v) => `${relative(REPO_TEMPLATES, file)}:${v.line} ${v.rule} "${v.match}"`,
      ),
    );
    expect(found).toEqual([]);
  });

  it("recognises each kind of violation", () => {
    const sample = [
      '<p class="text-red-600 bg-emerald-100/50 border-t-white">a</p>',
      '<p class="text-2xl text-lg text-[15px] font-bold">b</p>',
      '<p class="bg-[#123456]" style="color: #ff0000">c</p>',
      "<style>.x { color: rgb(0 0 0); }</style>",
      '<!-- text-red-600 in a comment is fine --><p class="text-status-danger text-xl text-2xs font-semibold">d</p>',
      '<p class="text-destructive">e</p><a class="hover:text-destructive/80 [&>svg]:text-destructive">f</a>',
      '<!-- text-destructive in a comment --><Button variant="destructive" class="bg-destructive/10">g</Button>',
    ].join("\n");
    expect(rules.findDesignViolations(sample).map((v) => [v.rule, v.match])).toEqual([
      ["palette-colour", "text-red-600"],
      ["palette-colour", "bg-emerald-100/50"],
      ["palette-colour", "border-t-white"],
      ["type-size", "text-2xl"],
      ["type-size", "text-lg"],
      ["type-size", "text-[15px]"],
      ["font-weight", "font-bold"],
      ["raw-colour", "bg-[#123456]"],
      ["raw-colour", "#ff0000"],
      ["raw-colour", "rgb(0 0 0)"],
      ["destructive-text", "text-destructive"],
      ["destructive-text", "hover:text-destructive/80"],
      ["destructive-text", "text-destructive"],
    ]);
  });
});

describe("explanations on the owned admin screens", () => {
  const ADMIN = join(REPO_TEMPLATES, "modules/admin-dashboard/files/apps/web/src");
  // docs/DESIGN.md "Explanations": these stay on the page. Anything else goes behind info-hint.svelte.
  const ON_THE_PAGE: Record<string, string> = {
    "dashboard.welcome": "a greeting, not an explanation",
    "general.infoOptional": "what an empty field means",
    "general.faviconHint": "the values a field accepts",
    "general.maintenanceDesc": "what the switch does to everybody else",
    "general.allowSignupDesc": "what the switch does to everybody else",
    "organizations.managersHint": "the values a field accepts",
    "settings.socialDialogDesc": "how to get a required value",
    "settings.autoLogoutHint": "the limits of a field",
    "settings.noProviders": "an empty list",
    "users.deleteConfirm": "a question about something that cannot be undone",
    "users.socialOnlyHint": "a warning",
    "setup2fa.subtitle": "why the app cannot be used yet",
    "account.backupCodesHint": "a warning, shown once",
  };

  function drawnSentences(file: string): string[] {
    const source = readFileSync(join(ADMIN, "routes", file), "utf8");
    const texts = source.matchAll(/(?:<p\b[^>]*>|Description>|\bdescription=)(?:[^<{]*)\{([^}]*)\}/g);
    return [...texts].flatMap(([, expression = ""]) =>
      [...expression.matchAll(/\b(?:i18n\.t|(t))\.([\w.]+)/g)].map(([, short, key = ""]) => (short ? `general.${key}` : key)));
  }

  it("draws only states, limits, warnings and empty lists as sentences", () => {
    const english = JSON.parse(readFileSync(join(ADMIN, "lib/i18n/catalogs/admin-dashboard/en.json"), "utf8")) as Record<string, Record<string, string>>;
    const sentence = (key: string): boolean => {
      const [area = "", name = ""] = key.split(".");
      return /\.$/.test(english[area]?.[name] ?? "");
    };
    const files = readdirSync(join(ADMIN, "routes"), { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".svelte") && (file.startsWith("(admin)") || file.startsWith("setup-2fa")));
    const drawn = [...new Set(files.flatMap(drawnSentences).filter(sentence))].sort();
    expect(drawn).toEqual(Object.keys(ON_THE_PAGE).sort());
  });
});

describe("design guide", () => {
  // The public page and the guide a generated app carries share everything from
  // "## Why" on; only the introduction differs.
  const shared = (text: string): string => text.slice(text.indexOf("## Why"));
  const guide = readFileSync(join(REPO_TEMPLATES, "fullstack/docs/DESIGN.md"), "utf8");
  const page = readFileSync(resolve(REPO_TEMPLATES, "..", "docs/design.md"), "utf8");

  it("keeps the public page and the app's docs/DESIGN.md in step", () => {
    expect(guide).toContain("## Why");
    expect(shared(page)).toBe(shared(guide));
  });

  it("covers layout, sizes, words and adoption", () => {
    for (const heading of ["## Layout and navigation", "## Sizes", "## Words", "## Adopting these rules in an existing app"]) {
      expect(guide).toContain(heading);
    }
    expect(guide).not.toContain("{{");
  });
});

describe("audit action labels", () => {
  it("lists every action the modules record, so each one has a translated label", () => {
    const listed = readFileSync(join(REPO_TEMPLATES, "modules/admin-dashboard/files/apps/web/src/lib/admin/audit-actions.ts"), "utf8");
    const recorded = new Set<string>();
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.isDirectory()) walk(path);
        else if (entry.name.endsWith(".ts") && !/\.(spec|test)\.ts$/.test(entry.name)) {
          const code = readFileSync(path, "utf8").split("\n").filter((line) => !line.trim().startsWith("//")).join("\n");
          for (const match of code.matchAll(/action: "([a-z0-9_]+(?:\.[a-z0-9_]+)+)"/g)) recorded.add(match[1]!);
          // The auth hook maps endpoints to actions in one table.
          const table = /const ACTIONS[^{]*\{([^}]*)\}/.exec(code)?.[1] ?? "";
          for (const match of table.matchAll(/:\s*"([a-z0-9_.]+)"/g)) recorded.add(match[1]!);
        }
      }
    };
    for (const module of readdirSync(join(REPO_TEMPLATES, "modules"))) {
      const api = join(REPO_TEMPLATES, "modules", module, "files/apps/api/src");
      if (existsSync(api)) walk(api);
    }
    expect(recorded.size).toBeGreaterThan(30);
    expect([...recorded].filter((code) => !listed.includes(`"${code}"`)).sort()).toEqual([]);
  });
});
