import { afterEach, describe, expect, it } from "vitest";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { hashContent } from "@podosoft/podokit-template-engine";
import { addModule, type AddOptions } from "./add";
import { create } from "./create";
import { eject } from "./eject";
import { readFilesLock, readManifest, walkFiles, writeFilesLock, writeManifest } from "./lockfile";
import { stageProject } from "./owner-edits";
import { applyProviderChange, planProviderChange, PROVIDERS_SOURCE } from "./provider";
import { removeModule } from "./remove";
import { restore } from "./template-files";
import { planUpdate, type PreviousTemplates } from "./update";

const TEMPLATES = resolve(process.cwd(), "..", "..", "templates");
const modulesDir = join(TEMPLATES, "modules");

// The base template generates these, and admin-dashboard replaces them.
const TYPES = "apps/web/src/app.d.ts";
const HOOKS = "apps/web/src/hooks.server.ts";
const SHARED = [
  TYPES,
  HOOKS,
  "apps/web/src/hooks.server.test.ts",
  "apps/web/src/lib/components/site-runtime.svelte",
  "tests/playwright.config.ts",
];
const HOME = "apps/web/src/routes/+page.svelte";
const PACKAGE = "apps/api/package.json";
const EDIT = "\nexport type OwnersType = string;\n";

const created: string[] = [];
function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "podokit-owner-edits-"));
  created.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function project(modules: string[] = []): string {
  const dir = join(tmp(), "app");
  create({ name: "app", template: "fullstack", templatesDir: TEMPLATES, targetDir: dir });
  for (const module of modules) addModule({ projectRoot: dir, module, modulesDir });
  return dir;
}

const add = (projectRoot: string, module: string, options: Partial<AddOptions> = {}) =>
  addModule({ projectRoot, module, modulesDir, ...options });
const remove = (projectRoot: string, module: string) => removeModule({ projectRoot, module, modulesDir });
const read = (dir: string, path: string): string => readFileSync(join(dir, path), "utf8");
const shipped = (path: string): string => read(join(modulesDir, "admin-dashboard/files"), path);

function write(dir: string, path: string, content: string): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
}

function replace(dir: string, path: string, from: string | RegExp, to: string): void {
  const next = read(dir, path).replace(from, to);
  expect(next).not.toBe(read(dir, path));
  write(dir, path, next);
}

/** Every file of the project with its hash, the lock and the manifest included. */
function contents(dir: string): Record<string, string> {
  const paths = [...walkFiles(dir), ".podokit/files.lock", ".podokit/manifest.json"].sort();
  return Object.fromEntries(paths.map((path) => [path, hashContent(readFileSync(join(dir, path)))]));
}

/** The message of a command that has to refuse and to change nothing. */
function refusal(dir: string, command: () => unknown): string {
  const before = contents(dir);
  let message = "";
  try {
    command();
  } catch (error) {
    message = (error as Error).message;
  }
  expect(message).not.toBe("");
  expect(contents(dir)).toEqual(before);
  return message;
}

/** As PodoKit 1.16 recorded a file after `podo provider set` or `podo remove`: as it is on disk. */
function recordAsGenerated(dir: string, path: string): void {
  const lock = readFilesLock(dir)!;
  lock.schemaVersion = 4;
  lock.files[path]!.outHash = hashContent(read(dir, path));
  writeFilesLock(dir, lock);
  writeManifest(dir, { ...readManifest(dir)!, podokitVersion: "1.16.0" });
}

const published = (): PreviousTemplates => ({ dir: TEMPLATES, cleanup: () => {} });

describe("the project that a command prepares", () => {
  it("lists its files as they will be, and changes nothing before it commits", () => {
    const dir = tmp();
    for (const name of ["kept", "edited", "removed"]) write(dir, `src/${name}.ts`, name);
    write(dir, "other/a.ts", "a");
    const staged = stageProject(dir);
    staged.remove("src/removed.ts");
    staged.write("src/edited.ts", "changed");
    staged.write("src/deep/new.ts", "new");
    staged.write("srcs/b.ts", "b");
    expect(staged.files("src").sort()).toEqual(["src/deep/new.ts", "src/edited.ts", "src/kept.ts"]);
    expect(staged.exists("src/removed.ts")).toBe(false);
    expect(staged.read("src/edited.ts").toString()).toBe("changed");
    expect(walkFiles(dir).sort()).toEqual(["other/a.ts", "src/edited.ts", "src/kept.ts", "src/removed.ts"]);
    expect(read(dir, "src/edited.ts")).toBe("edited");

    staged.commit();
    expect(walkFiles(dir).sort()).toEqual(["other/a.ts", "src/deep/new.ts", "src/edited.ts", "src/kept.ts", "srcs/b.ts"]);
    expect(read(dir, "src/edited.ts")).toBe("changed");
  });
});

