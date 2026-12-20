import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { addModule } from "./add";
import { create } from "./create";
import { podokitVersion, readFilesLock, readManifest, walkFiles, writeFilesLock, writeManifest } from "./lockfile";
import { hashFile } from "./file-content";
import { generatedFiles } from "./owner-edits";
import type { PreviousTemplates } from "./recorded-project";
import { removeModule } from "./remove";
import { applyUpdate, describeUnavailableModules, previewUpdate } from "./update";

/**
 * The merge base of a project whose modules were added by other versions than
 * the one the project is on. Each version here writes its number into the
 * template's files and into the modules', so that a wrong base shows as an edit.
 */

const TEMPLATES = resolve(process.cwd(), "..", "..", "templates");
const INSTALLED = podokitVersion();

const APP = "apps/api/src/app.ts";
const LOGGING = "apps/api/src/logging/logging.module.ts";
const LIMIT = "apps/api/src/rate-limit/rate-limit.module.ts";
const ENV = ".env.example";
const EDIT = "\n// the owner's edit\n";

const created: string[] = [];
function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "podokit-recorded-"));
  created.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const read = (dir: string, path: string): string => readFileSync(join(dir, path), "utf8");
const append = (dir: string, path: string, text: string): void => writeFileSync(join(dir, path), read(dir, path) + text);

/** The templates of each version, and which ones were asked for. */
let templates: Record<string, string>;
let asked: string[];

function release(version: string): string {
  const dir = join(tmp(), version);
  cpSync(TEMPLATES, dir, { recursive: true });
  const files = [
    `fullstack/${APP}`,
    `modules/logging/files/${LOGGING}`,
    `modules/rate-limit/files/${LIMIT}`,
  ];
  for (const file of files) writeFileSync(join(dir, file), `// as of ${version}\n${read(dir, file)}`);
  // A package and a line of .env.example are the module's parts of shared files.
  const manifestFile = "modules/logging/module.manifest.json";
  const manifest = JSON.parse(read(dir, manifestFile)) as { env?: string[] };
  manifest.env = [`LOG_FORMAT=${version}`];
  writeFileSync(join(dir, manifestFile), `${JSON.stringify(manifest, null, 2)}\n`);
  return dir;
}

const fetchTemplates = (version: string): PreviousTemplates => {
  asked.push(version);
  const dir = templates[version];
  if (!dir) throw new Error(`no ${version} in the registry\nand more`);
  return { dir, cleanup: () => {} };
};

beforeEach(() => {
  asked = [];
  templates = Object.fromEntries(["1.1.0", "1.2.0", "1.3.0", INSTALLED].map((version) => [version, release(version)]));
});

/** A project of `version`, whose modules were added by the versions given. */
function project(version: string, modules: [name: string, addedWith: string][]): string {
  const dir = join(tmp(), "app");
  create({ name: "app", template: "fullstack", templatesDir: templates[version]!, targetDir: dir });
  writeManifest(dir, { ...readManifest(dir)!, podokitVersion: version });
  for (const [module, addedWith] of modules) {
    // Each release of the CLI adds its own files over those of the project's version.
    const before = readManifest(dir)!.modules.length;
    addModule({ projectRoot: dir, module, modulesDir: join(templates[addedWith]!, "modules"), fetchTemplates });
    const manifest = readManifest(dir)!;
    for (const entry of manifest.modules.slice(before)) entry.addedWith = addedWith;
    writeManifest(dir, manifest);
  }
  asked = [];
  return dir;
}

/** As PodoKit 1.16.1 and earlier wrote the lock. */
function asOldLock(dir: string): void {
  writeFilesLock(dir, { ...readFilesLock(dir)!, schemaVersion: 4 });
}

function contents(dir: string): Record<string, string> {
  return Object.fromEntries(
    walkFiles(dir).filter((path) => !path.startsWith(".podokit/")).map((path) => [path, read(dir, path)]),
  );
}

