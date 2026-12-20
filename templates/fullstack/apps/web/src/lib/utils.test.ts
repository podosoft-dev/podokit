import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { cn } from "./utils";

/** The names app.css adds to each Tailwind scale in its `@theme` blocks, such as `ui` for `--text-ui`. */
function themeScales(): Map<string, string[]> {
  const css = readFileSync(new URL("../app.css", import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const scales = new Map<string, string[]>();
  for (const [, block = ""] of css.matchAll(/@theme[^{]*\{([^}]*)\}/g)) {
    // `--text-ui--line-height` belongs to the size, so a name has no double dash.
    for (const [, scale = "", name = ""] of block.matchAll(/(?<=^|[\s;])--([a-z]+)-([a-z0-9]+(?:-[a-z0-9]+)*):/g)) {
      scales.set(scale, [...(scales.get(scale) ?? []), name]);
    }
  }
  return scales;
}

// What cn must do with a name of each scale: replace a class of the same scale
// before it, and leave the classes it does not conflict with.
const CHECKS: Record<string, (name: string) => void> = {
  text(name) {
    expect(cn("text-sm", `text-${name}`)).toBe(`text-${name}`);
    expect(cn(`text-${name}`, "text-sm")).toBe("text-sm");
    expect(cn("text-muted-foreground", `text-${name}`)).toBe(`text-muted-foreground text-${name}`);
    expect(cn(`text-${name}`, "text-muted-foreground")).toBe(`text-${name} text-muted-foreground`);
  },
  color(name) {
    expect(cn("text-red-500", `text-${name}`)).toBe(`text-${name}`);
    expect(cn("bg-red-500", `bg-${name}`)).toBe(`bg-${name}`);
    expect(cn("text-sm text-center", `text-${name}`)).toBe(`text-sm text-center text-${name}`);
    expect(cn("border-2", `border-${name}`)).toBe(`border-2 border-${name}`);
  },
  radius(name) {
    expect(cn("rounded-full", `rounded-${name}`)).toBe(`rounded-${name}`);
    expect(cn(`rounded-${name}`, "rounded-full")).toBe("rounded-full");
  },
};

describe("cn", () => {
  it("merges the classes of every scale the theme adds", () => {
    const scales = themeScales();
    expect(scales.get("text")).toContain("ui");
    for (const [scale, names] of scales) {
      const check = CHECKS[scale];
      // A scale without a check here may need teaching to cn in utils.ts too.
      expect(check, `app.css adds names to --${scale}-*; say here what cn must do with them`).toBeDefined();
      for (const name of names) check?.(name);
    }
  });
});