describe("podo add over files the owner edited", () => {
  it("merges an edit into the module's version of the file", () => {
    const dir = project();
    write(dir, TYPES, read(dir, TYPES) + EDIT);

    const result = add(dir, "admin-dashboard");

    expect(result.merged).toEqual([TYPES]);
    expect(read(dir, TYPES)).toBe(shipped(TYPES) + EDIT);
    expect(read(dir, HOOKS)).toBe(shipped(HOOKS));
    // The module's version is the record, so the next update neither overwrites nor merges it again.
    expect(readFilesLock(dir)?.files[TYPES]).toEqual({ tier: "managed", outHash: hashContent(shipped(TYPES)) });
    expect(planUpdate(dir, TEMPLATES).changes.find((change) => change.path === TYPES)?.action).toBe("keep");
  });

  it("writes nothing when an edit does not merge, and names the file and the ways out", () => {
    const dir = project();
    replace(dir, HOOKS, "?? resolve(event)", "?? resolve(event, { preload: () => false })");
    write(dir, TYPES, read(dir, TYPES) + EDIT);
    const message = refusal(dir, () => add(dir, "admin-dashboard"));
    expect(message).toContain(`Cannot add module "admin-dashboard". Nothing was written.`);
    expect(message).toContain(`  - ${HOOKS}\n`);
    expect(message).not.toContain(TYPES);
    expect(message).toContain("podo restore <path>");
    expect(message).toContain("podo eject <path>");

    const ejected = join(tmp(), "ejected");
    cpSync(dir, ejected, { recursive: true });
    eject(ejected, [HOOKS]);
    expect(add(ejected, "admin-dashboard").preserved).toContain(HOOKS);
    expect(read(ejected, HOOKS)).toBe(read(dir, HOOKS));

    restore(dir, TEMPLATES, [HOOKS]);
    expect(add(dir, "admin-dashboard").merged).toEqual([TYPES]);
    expect(read(dir, HOOKS)).toBe(shipped(HOOKS));
  });

  it("writes nothing when the application has files of its own at paths of the module", () => {
    const dir = project();
    const own = ["apps/api/src/auth/postgres-pool.ts", "apps/web/src/lib/admin/registry.svelte.ts"];
    for (const path of own) write(dir, path, "export const mine = true;\n");
    const message = refusal(dir, () => add(dir, "admin-dashboard"));
    expect(message).toContain("already exist outside PodoKit ownership");
    for (const path of own) expect(message).toContain(`  - ${path}\n`);
  });

  it("writes nothing when a wiring marker or the file it belongs in is gone", () => {
    const dir = project();
    const app = "apps/api/src/app.ts";
    replace(dir, app, /^.*podokit:end:modules.*\n/m, "");
    expect(refusal(dir, () => add(dir, "auth"))).toContain(`${app} has no line "// podokit:end:modules"`);
    rmSync(join(dir, app));
    expect(refusal(dir, () => add(dir, "auth"))).toContain(`${app} not found`);
  });

  it("keeps an edited module file that podo remove had kept", () => {
    const dir = project(["sse"]);
    const path = "apps/api/src/events/events.service.ts";
    write(dir, path, `${read(dir, path)}// the owner's edit\n`);
    expect(remove(dir, "sse").keptEdited).toContain(path);
    const edited = read(dir, path);
    expect(add(dir, "sse").merged).toEqual([path]);
    expect(read(dir, path)).toBe(edited);
  });

  it("keeps a package version the owner changed when the module asks for the template's", () => {
    const dir = project();
    const generated = /"pg": "([^"]+)"/.exec(read(dir, PACKAGE))![1]!;
    replace(dir, PACKAGE, `"pg": "${generated}"`, '"pg": "8.16.3"');
    expect(add(dir, "auth").keptValues).toEqual([
      `${PACKAGE}: pg is "8.16.3", the module asks for "${generated}"`,
    ]);
    const { dependencies } = JSON.parse(read(dir, PACKAGE)) as { dependencies: Record<string, string> };
    expect(dependencies.pg).toBe("8.16.3");
    expect(dependencies).toHaveProperty("better-auth");
  });

  it("writes nothing when the owner and the module set a package or script differently", () => {
    const dir = project();
    replace(dir, PACKAGE, '"dependencies": {', '"dependencies": {\n    "better-auth": "0.0.1",');
    const message = refusal(dir, () => add(dir, "auth"));
    expect(message).toContain(`  - ${PACKAGE}: better-auth is "0.0.1", the module asks for "`);
  });

  it("finds an edit that PodoKit 1.16 recorded as generated", () => {
    const dir = project();
    write(dir, TYPES, read(dir, TYPES) + EDIT);
    recordAsGenerated(dir, TYPES);
    const offline = (): PreviousTemplates => {
      throw new Error("npm error ECONNREFUSED\nmore");
    };
    const message = refusal(dir, () => add(dir, "admin-dashboard", { fetchTemplates: offline }));
    expect(message).toContain(`Cannot tell what you edited in ${TYPES} without the templates of PodoKit 1.16.0`);
    expect(message).toContain("npm error ECONNREFUSED\n");

    expect(add(dir, "admin-dashboard", { fetchTemplates: published }).merged).toEqual([TYPES]);
    expect(read(dir, TYPES)).toBe(shipped(TYPES) + EDIT);
  });

  it("does not need the templates of an older version for a project without edits", () => {
    const dir = project();
    recordAsGenerated(dir, TYPES);
    add(dir, "admin-dashboard", {
      fetchTemplates: () => {
        throw new Error("not expected");
      },
    });
    for (const path of SHARED) expect(read(dir, path)).toBe(shipped(path));
  });

  it("merges an edit or writes nothing with --adopt as well, and adopts only the application's files", () => {
    const dir = project();
    const own = "apps/api/src/widget/widget.ts";
    const widget = "node_modules/@podosoft/podokit-module-widget";
    const shippedHooks = read(dir, HOOKS).replace("?? resolve(event)", "?? resolve(event, { preload: () => true })");
    write(dir, `${widget}/files/${TYPES}`, shipped(TYPES));
    write(dir, `${widget}/files/${HOOKS}`, shippedHooks);
    write(dir, `${widget}/files/${own}`, "export const widget = true;\n");
    write(dir, `${widget}/package.json`, JSON.stringify({ name: "@podosoft/podokit-module-widget", version: "1.0.0" }));
    write(dir, `${widget}/module.manifest.json`, JSON.stringify({
      name: "widget",
      description: "test module",
      targetApp: "api",
      managedGlobs: ["apps/**"],
    }));
    const adopt = () => add(dir, "widget", { adopt: true });
    write(dir, own, "export const mine = true;\n");
    write(dir, TYPES, read(dir, TYPES) + EDIT);
    const generated = read(dir, HOOKS);
    replace(dir, HOOKS, "?? resolve(event)", "?? resolve(event, { preload: () => false })");

    const message = refusal(dir, adopt);
    expect(message).toContain(`  - ${HOOKS}\n`);
    expect(message).toContain("podo eject <path>");
    expect(message).not.toContain(own);

    write(dir, HOOKS, generated);
    const result = adopt();
    expect(result.merged).toEqual([TYPES]);
    expect(read(dir, TYPES)).toBe(shipped(TYPES) + EDIT);
    expect(result.adopted).toEqual([own]);
    expect(read(dir, HOOKS)).toBe(shippedHooks);
    expect(read(dir, own)).toBe("export const widget = true;\n");
  });

  it("writes nothing in a dry run", () => {
    const dir = project();
    const before = contents(dir);
    expect(add(dir, "sse", { dryRun: true }).touched).not.toEqual([]);
    expect(contents(dir)).toEqual(before);
  });
});