describe("a project whose modules come from several versions", () => {
  const modules: [string, string][] = [["logging", "1.2.0"], ["rate-limit", "1.3.0"]];

  it.each([["a true lock", false], ["a lock of an earlier version", true]])(
    "updates to what the new version generates when nothing was edited, with %s",
    (_name, oldLock) => {
      const dir = project("1.1.0", modules);
      if (oldLock) asOldLock(dir);
      const result = applyUpdate(dir, templates[INSTALLED]!, { fetchTemplates });
      expect([result.merged, result.conflicts, result.kept]).toEqual([[], [], []]);
      expect(result.falseRecords).toEqual({ edited: [], own: [] });
      const updated = contents(dir);
      // The application owns this one, so the update names it and leaves it.
      expect(result.review).toEqual([ENV]);
      expect(updated[ENV]).toContain("LOG_FORMAT=1.2.0\n");
      updated[ENV] = updated[ENV]!.replace("LOG_FORMAT=1.2.0\n", `LOG_FORMAT=${INSTALLED}\n`);
      expect(updated).toEqual(contents(project(INSTALLED, [["logging", INSTALLED], ["rate-limit", INSTALLED]])));
    },
  );

  it.each([["a true lock", false], ["a lock of an earlier version", true]])(
    "merges each edit over the version that the file is from, with %s",
    (_name, oldLock) => {
      const dir = project("1.1.0", modules);
      for (const path of [APP, LOGGING, LIMIT]) append(dir, path, EDIT);
      if (oldLock) asOldLock(dir);
      const preview = previewUpdate(dir, templates[INSTALLED]!, { fetchTemplates });
      expect(asked.sort()).toEqual(["1.1.0", "1.2.0", "1.3.0"]);
      expect(preview.plan.changes.filter((change) => change.action === "conflict")).toEqual([]);

      const result = applyUpdate(dir, templates[INSTALLED]!, { fetchTemplates });
      expect(result.conflicts).toEqual([]);
      expect(result.merged.sort()).toEqual([APP, LOGGING, LIMIT].sort());
      for (const path of [APP, LOGGING, LIMIT]) {
        expect(read(dir, path)).toMatch(new RegExp(`^// as of ${INSTALLED.replaceAll(".", "\\.")}\n(?!// as of)`));
        expect(read(dir, path)).toContain(EDIT);
      }
      expect(result.unavailableModules).toEqual([]);
    },
  );

  it("takes the version of the last update for a module that was added before it", () => {
    const dir = project("1.1.0", [["logging", "1.1.0"]]);
    applyUpdate(dir, templates["1.3.0"]!, { fetchTemplates });
    writeManifest(dir, { ...readManifest(dir)!, podokitVersion: "1.3.0" });
    expect(readManifest(dir)!.modules[0]!.addedWith).toBe("1.1.0");
    append(dir, LOGGING, EDIT);
    asked = [];

    const result = applyUpdate(dir, templates[INSTALLED]!, { fetchTemplates });
    expect(asked).toEqual(["1.3.0"]);
    expect([result.merged, result.conflicts]).toEqual([[LOGGING], []]);
  });

  it("records this version for a module that a newer one had added", () => {
    const dir = project("1.1.0", [["logging", "1.1.0"]]);
    const manifest = readManifest(dir)!;
    manifest.modules[0]!.addedWith = "99.0.0";
    writeManifest(dir, manifest);
    templates["99.0.0"] = templates["1.1.0"]!;
    applyUpdate(dir, templates[INSTALLED]!, { fetchTemplates });
    expect(readManifest(dir)!.modules[0]!.addedWith).toBe(INSTALLED);
  });

  it("lets podo add go on when nothing was edited, and merges what was", () => {
    const dir = project("1.1.0", [["logging", "1.2.0"]]);
    asOldLock(dir);
    append(dir, "apps/api/package.json", "\n");
    const add = (): unknown =>
      addModule({ projectRoot: dir, module: "rate-limit", modulesDir: join(templates[INSTALLED]!, "modules"), fetchTemplates });
    expect(add).not.toThrow();
    expect(read(dir, APP)).toMatch(/^\/\/ as of 1\.1\.0\n/);
  });
});

