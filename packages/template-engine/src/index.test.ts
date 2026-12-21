import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  renderTokens,
  resolveOutputName,
  mergePackageJson,
  copyTemplate,
  insertAtMarker,
  renderTemplate,
  writeTree,
  hashContent,
  removeAtMarker,
  extractRegion,
  replaceRegion,
  threeWayMerge,
} from "./index";

const created: string[] = [];
function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "podokit-te-"));
  created.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("renderTokens", () => {
  it("substitutes known tokens", () => {
    expect(renderTokens("# {{projectName}}", { projectName: "my-app" })).toBe("# my-app");
  });
  it("tolerates whitespace inside braces", () => {
    expect(renderTokens("{{ name }}", { name: "x" })).toBe("x");
  });
  it("leaves unknown tokens untouched", () => {
    expect(renderTokens("{{unknown}}", { name: "x" })).toBe("{{unknown}}");
  });
});

describe("resolveOutputName", () => {
  it("restores dot-prefixed files", () => {
    expect(resolveOutputName("dot-gitignore")).toBe(".gitignore");
    expect(resolveOutputName("dot-env.example")).toBe(".env.example");
  });
  it("leaves normal names unchanged", () => {
    expect(resolveOutputName("package.json")).toBe("package.json");
  });
});

describe("mergePackageJson", () => {
  it("deep-merges objects and overlay scalars win", () => {
    const merged = mergePackageJson(
      { name: "base", scripts: { dev: "a" }, dependencies: { x: "1" } },
      { name: "over", scripts: { test: "b" }, dependencies: { y: "2" } },
    );
    expect(merged).toEqual({
      name: "over",
      scripts: { dev: "a", test: "b" },
      dependencies: { x: "1", y: "2" },
    });
  });
  it("concatenates and de-duplicates arrays", () => {
    const merged = mergePackageJson({ workspaces: ["apps/*"] }, { workspaces: ["apps/*", "packages/*"] });
    expect(merged.workspaces).toEqual(["apps/*", "packages/*"]);
  });
  it("does not mutate inputs", () => {
    const base = { scripts: { dev: "a" } };
    mergePackageJson(base, { scripts: { test: "b" } });
    expect(base).toEqual({ scripts: { dev: "a" } });
  });
});

describe("insertAtMarker", () => {
  const src = ["imports: [", "    HealthModule,", "    // podokit:module-imports", "  ],"].join("\n");

  it("inserts text above the marker with matching indentation", () => {
    const out = insertAtMarker(src, "// podokit:module-imports", "AuthModule,");
    expect(out).toContain("    AuthModule,\n    // podokit:module-imports");
  });

  it("is idempotent when the text is already present", () => {
    const once = insertAtMarker(src, "// podokit:module-imports", "AuthModule,");
    const twice = insertAtMarker(once, "// podokit:module-imports", "AuthModule,");
    expect(twice).toBe(once);
  });

  it("throws when the marker is missing", () => {
    expect(() => insertAtMarker(src, "// nope", "X")).toThrow(/Marker not found/);
  });
});

describe("removeAtMarker", () => {
  const src = ["imports: [", "    AuthModule,", "    HealthModule,", "  ],"].join("\n");
  it("removes the first matching line and is idempotent", () => {
    const once = removeAtMarker(src, "AuthModule,");
    expect(once).not.toContain("AuthModule,");
    expect(removeAtMarker(once, "AuthModule,")).toBe(once);
  });
  it("inverts insertAtMarker", () => {
    const withMarker = ["imports: [", "    // podokit:end:module-imports", "  ],"].join("\n");
    const inserted = insertAtMarker(withMarker, "// podokit:end:module-imports", "AuthModule,");
    expect(removeAtMarker(inserted, "AuthModule,")).toBe(withMarker);
  });
  it("removes a multi-line injection as one block", () => {
    const withMarker = ["imports:", "  // podokit:end:imports"].join("\n");
    const injected = insertAtMarker(
      withMarker,
      "// podokit:end:imports",
      'import A from "./a";\nimport B from "./b";',
    );
    expect(removeAtMarker(injected, 'import A from "./a";\nimport B from "./b";')).toBe(withMarker);
  });
  it("removes the blank line that a text ends in, and no other", () => {
    const withMarker = ["<!-- begin -->", "", "<!-- podokit:end:agents -->", ""].join("\n");
    const injected = insertAtMarker(withMarker, "podokit:end:agents", "### a\n- one\n");
    expect(injected).toBe("<!-- begin -->\n\n### a\n- one\n\n<!-- podokit:end:agents -->\n");
    expect(removeAtMarker(injected, "### a\n- one\n")).toBe(withMarker);
    // The owner took the blank line out, and later everything below the text.
    expect(removeAtMarker("### a\n- one\nMine\n", "### a\n- one\n")).toBe("Mine\n");
    expect(removeAtMarker("Mine\n### a\n- one\n", "### a\n- one\n")).toBe("Mine\n");
  });
});