describe("podo remove of a module that replaced files of the template", () => {
  const REQUIRED = ["auth", "object-storage-s3"];

  it("leaves the project as it was before podo add", () => {
    const dir = project(REQUIRED);
    const before = contents(dir);
    add(dir, "admin-dashboard");
    const result = remove(dir, "admin-dashboard");
    expect(result.handedBack.sort()).toEqual([...SHARED].sort());
    expect(result.keptShared).toEqual([HOME]);
    expect(result.keptEdited).toEqual([]);
    const after = contents(dir);
    // The wiring of every module leaves a blank line in the last two.
    for (const path of [".podokit/manifest.json", ".podokit/files.lock", ".env.example", "AGENTS.md"]) {
      delete before[path];
      delete after[path];
    }
    expect(after).toEqual(before);
    expect(planUpdate(dir, TEMPLATES).changes.filter((change) => change.tier !== "owned" && !["skip", "up-to-date"].includes(change.action)))
      .toEqual([]);
  });

  it("merges an edit into the template's version", () => {
    const dir = project([...REQUIRED, "admin-dashboard"]);
    const base = read(join(TEMPLATES, "fullstack"), TYPES);
    write(dir, TYPES, read(dir, TYPES) + EDIT);
    expect(remove(dir, "admin-dashboard").merged).toEqual([TYPES]);
    expect(read(dir, TYPES)).toBe(base + EDIT);
    expect(readFilesLock(dir)?.files[TYPES]).toEqual({ tier: "managed", outHash: hashContent(base) });
  });

  it("removes nothing when an edit does not merge", () => {
    const dir = project([...REQUIRED, "admin-dashboard"]);
    replace(dir, TYPES, "authUnavailable: boolean;", "authUnavailable: boolean;\n      tenant: string;");
    const message = refusal(dir, () => remove(dir, "admin-dashboard"));
    expect(message).toContain(`Cannot remove module "admin-dashboard". Nothing was written.`);
    expect(message).toContain(`  - ${TYPES}\n`);

    eject(dir, [TYPES]);
    const own = read(dir, TYPES);
    expect(remove(dir, "admin-dashboard").keptShared).toContain(TYPES);
    expect(read(dir, TYPES)).toBe(own);
  });
});