describe("a module whose version cannot be had", () => {
  function projectWithout(oldLock: boolean): string {
    const dir = project("1.1.0", [["logging", "1.2.0"], ["rate-limit", "1.3.0"]]);
    for (const path of [APP, LOGGING, LIMIT]) append(dir, path, EDIT);
    if (oldLock) asOldLock(dir);
    delete templates["1.2.0"];
    return dir;
  }

  it.each([["a true lock", false], ["a lock of an earlier version", true]])(
    "keeps the edits in that module's files and updates the others, with %s",
    (_name, oldLock) => {
      const dir = projectWithout(oldLock);
      const before = read(dir, LOGGING);
      const result = applyUpdate(dir, templates[INSTALLED]!, { fetchTemplates });

      expect(read(dir, LOGGING)).toBe(before);
      const kept = result.kept.find(({ path }) => path === LOGGING);
      expect(kept?.reason).toMatch(/cannot be told: no 1\.2\.0 in the registry; compare it with podo diff /);
      expect(result.unavailableModules).toEqual(["logging: no 1.2.0 in the registry"]);
      expect(result.merged).toContain(LIMIT);
      expect(read(dir, LIMIT)).toContain(`// as of ${INSTALLED}\n`);
      expect(read(dir, LIMIT)).toContain(EDIT);
      expect(describeUnavailableModules(result.unavailableModules)).toContain("  logging: no 1.2.0 in the registry\n");
      expect(describeUnavailableModules([])).toBe("");
    },
  );

  it("never takes the kept file for an unedited one later", () => {
    const dir = projectWithout(true);
    applyUpdate(dir, templates[INSTALLED]!, { fetchTemplates });
    const before = read(dir, LOGGING);
    templates["99.0.0"] = release("99.0.0");
    const { plan } = previewUpdate(dir, templates["99.0.0"], { fetchTemplates });
    expect(plan.changes.find(({ path }) => path === LOGGING)?.action).not.toBe("update");
    applyUpdate(dir, templates["99.0.0"], { fetchTemplates });
    expect(read(dir, LOGGING)).toContain(EDIT);
    expect(before).toContain(EDIT);
  });

  it("is not asked for when the project's version is given and no file of the module is edited", () => {
    const dir = project("1.1.0", [["logging", "1.2.0"]]);
    append(dir, "apps/api/src/core/serve.ts", EDIT);
    delete templates["1.2.0"];
    const result = applyUpdate(dir, templates[INSTALLED]!, { oldTemplatesDir: templates["1.1.0"], fetchTemplates });
    expect(result.unavailableModules).toEqual([]);
    expect(read(dir, LOGGING)).toContain(`// as of ${INSTALLED}\n`);
  });

  it("is named by podo add and podo remove only when they need one of its files", () => {
    const dir = projectWithout(true);
    // The edits as an older provider set recorded them, so that only the templates tell.
    const lock = readFilesLock(dir)!;
    for (const path of [LIMIT, LOGGING]) lock.files[path]!.outHash = hashFile(read(dir, path));
    writeFilesLock(dir, lock);
    const { isEdited } = generatedFiles(dir, templates[INSTALLED]!, { fetchTemplates });
    expect(isEdited(LIMIT)).toBe(true);
    expect(isEdited("apps/api/src/core/serve.ts")).toBe(false);
    expect(() => isEdited(LOGGING)).toThrow(
      new RegExp(`Cannot tell what you edited in ${LOGGING} [\\s\\S]*no 1\\.2\\.0 in the registry\n.*Nothing was changed`),
    );
  });

  it("stops a runtime conversion, which must not leave a file half done", () => {
    const dir = projectWithout(false);
    expect(() => applyUpdate(dir, templates[INSTALLED]!, { fetchTemplates, abortOnConflict: true })).toThrow(
      new RegExp(`would conflict with local edits[\\s\\S]*${LOGGING}`),
    );
  });
});