describe("fenced regions", () => {
  const src = [
    "  imports: [",
    "    HealthModule,",
    "    // podokit:begin:module-imports",
    "    AuthModule,",
    "    // podokit:end:module-imports",
    "  ],",
  ].join("\n");

  it("extractRegion returns the body between fences", () => {
    const region = extractRegion(src, "module-imports");
    expect(region?.lines).toEqual(["    AuthModule,"]);
    expect(region?.indent).toBe("    ");
  });

  it("extractRegion returns null when a fence is missing", () => {
    expect(extractRegion(src, "nope")).toBeNull();
    expect(extractRegion("// podokit:begin:x", "x")).toBeNull();
  });

  it("replaceRegion rewrites the body and preserves fences with indentation", () => {
    const out = replaceRegion(src, "module-imports", ["AuthModule,", "RedisModule,"]);
    expect(out).toContain("    // podokit:begin:module-imports\n    AuthModule,\n    RedisModule,\n    // podokit:end:module-imports");
    expect(extractRegion(out, "module-imports")?.lines).toEqual(["    AuthModule,", "    RedisModule,"]);
  });

  it("replaceRegion with an empty body clears the region", () => {
    expect(extractRegion(replaceRegion(src, "module-imports", []), "module-imports")?.lines).toEqual([]);
  });

  it("replaceRegion throws when the region is missing", () => {
    expect(() => replaceRegion(src, "nope", [])).toThrow(/Region not found/);
  });
});

describe("threeWayMerge", () => {
  it("returns next when only next changed", () => {
    expect(threeWayMerge("a\nb", "a\nb", "a\nB").merged).toBe("a\nB");
  });
  it("returns current when only current changed", () => {
    const r = threeWayMerge("a\nb", "a\nB", "a\nb");
    expect(r.merged).toBe("a\nB");
    expect(r.conflicts).toBe(0);
  });
  it("merges non-overlapping changes cleanly", () => {
    // current edits the last line, next edits the first — disjoint
    const r = threeWayMerge("a\nb\nc", "a\nb\nC", "A\nb\nc");
    expect(r.conflicts).toBe(0);
    expect(r.merged).toBe("A\nb\nC");
  });
  it("emits git-style markers on overlapping edits", () => {
    const r = threeWayMerge("a\nb\nc", "a\nX\nc", "a\nY\nc");
    expect(r.conflicts).toBe(1);
    expect(r.merged).toContain("<<<<<<< current");
    expect(r.merged).toContain("=======");
    expect(r.merged).toContain(">>>>>>> podokit");
  });
});

describe("copyTemplate", () => {
  it("renders text files, applies dot- convention, and recurses", () => {
    const src = tmp();
    const dest = join(tmp(), "out");
    writeFileSync(join(src, "README.md"), "# {{projectName}}");
    writeFileSync(join(src, "dot-gitignore"), "node_modules");
    mkdirSync(join(src, "apps"));
    writeFileSync(join(src, "apps", "info.txt"), "app {{projectName}}");

    copyTemplate(src, dest, { projectName: "demo" });

    expect(readFileSync(join(dest, "README.md"), "utf8")).toBe("# demo");
    expect(existsSync(join(dest, ".gitignore"))).toBe(true);
    expect(readFileSync(join(dest, "apps", "info.txt"), "utf8")).toBe("app demo");
  });
});

describe("renderTemplate / writeTree", () => {
  it("renders to an in-memory tree with POSIX paths and dot- convention", () => {
    const src = tmp();
    writeFileSync(join(src, "README.md"), "# {{projectName}}");
    writeFileSync(join(src, "dot-gitignore"), "node_modules");
    mkdirSync(join(src, "apps"));
    writeFileSync(join(src, "apps", "info.txt"), "app {{projectName}}");

    const tree = renderTemplate(src, { projectName: "demo" });

    expect([...tree.keys()].sort()).toEqual([".gitignore", "README.md", "apps/info.txt"]);
    expect(tree.get("README.md")).toEqual({ content: "# demo", text: true });
    expect(tree.get("apps/info.txt")?.content).toBe("app demo");
  });

  it("writeTree(renderTemplate(...)) matches copyTemplate on disk", () => {
    const src = tmp();
    writeFileSync(join(src, "README.md"), "# {{projectName}}");
    mkdirSync(join(src, "apps"));
    writeFileSync(join(src, "apps", "info.txt"), "app {{projectName}}");
    const viaCopy = join(tmp(), "copy");
    const viaTree = join(tmp(), "tree");

    copyTemplate(src, viaCopy, { projectName: "x" });
    writeTree(renderTemplate(src, { projectName: "x" }), viaTree);

    expect(readFileSync(join(viaTree, "apps", "info.txt"), "utf8")).toBe(
      readFileSync(join(viaCopy, "apps", "info.txt"), "utf8"),
    );
  });
});

describe("hashContent", () => {
  it("is stable and prefixed", () => {
    expect(hashContent("hello")).toBe(hashContent("hello"));
    expect(hashContent("hello")).toMatch(/^sha256:[0-9a-f]{64}$/);
  });
  it("differs for different content and matches string/Buffer", () => {
    expect(hashContent("a")).not.toBe(hashContent("b"));
    expect(hashContent("a")).toBe(hashContent(Buffer.from("a")));
  });
});