describe("podo provider set over the owner's work", () => {
  it("refuses an edited provider source in the preview too, and says how to go on", () => {
    const dir = project();
    write(dir, PROVIDERS_SOURCE, `${read(dir, PROVIDERS_SOURCE)}// the owner's edit\n`);
    const preview = refusal(dir, () => planProviderChange(dir, "cache", "memory", modulesDir));
    expect(preview).toContain("has local edits");
    expect(preview).toContain(`podo restore ${PROVIDERS_SOURCE}`);
    expect(refusal(dir, () => applyProviderChange(dir, "cache", "memory", { modulesDir }))).toBe(preview);
  });

  it("does not overwrite an edited provider source that the owner ejected", () => {
    const dir = project();
    write(dir, PROVIDERS_SOURCE, `${read(dir, PROVIDERS_SOURCE)}// the owner's edit\n`);
    eject(dir, [PROVIDERS_SOURCE]);
    expect(refusal(dir, () => applyProviderChange(dir, "cache", "memory", { modulesDir }))).toContain(
      "owned by the application",
    );
    restore(dir, TEMPLATES, [PROVIDERS_SOURCE]);
    applyProviderChange(dir, "cache", "memory", { modulesDir });
    expect(read(dir, PROVIDERS_SOURCE)).toContain('cache: "memory"');
  });

  it("finds an edit that PodoKit 1.16 recorded as generated", () => {
    const dir = project();
    write(dir, PROVIDERS_SOURCE, `${read(dir, PROVIDERS_SOURCE)}// the owner's edit\n`);
    recordAsGenerated(dir, PROVIDERS_SOURCE);
    const options = { modulesDir, fetchTemplates: published };
    expect(refusal(dir, () => applyProviderChange(dir, "cache", "memory", options))).toContain("has local edits");
  });

  it("refuses in the preview when the provider's module cannot be added", () => {
    const dir = project();
    const own = "apps/api/src/cache-memory/cache-memory.module.ts";
    expect(existsSync(join(modulesDir, "cache-memory/files", own))).toBe(true);
    write(dir, own, "export const mine = true;\n");
    const preview = refusal(dir, () => planProviderChange(dir, "cache", "memory", modulesDir));
    expect(preview).toContain(`  - ${own}\n`);
    expect(refusal(dir, () => applyProviderChange(dir, "cache", "memory", { modulesDir }))).toBe(preview);
  });
});
