import { afterEach, describe, expect, it } from "vitest";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { addModule } from "./add";
import { create } from "./create";
import { eject } from "./eject";
import { computeFilesLock, readFilesLock, readManifest, writeFilesLock, writeManifest } from "./lockfile";
import { applyProviderChange } from "./provider";
import { hashContent } from "@podosoft/podokit-template-engine";
import { removeModule } from "./remove";
import { applyUpdate, describeFalseRecords, previewUpdate, type PreviousTemplates } from "./update";

const TEMPLATES = resolve(process.cwd(), "..", "..", "templates");
const MODULES = join(TEMPLATES, "modules");

// Edited by the owner: one whose template the next version changes, and one whose template stays.
const CHANGING = "apps/api/src/main.ts";
const STAYING = "apps/api/src/core/serve.ts";
// Managed files that the next version changes and removes, which nobody touched.
const UNTOUCHED = "apps/api/src/core/shutdown.ts";
const REMOVED = "apps/api/src/core/shutdown.spec.ts";
// Written by the application, and an owned page that it deleted.
const OWN = "apps/api/src/orders/orders.ts";
const DELETED_PAGE = "apps/web/src/routes/+page.svelte";
const EDIT = "\n// the owner's edit\n";

const created: string[] = [];
function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "podokit-lock-records-"));
  created.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const read = (dir: string, path: string): string => readFileSync(join(dir, path), "utf8");
const append = (dir: string, path: string, text: string): void => writeFileSync(join(dir, path), read(dir, path) + text);

/** A project with files of the application and with the owner's edits. */
function editedProject(modules: string[] = []): string {
  const dir = join(tmp(), "app");
  create({ name: "app", template: "fullstack", templatesDir: TEMPLATES, targetDir: dir });
  for (const module of modules) addModule({ projectRoot: dir, module, modulesDir: MODULES });
  append(dir, CHANGING, EDIT);
  append(dir, STAYING, EDIT);
  mkdirSync(dirname(join(dir, OWN)), { recursive: true });
  writeFileSync(join(dir, OWN), "export const orders = [];\n");
  rmSync(join(dir, DELETED_PAGE));
  return dir;
}

/** The templates of a next version. */
function nextTemplates(): string {
  const dir = join(tmp(), "next");
  cpSync(TEMPLATES, dir, { recursive: true });
  const template = join(dir, "fullstack");
  writeFileSync(join(template, CHANGING), `// new in the next version\n${read(template, CHANGING)}`);
  append(template, UNTOUCHED, "// new in the next version\n");
  rmSync(join(template, REMOVED));
  return dir;
}

function expectOwnersWorkKept(dir: string): void {
  expect(read(dir, CHANGING)).toMatch(/^\/\/ new in the next version\n/);
  expect(read(dir, CHANGING)).toContain(EDIT);
  expect(read(dir, STAYING)).toContain(EDIT);
  expect(read(dir, OWN)).toBe("export const orders = [];\n");
  expect(existsSync(join(dir, DELETED_PAGE))).toBe(false);
  expect(read(dir, UNTOUCHED)).toContain("// new in the next version\n");
  expect(existsSync(join(dir, REMOVED))).toBe(false);
}