describe("an external module whose release cannot be had", () => {
  const NAME = "@podosoft/podokit-module-blog";
  const BLOG = "apps/api/src/blog/blog.ts";

  function publish(root: string, version: string, declared: object = {}): void {
    const dir = join(root, "node_modules", NAME);
    mkdirSync(dirname(join(dir, "files", BLOG)), { recursive: true });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: NAME, version }));
    writeFileSync(
      join(dir, "module.manifest.json"),
      JSON.stringify({ manifestVersion: 1, name: "blog", description: "test", targetApp: "api", ...declared }),
    );
    writeFileSync(join(dir, "files", BLOG), `// as of ${version}\nexport const blog = true;\n`);
  }

  function projectWithBlog(): string {
    const dir = project("1.1.0", []);
    publish(dir, "0.1.0");
    addModule({ projectRoot: dir, module: "blog", modulesDir: join(templates["1.1.0"]!, "modules"), fetchTemplates });
    append(dir, APP, EDIT);
    append(dir, BLOG, EDIT);
    asOldLock(dir);
    publish(dir, "0.2.0");
    return dir;
  }

  it("blocks only its own files, and the project's version can be given", () => {
    const dir = projectWithBlog();
    const releases: string[] = [];
    const result = applyUpdate(dir, templates[INSTALLED]!, {
      oldTemplatesDir: templates["1.1.0"],
      fetchModule: (name, version) => {
        releases.push(`${name}@${version}`);
        throw new Error(`no ${version} of ${name}`);
      },
    });
    expect(releases).toEqual([`${NAME}@0.1.0`]);
    expect(read(dir, APP)).toContain(`// as of ${INSTALLED}\n`);
    expect(read(dir, APP)).toContain(EDIT);
    expect(read(dir, BLOG)).toBe(`// as of 0.1.0\nexport const blog = true;\n${EDIT}`);
    expect(result.kept.map(({ path }) => path)).toEqual([BLOG]);
    expect(result.unavailableModules).toEqual([`blog: no 0.1.0 of ${NAME}`]);
  });

  it.each([["cannot", true], ["can", false]])(
    "leaves the owner a package that its new release declares too, when the recorded one %s be had",
    (_name, isMissing) => {
      const API = "apps/api/package.json";
      const declares = (names: string[]) => ({ dependencies: Object.fromEntries(names.map((name) => [name, "^1.0.0"])) });
      const dir = project("1.1.0", [["logging", "1.1.0"]]);
      publish(dir, "0.1.0", declares(["blog-lib"]));
      addModule({ projectRoot: dir, module: "blog", modulesDir: join(templates["1.1.0"]!, "modules"), fetchTemplates });
      const pkg = JSON.parse(read(dir, API)) as Record<"dependencies" | "scripts", Record<string, string>>;
      pkg.dependencies["owners-lib"] = "^1.0.0";
      pkg.scripts.mine = "true";
      writeFileSync(join(dir, API), `${JSON.stringify(pkg, null, 2)}\n`);
      publish(dir, "0.2.0", declares(["blog-lib", "owners-lib"]));
      const root = tmp();
      publish(root, "0.1.0", declares(["blog-lib"]));

      applyUpdate(dir, templates[INSTALLED]!, {
        fetchTemplates,
        fetchModule: () => {
          if (isMissing) throw new Error("not in the registry");
          return { root, cleanup: () => {} };
        },
      });
      const before = Object.fromEntries(readManifest(dir)!.modules.map((module) => [module.name, module.ownersBefore]));
      expect(before.blog).toContain(`${API}: dependencies.owners-lib`);
      // Nothing is in doubt about a module whose version is there.
      expect(before.logging).toEqual([]);
      removeModule({ projectRoot: dir, module: "blog", modulesDir: join(templates[INSTALLED]!, "modules"), fetchTemplates });
      expect((JSON.parse(read(dir, API)) as typeof pkg).dependencies["owners-lib"]).toBe("^1.0.0");
    },
  );

  it("is merged over its recorded release when that can be had", () => {
    const dir = projectWithBlog();
    const root = tmp();
    publish(root, "0.1.0");
    const result = applyUpdate(dir, templates[INSTALLED]!, {
      fetchTemplates,
      fetchModule: () => ({ root, cleanup: () => {} }),
    });
    expect(result.merged).toContain(BLOG);
    expect(read(dir, BLOG)).toBe(`// as of 0.2.0\nexport const blog = true;\n${EDIT}`);
  });
});