describe("the lock after a command that changes a part of the project", () => {
  it.each([
    ["podo provider set", (dir: string) => applyProviderChange(dir, "database", "sqlite", { modulesDir: MODULES })],
    ["podo provider set with a module", (dir: string) => applyProviderChange(dir, "cache", "memory", { modulesDir: MODULES })],
    ["podo add", (dir: string) => addModule({ projectRoot: dir, module: "rate-limit", modulesDir: MODULES })],
    ["podo remove", (dir: string) => removeModule({ projectRoot: dir, module: "logging", modulesDir: MODULES })],
  ])("%s records neither an edit nor a file of the application as generated", (_name, run) => {
    const dir = editedProject(["logging"]);
    const before = readFilesLock(dir)!;
    run(dir);

    const lock = readFilesLock(dir)!;
    for (const path of [CHANGING, STAYING, UNTOUCHED, DELETED_PAGE]) expect(lock.files[path]).toEqual(before.files[path]);
    expect(lock.files[OWN]).toBeUndefined();

    const result = applyUpdate(dir, nextTemplates(), { oldTemplatesDir: TEMPLATES });
    expectOwnersWorkKept(dir);
    expect(result.removed).toEqual([REMOVED]);
    expect(result.falseRecords).toEqual({ edited: [], own: [] });
  });

  it("keeps an edit in a file that podo remove changes a part of", () => {
    const dir = editedProject(["logging"]);
    const app = "apps/api/src/app.ts";
    append(dir, app, EDIT);
    const generated = readFilesLock(dir)!.files[app];
    removeModule({ projectRoot: dir, module: "logging", modulesDir: MODULES });
    expect(read(dir, app)).not.toContain("logging.module");
    expect(readFilesLock(dir)!.files[app]).toEqual(generated);

    const next = nextTemplates();
    append(join(next, "fullstack"), app, "// new in the next version\n");
    applyUpdate(dir, next, { oldTemplatesDir: TEMPLATES });
    expect(read(dir, app)).toContain("the owner's edit");
    expect(read(dir, app)).not.toContain("logging.module");
  });

  it("does not delete an owned page that the owner edited when its module is removed", () => {
    const dir = editedProject(["admin-dashboard"]);
    const page = "apps/web/src/routes/(admin)/admin/settings/+page.svelte";
    const loader = "apps/web/src/routes/(admin)/admin/settings/+page.server.ts";
    append(dir, page, "<!-- the owner's edit -->\n");
    // Either of these writes the lock once more, with the page as it is now.
    addModule({ projectRoot: dir, module: "rate-limit", modulesDir: MODULES });
    applyUpdate(dir, TEMPLATES);

    const result = removeModule({ projectRoot: dir, module: "admin-dashboard", modulesDir: MODULES });
    expect(result.keptEdited).toEqual([page]);
    expect(read(dir, page)).toContain("the owner's edit");
    expect(existsSync(join(dir, loader))).toBe(false);
  });

  it("records nothing it does not know when the project has no lock", () => {
    const dir = editedProject();
    rmSync(join(dir, ".podokit/files.lock"));
    applyProviderChange(dir, "database", "sqlite", { modulesDir: MODULES });
    expect(Object.keys(readFilesLock(dir)!.files)).toEqual(["apps/api/src/config/providers.ts"]);
  });
});

describe("a lock that PodoKit 1.16.1 or earlier wrote", () => {
  /** What its `podo provider set` and `podo remove` did: they recorded every file as it was on disk. */
  function recordAsIs(dir: string, version = "1.16.1"): void {
    const manifest = readManifest(dir)!;
    const lock = computeFilesLock(dir, manifest.ownedGlobs, manifest.managedOverrides ?? []);
    writeFilesLock(dir, { ...lock, schemaVersion: 4 });
    writeManifest(dir, { ...manifest, podokitVersion: version });
  }
  /** The registry: every version has these templates, or the ones given for it. */
  function fetched(versions: string[] = [], templates: Record<string, string> = {}): (version: string) => PreviousTemplates {
    return (version) => {
      versions.push(version);
      return { dir: templates[version] ?? TEMPLATES, cleanup: () => {} };
    };
  }
  /** The templates of an earlier version, whose files say something else. */
  function earlierTemplates(): string {
    const dir = join(tmp(), "earlier");
    cpSync(TEMPLATES, dir, { recursive: true });
    const template = join(dir, "fullstack");
    for (const path of [CHANGING, STAYING, UNTOUCHED]) {
      writeFileSync(join(template, path), `// as of the earlier version\n${read(template, path)}`);
    }
    return dir;
  }
  const unreachable = (): PreviousTemplates => {
    throw new Error("registry unreachable");
  };

  it("is checked against the templates of its version before the update writes", () => {
    const dir = editedProject();
    recordAsIs(dir, "1.0.0");
    const next = nextTemplates();
    const versions: string[] = [];

    const preview = previewUpdate(dir, next, { fetchTemplates: fetched(versions) });
    const actions = Object.fromEntries(preview.plan.changes.map((change) => [change.path, change.action]));
    expect(actions).toMatchObject({ [CHANGING]: "merge", [STAYING]: "keep", [UNTOUCHED]: "update", [REMOVED]: "remove" });
    expect(actions[OWN]).toBeUndefined();
    expect(preview.falseRecords).toEqual({ edited: [STAYING, CHANGING], own: [OWN] });

    const result = applyUpdate(dir, next, { fetchTemplates: fetched(versions) });
    expectOwnersWorkKept(dir);
    expect(versions).toEqual(["1.0.0", "1.0.0"]);
    expect(result.falseRecords).toEqual(preview.falseRecords);
    expect(result.removed).toEqual([REMOVED]);

    // The records are true now, so later updates need no templates for this.
    expect(readFilesLock(dir)!.schemaVersion).toBe(5);
    expect(readFilesLock(dir)!.files[OWN]).toBeUndefined();
    const again = applyUpdate(dir, next, { fetchTemplates: unreachable });
    expect(again.written).toEqual([]);
    expectOwnersWorkKept(dir);
  });

  it("is checked and merged against what that version generated, not this one", () => {
    const earlier = earlierTemplates();
    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: earlier, targetDir: dir });
    append(dir, CHANGING, EDIT);
    append(dir, STAYING, EDIT);
    recordAsIs(dir, "1.0.0");

    const result = applyUpdate(dir, TEMPLATES, { fetchTemplates: fetched([], { "1.0.0": earlier }) });
    expect(result.falseRecords).toEqual({ edited: [STAYING, CHANGING], own: [] });
    expect([result.merged.sort(), result.conflicts, result.kept]).toEqual([[STAYING, CHANGING], [], []]);
    for (const path of [CHANGING, STAYING]) {
      expect(read(dir, path)).toBe(read(join(TEMPLATES, "fullstack"), path) + EDIT);
    }
    expect(read(dir, UNTOUCHED)).toBe(read(join(TEMPLATES, "fullstack"), UNTOUCHED));
  });

  // The workflow names the Bun release of the version that wrote it, which is a value and not a part of the template.
  it("tells the files that this version wrote since from the owner's, before the update and in it", () => {
    const HOOKS = "apps/web/src/hooks.server.ts";
    const PROVIDERS = "apps/api/src/config/providers.ts";
    const CONFIG = "tests/playwright.config.ts";
    const earlier = earlierTemplates();
    // The module has a file of its own here, and the template of this version has one that the earlier one had not.
    rmSync(join(earlier, "fullstack", HOOKS));
    append(join(earlier, "fullstack"), PROVIDERS, "// as of the earlier version\n");
    append(join(earlier, "fullstack"), CONFIG, "// as of the earlier version\n");
    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: earlier, targetDir: dir });
    append(dir, STAYING, EDIT);
    recordAsIs(dir, "1.0.0");
    const options = { fetchTemplates: fetched([], { "1.0.0": earlier }) };
    addModule({ projectRoot: dir, module: "admin-dashboard", modulesDir: MODULES, ...options });
    removeModule({ projectRoot: dir, module: "admin-dashboard", modulesDir: MODULES, ...options });
    applyProviderChange(dir, "cache", "memory", { modulesDir: MODULES, ...options });
    // One command more, which writes none of these files.
    addModule({ projectRoot: dir, module: "rate-limit", modulesDir: MODULES, ...options });
    const lock = readFilesLock(dir)!;
    expect(lock.schemaVersion).toBe(4);
    for (const path of [HOOKS, PROVIDERS, CONFIG]) expect(lock.files[path], path).toMatchObject({ checked: true });
    expect(lock.files[STAYING]!.checked).toBeUndefined();

    const next = nextTemplates();
    for (const path of [HOOKS, CONFIG]) append(join(next, "fullstack"), path, "// new in the next version\n");
    const result = applyUpdate(dir, next, options);
    expect(result.falseRecords).toEqual({ edited: [STAYING], own: [] });
    for (const path of [HOOKS, CONFIG]) expect(read(dir, path), path).toContain("// new in the next version\n");
    expect(Object.values(readFilesLock(dir)!.files).filter((entry) => entry.checked)).toEqual([]);
  });

  it("takes no file for edited that differs only by the Bun release of its version", () => {
    const dir = editedProject();
    const workflow = ".github/workflows/release.yml";
    const current = read(dir, workflow);
    const earlier = (text: string): string => text.replace(/bun-version: \S+/, "bun-version: 1.4.0");
    expect(earlier(current)).not.toBe(current);
    writeFileSync(join(dir, workflow), earlier(current));
    const manifest = readManifest(dir)!;
    manifest.answers.ciSetup = earlier(manifest.answers.ciSetup!);
    writeManifest(dir, { ...manifest, toolchain: { ...manifest.toolchain, runtimeVersion: "1.4.0" } });
    recordAsIs(dir, "1.0.0");

    const result = applyUpdate(dir, TEMPLATES, { fetchTemplates: fetched() });
    expect(result.written).toContain(workflow);
    expect(result.falseRecords.edited).toEqual([STAYING, CHANGING]);
    expect(read(dir, workflow)).toBe(current);
  });

  // The lock names the file as it was after the first edit, which is not what is on disk at the update.
  it("keeps no false record of a file that was edited again after it", () => {
    const dir = editedProject(["logging"]);
    const file = "apps/api/src/logging/logging.module.ts";
    append(dir, file, EDIT);
    recordAsIs(dir);
    const paths = [STAYING, file, OWN];
    const recorded = paths.map((path) => read(dir, path));
    for (const path of paths) append(dir, path, "// a second edit\n");

    const result = applyUpdate(dir, TEMPLATES, { fetchTemplates: fetched() });
    expect(result.falseRecords).toEqual({ edited: [STAYING, file, CHANGING].sort(), own: [OWN] });
    const { files } = readFilesLock(dir)!;
    expect(files[OWN]).toBeUndefined();
    expect(files[STAYING]!.outHash).toBe(hashContent(read(join(TEMPLATES, "fullstack"), STAYING)));

    paths.forEach((path, index) => writeFileSync(join(dir, path), recorded[index]!));
    const next = nextTemplates();
    append(join(next, "fullstack"), STAYING, "// new in the next version\n");
    const second = applyUpdate(dir, next, { oldTemplatesDir: TEMPLATES });
    expect([second.written.includes(STAYING), second.removed]).toEqual([false, [REMOVED]]);
    expect(read(dir, STAYING)).toContain("the owner's edit");
    expect(read(dir, OWN)).toBe("export const orders = [];\n");

    const removed = removeModule({ projectRoot: dir, module: "logging", modulesDir: MODULES });
    expect(removed.keptEdited).toEqual([file]);
    expect(read(dir, file)).toContain(EDIT);
  });

  it("says nothing about a record that cannot be checked any more", () => {
    const dir = editedProject();
    const page = "apps/web/src/routes/+layout.svelte";
    append(dir, page, "<!-- the owner's edit -->\n");
    recordAsIs(dir);
    const lock = readFilesLock(dir)!;
    // As podo eject copies the record of a file that it makes owned, and an owned file that no version has.
    lock.files[page]!.templateHash = lock.files[page]!.outHash;
    lock.files[OWN] = { tier: "owned", outHash: "sha256:1", templateHash: "sha256:1" };
    writeFilesLock(dir, lock);
    applyUpdate(dir, nextTemplates(), { fetchTemplates: fetched() });
    const { files } = readFilesLock(dir)!;
    expect(files[page]!.templateHash).toBe(hashContent(read(join(TEMPLATES, "fullstack"), page)));
    expect(files[OWN]?.templateHash).toBeUndefined();
  });

  it("does not bring back an owned file that the owner deleted, also when the lock forgot it", () => {
    // No other file differs, so the page alone has to ask for the check.
    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: TEMPLATES, targetDir: dir });
    rmSync(join(dir, DELETED_PAGE));
    recordAsIs(dir);
    expect(readFilesLock(dir)!.files[DELETED_PAGE]).toBeUndefined();
    const preview = previewUpdate(dir, TEMPLATES, { fetchTemplates: fetched() });
    expect(preview.plan.changes.find((change) => change.path === DELETED_PAGE)?.action).not.toBe("add");
    applyUpdate(dir, TEMPLATES, { fetchTemplates: fetched() });
    expect(existsSync(join(dir, DELETED_PAGE))).toBe(false);
    expect(readFilesLock(dir)!.files[DELETED_PAGE]?.tier).toBe("owned");
  });

  it("stops the update when it cannot be checked", () => {
    const dir = editedProject();
    recordAsIs(dir, "1.0.0");
    const next = nextTemplates();
    expect(() => applyUpdate(dir, next, { fetchTemplates: unreachable })).toThrow(
      /registry unreachable\n.*needs the templates of 1\.0\.0[\s\S]*Nothing was written\.[\s\S]*--from <dir>/,
    );
    expect(read(dir, CHANGING)).not.toContain("next version");
    expect(existsSync(join(dir, OWN))).toBe(true);
    expect(previewUpdate(dir, next, { fetchTemplates: unreachable }).recordsUnchecked).toBe("registry unreachable");
  });

  it("is checked between equal version numbers too, and without the registry", () => {
    const versions: string[] = [];
    for (const fetchTemplates of [fetched(versions), unreachable]) {
      const dir = editedProject();
      recordAsIs(dir, readManifest(dir)!.podokitVersion);
      const result = applyUpdate(dir, TEMPLATES, { fetchTemplates });
      expect(result.falseRecords).toEqual({ edited: [STAYING, CHANGING], own: [OWN] });
      expect([result.written, result.removed]).toEqual([[], []]);
      expect(read(dir, CHANGING)).toContain(EDIT);
      expect(existsSync(join(dir, OWN))).toBe(true);
    }
    // Another build with this number may have made the project, so the published templates come first.
    expect(versions).toHaveLength(1);
  });

  // Up to 1.16.1 podo remove took pino away with the logging module, although the API itself uses it.
  it.each([["as podo remove left it", false], ["with a package of the application", true]])(
    "puts back the template's packages that podo remove took out of package.json, %s",
    (_name, edited) => {
      const dir = editedProject();
      const file = "apps/api/package.json";
      const pkg = JSON.parse(read(dir, file)) as { dependencies: Record<string, string> };
      const pino = pkg.dependencies.pino;
      expect(pino).toBeDefined();
      delete pkg.dependencies.pino;
      if (edited) pkg.dependencies["a-package-of-the-application"] = "1.0.0";
      writeFileSync(join(dir, file), `${JSON.stringify(pkg, null, 2)}\n`);
      recordAsIs(dir);

      const result = applyUpdate(dir, nextTemplates(), { fetchTemplates: fetched() });
      expect(result.falseRecords.edited.includes(file)).toBe(edited);
      const { dependencies } = JSON.parse(read(dir, file)) as typeof pkg;
      expect(dependencies.pino).toBe(pino);
      expect(dependencies["a-package-of-the-application"]).toBe(edited ? "1.0.0" : undefined);
    },
  );

  it("stays marked until an update has checked it", () => {
    const dir = editedProject(["logging"]);
    recordAsIs(dir);
    addModule({ projectRoot: dir, module: "rate-limit", modulesDir: MODULES });
    applyProviderChange(dir, "database", "sqlite", { modulesDir: MODULES });
    removeModule({ projectRoot: dir, module: "logging", modulesDir: MODULES });
    expect(readFilesLock(dir)!.schemaVersion).toBe(4);
    const result = applyUpdate(dir, nextTemplates(), { fetchTemplates: fetched() });
    expectOwnersWorkKept(dir);
    expect(result.falseRecords.own).toEqual([OWN]);
  });

  it("stops podo remove from deleting a file that may be edited", () => {
    const dir = editedProject(["logging"]);
    const file = "apps/api/src/logging/logging.module.ts";
    append(dir, file, EDIT);
    recordAsIs(dir);
    expect(() => removeModule({ projectRoot: dir, module: "logging", modulesDir: MODULES })).toThrow(
      new RegExp(`Cannot tell whether you edited[\\s\\S]*${file}[\\s\\S]*Nothing was removed[\\s\\S]*podo update --apply`),
    );
    expect(read(dir, "apps/api/src/app.ts")).toContain("logging.module");

    applyUpdate(dir, TEMPLATES, { fetchTemplates: fetched() });
    const result = removeModule({ projectRoot: dir, module: "logging", modulesDir: MODULES });
    expect(result.keptEdited).toEqual([file]);
    expect(read(dir, file)).toContain(EDIT);
  });

  it("stops podo remove from deleting an edited file that was ejected since", () => {
    const dir = editedProject(["logging"]);
    const file = "apps/api/src/logging/logging.module.ts";
    append(dir, file, EDIT);
    recordAsIs(dir);
    expect(eject(dir, [file]).ejected).toEqual([file]);
    const remove = () => removeModule({ projectRoot: dir, module: "logging", modulesDir: MODULES });
    expect(remove).toThrow(new RegExp(`Cannot tell whether you edited[\\s\\S]*${file}[\\s\\S]*Nothing was removed`));
    expect(read(dir, file)).toContain(EDIT);

    applyUpdate(dir, TEMPLATES, { fetchTemplates: fetched() });
    expect(remove().keptEdited).toEqual([file]);
    expect(read(dir, file)).toContain(EDIT);
  });

  it("refuses a directory given for the earlier templates that does not have the template", () => {
    const dir = editedProject();
    recordAsIs(dir);
    const empty = tmp();
    const wrong = `${empty} has no "fullstack" template. Pass the directory that holds it`;
    expect(() => previewUpdate(dir, nextTemplates(), { oldTemplatesDir: empty })).toThrow(wrong);
    expect(() => applyUpdate(dir, nextTemplates(), { oldTemplatesDir: empty })).toThrow(wrong);
  });

  it("names the files in the report, and not every file of a large application", () => {
    const own = Array.from({ length: 12 }, (_, index) => `apps/api/src/own-${index}.ts`);
    const report = describeFalseRecords({ edited: [CHANGING], own });
    expect(report).toContain(`  edited    ${CHANGING}\n`);
    expect(report).toContain("  your own  apps/api/src/own-9.ts\n  your own  2 more\n");
    expect(describeFalseRecords({ edited: [], own: [] })).toBe("");
  });
});
