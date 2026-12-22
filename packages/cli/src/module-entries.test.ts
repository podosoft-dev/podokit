import { afterEach, describe, expect, it } from "vitest";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { addModule } from "./add";
import { create } from "./create";
import { readFilesLock, readManifest, walkFiles, writeManifest, type FileEntry } from "./lockfile";
import { removeModule } from "./remove";
import { applyUpdate } from "./update";

const TEMPLATES = resolve(process.cwd(), "..", "..", "templates");
const modulesDir = join(TEMPLATES, "modules");

const API = "apps/api/package.json";
const ENV = ".env.example";
const SERVICE = "apps/api/src/mail/mailer.ts";
const MAILER = "mailer";
const NODEMAILER = "nodemailer";
const TYPES = "@types/nodemailer";

const created: string[] = [];
function project(modules: string[] = []): string {
  const root = mkdtempSync(join(tmpdir(), "podokit-entries-"));
  created.push(root);
  const dir = join(root, "app");
  create({ name: "app", template: "fullstack", templatesDir: TEMPLATES, targetDir: dir });
  for (const module of modules) add(dir, module);
  return dir;
}
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const add = (projectRoot: string, module: string) => addModule({ projectRoot, module, modulesDir });
const remove = (projectRoot: string, module: string) => removeModule({ projectRoot, module, modulesDir });
const read = (dir: string, path: string): string => readFileSync(join(dir, path), "utf8");
function write(dir: string, path: string, content: string): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
}

type Package = Record<"dependencies" | "devDependencies" | "scripts", Record<string, string>>;
const apiPackage = (dir: string): Package => JSON.parse(read(dir, API)) as Package;
function editPackage(dir: string, edit: (pkg: Package) => void): void {
  const pkg = apiPackage(dir);
  edit(pkg);
  write(dir, API, `${JSON.stringify(pkg, null, 2)}\n`);
}

/** Every file of the project, without PodoKit's own records. */
const files = (dir: string): Record<string, string> =>
  Object.fromEntries(walkFiles(dir).sort().map((path) => [path, read(dir, path)]));

/** As PodoKit 1.16.1 recorded a module. */
function forgetOwnersBefore(dir: string): void {
  const manifest = readManifest(dir)!;
  for (const module of manifest.modules) delete module.ownersBefore;
  writeManifest(dir, manifest);
}

describe("podo add and podo remove", () => {
  it.each([
    ["with tabs", (pkg: Package) => `${JSON.stringify(pkg, null, "\t")}\n`],
    ["with a list on one line", (pkg: Package) => `${JSON.stringify({ ...pkg, files: ["a", "b"] }, null, 2).replace(/\[[^\]]*\]/, '["a", "b"]')}\n`],
    ["without a line feed at the end", (pkg: Package) => JSON.stringify(pkg, null, 4)],
  ])("keep a package.json %s laid out as it is", (_name, layOut) => {
    const dir = project();
    const before = layOut(apiPackage(dir));
    write(dir, API, before);
    add(dir, MAILER);
    const after = read(dir, API);
    expect(apiPackage(dir).dependencies[NODEMAILER]).toBeDefined();
    const lines = before.split("\n");
    expect(after.split("\n").filter((line) => !lines.includes(line)).join("\n")).not.toMatch(/elysia|"files"|"scripts"/);
    remove(dir, MAILER);
    expect(read(dir, API)).toBe(before);
  });

  it("change nothing when the module is there already", () => {
    const dir = project(["auth", "admin-dashboard"]);
    write(dir, "apps/web/src/routes/+page.svelte", "<h1>Mine</h1>\n");
    write(dir, "apps/web/src/routes/login/+page.svelte", "<h1>Mine too</h1>\n");
    const known = (entry: FileEntry) => (entry.tier === "owned" ? { ...entry, outHash: "" } : entry);
    const state = () => ({
      ...files(dir),
      lock: Object.fromEntries(Object.entries(readFilesLock(dir)!.files).map(([path, entry]) => [path, known(entry)])),
      manifest: read(dir, ".podokit/manifest.json"),
    });
    const before = state();
    add(dir, "admin-dashboard");
    expect(state()).toEqual(before);
  });
});

describe("podo remove and the packages of the module", () => {
  const kept = (dir: string, module = MAILER) =>
    Object.fromEntries(remove(dir, module).keptEntries.map(({ file, name, reason }) => [`${file} ${name}`, reason]));

  it("keeps one that the owner had before the module", () => {
    const dir = project();
    editPackage(dir, (pkg) => {
      pkg.dependencies[NODEMAILER] = "^10.2.1";
      pkg.scripts["auth:configure"] = "bun scripts/mine.ts";
    });
    const before = files(dir);
    add(dir, MAILER);
    expect(kept(dir)).toEqual({ [`${API} ${NODEMAILER}`]: "you had it before the module" });
    expect(files(dir)).toEqual(before);
  });

  it.each([["", "\n"], [", with Windows line endings", "\r\n"]])("keeps a line of .env.example that the owner had before the module%s", (_with, end) => {
    const dir = project();
    write(dir, ENV, `LOG_LEVEL=info\n\n${read(dir, ENV)}`.replaceAll("\n", end));
    const before = files(dir);
    add(dir, "logging");
    expect(kept(dir, "logging")).toEqual({});
    expect(files(dir)).toEqual(before);
  });

  it("does not take a package of another module for the owner's", () => {
    // Both declare cron-parser.
    const dir = project(["bullmq", "jobs-local"]);
    expect(kept(dir, "bullmq")).toEqual({});
    expect(apiPackage(dir).dependencies["cron-parser"]).toBeDefined();
    expect(kept(dir, "jobs-local")).toEqual({});
    expect(files(dir)).toEqual(files(project()));
  });

  it("keeps one that code of the owner uses, with its types", () => {
    const dir = project([MAILER]);
    write(dir, "apps/api/src/reports/send.ts", 'import { createTransport } from "nodemailer";\n');
    const reasons = kept(dir);
    expect(reasons).toEqual({
      [`${API} ${NODEMAILER}`]: "apps/api/src/reports/send.ts uses it",
      [`${API} ${TYPES}`]: "nodemailer stays",
    });
    expect(apiPackage(dir).dependencies[NODEMAILER]).toBe("^10.2.1");
    expect(apiPackage(dir).dependencies["@podosoft/podokit-auth"]).toBeUndefined();
    // The next update does not take the package for PodoKit's either.
    applyUpdate(dir, TEMPLATES);
    expect(apiPackage(dir).dependencies[NODEMAILER]).toBe("^10.2.1");
  });

  it("keeps one that an edited file of the module uses, and one that a script uses", () => {
    const dir = project([MAILER, "logging"]);
    write(dir, SERVICE, `${read(dir, SERVICE)}\n// mine\n`);
    editPackage(dir, (pkg) => {
      pkg.scripts["dev:pretty"] = "bun run dev | pino-pretty";
    });
    expect(kept(dir)).toMatchObject({ [`${API} ${NODEMAILER}`]: `${SERVICE} uses it` });
    expect(kept(dir, "logging")).toEqual({ [`${API} pino-pretty`]: 'the script "dev:pretty" uses it' });
  });

  it("does not count a script of the module that names the package", () => {
    const dir = project();
    const own = join(dir, "..", "modules");
    write(own, "widget/module.manifest.json", JSON.stringify({
      name: "widget",
      description: "test module",
      targetApp: "api",
      devDependencies: { "widget-cli": "^1.0.0" },
      scripts: { "widget:check": "widget-cli check" },
    }));
    const before = files(dir);
    addModule({ projectRoot: dir, module: "widget", modulesDir: own });
    expect(apiPackage(dir).devDependencies["widget-cli"]).toBe("^1.0.0");
    expect(removeModule({ projectRoot: dir, module: "widget", modulesDir: own }).keptEntries).toEqual([]);
    expect(files(dir)).toEqual(before);
  });

  it("does not count a generated file that names the package", () => {
    const dir = project();
    const config = "apps/api/src/core/api-contract.ts";
    expect(read(dir, config)).toContain('"bullmq"');
    add(dir, "bullmq");
    expect(kept(dir, "bullmq")).toEqual({});
  });

  it("keeps a version or a script that the owner changed", () => {
    const dir = project(["bullmq"]);
    editPackage(dir, (pkg) => {
      pkg.dependencies["cron-parser"] = "^5.0.0";
      pkg.scripts["start:worker"] = "bun dist/main-worker.js --quiet";
    });
    expect(kept(dir, "bullmq")).toEqual({
      [`${API} start:worker`]: 'it is "bun dist/main-worker.js --quiet", where the module has "bun dist/main-worker.js"',
      [`${API} cron-parser`]: 'it is "^5.0.0", where the module has "^5.10.7"',
    });
    expect(apiPackage(dir).dependencies["cron-parser"]).toBe("^5.0.0");
    expect(apiPackage(dir).scripts["dev:worker"]).toBeUndefined();
  });

  /** A project with the mailer of an older version, which needs no package of its own, and what the new one declares. */
  function projectWithOlderMailer() {
    const root = mkdtempSync(join(tmpdir(), "podokit-entries-"));
    created.push(root);
    const older = join(root, "templates");
    cpSync(TEMPLATES, older, { recursive: true });
    const manifest = join("modules", MAILER, "module.manifest.json");
    const { dependencies, devDependencies, env, ...rest } = JSON.parse(read(older, manifest)) as Record<string, unknown>;
    const version = (dependencies as Record<string, string>)[NODEMAILER]!;
    expect(devDependencies).toHaveProperty([TYPES]);
    const line = (env as string[]).at(-1)!;
    write(older, manifest, JSON.stringify(rest));

    const dir = join(root, "app");
    create({ name: "app", template: "fullstack", templatesDir: older, targetDir: dir });
    addModule({ projectRoot: dir, module: MAILER, modulesDir: join(older, "modules") });
    return { dir, older, version, line };
  }

  it.each([["", false], [" in a sorted list", true]])("keeps one that an update of the module declares and the owner had already%s", (_where, sorted) => {
    const { dir, older, version, line } = projectWithOlderMailer();
    addModule({ projectRoot: dir, module: "logging", modulesDir: join(older, "modules") });
    editPackage(dir, (pkg) => {
      pkg.dependencies[NODEMAILER] = version;
    });
    write(dir, ENV, `${read(dir, ENV)}${line}\n`);

    if (sorted) {
      editPackage(dir, (pkg) => {
        pkg.dependencies = Object.fromEntries(Object.entries(pkg.dependencies).sort(([a], [b]) => (a < b ? -1 : 1)));
      });
    }
    const names = Object.keys(apiPackage(dir).dependencies);

    const { merged, conflicts } = applyUpdate(dir, TEMPLATES, { oldTemplatesDir: older });
    expect([merged, conflicts]).toEqual([[API], []]);
    // The package is there once, where the owner had it, and the others stay in their order.
    expect(read(dir, API).split(`"${NODEMAILER}":`)).toHaveLength(2);
    expect(Object.keys(apiPackage(dir).dependencies).filter((name) => names.includes(name))).toEqual(names);
    const recorded = Object.fromEntries(readManifest(dir)!.modules.map((module) => [module.name, module.ownersBefore]));
    expect(recorded).toEqual({ [MAILER]: [`${ENV}: ${line}`, `${API}: dependencies.${NODEMAILER}`], logging: [] });
    expect(apiPackage(dir).devDependencies[TYPES]).toBeDefined();

    expect(kept(dir)).toEqual({ [`${API} ${NODEMAILER}`]: "you had it before the module" });
    expect(apiPackage(dir).devDependencies[TYPES]).toBeUndefined();
    expect(read(dir, ENV)).toContain(`${line}\n`);
  });

  it("keeps one that the owner had when package.json is what the update would write", () => {
    const { dir, older } = projectWithOlderMailer();
    const next = project([MAILER]);
    write(dir, API, read(next, API));
    const result = applyUpdate(dir, TEMPLATES, { oldTemplatesDir: older });
    expect([...result.written, ...result.merged, ...result.conflicts]).not.toContain(API);
    expect(readManifest(dir)!.modules[0]!.ownersBefore).toContain(`${API}: dependencies.${NODEMAILER}`);
    expect(kept(dir)).toMatchObject({
      [`${API} ${NODEMAILER}`]: "you had it before the module",
      [`${API} ${TYPES}`]: "you had it before the module",
    });
  });

  it("keeps one that the owner had already when the update cannot read package.json or .env.example", () => {
    const { dir, older, version, line } = projectWithOlderMailer();
    editPackage(dir, (pkg) => {
      pkg.dependencies[NODEMAILER] = version;
    });
    const pkg = read(dir, API);
    write(dir, API, `<<<<<<< current\n${pkg}`);
    const env = Buffer.concat([readFileSync(join(dir, ENV)), Buffer.from([0x23, 0xc7, 0xd1]), Buffer.from(`\n${line}\n`)]);
    writeFileSync(join(dir, ENV), env);

    const { kept: left } = applyUpdate(dir, TEMPLATES, { oldTemplatesDir: older });
    expect(left.map(({ path }) => path)).toEqual([API]);
    expect(read(dir, API)).toBe(`<<<<<<< current\n${pkg}`);
    expect(readFileSync(join(dir, ENV))).toEqual(env);
    expect(readManifest(dir)!.modules[0]!.ownersBefore).toEqual(
      expect.arrayContaining([`${ENV}: ${line}`, `${API}: dependencies.${NODEMAILER}`]),
    );
  });

  it("does not take a package that an update brings for the owner's", () => {
    const dir = project([MAILER]);
    const manifest = readManifest(dir)!;
    editPackage(dir, (pkg) => {
      pkg.scripts.mine = "true";
    });
    applyUpdate(dir, TEMPLATES, { oldTemplatesDir: TEMPLATES });
    expect(readManifest(dir)!.modules).toEqual(manifest.modules);
    expect(kept(dir)).toEqual({});
  });

  it("keeps all of a module that an earlier PodoKit added to an edited package.json", () => {
    const dir = project(["bullmq"]);
    forgetOwnersBefore(dir);
    editPackage(dir, (pkg) => {
      pkg.dependencies.zod = "^4.0.0";
    });
    const reasons = kept(dir, "bullmq");
    expect(Object.keys(reasons)).toEqual([`${API} bullmq`, `${API} ioredis`, `${API} cron-parser`]);
    expect(reasons[`${API} bullmq`]).toContain("not known whether you had it before");
    expect(apiPackage(dir).scripts["start:worker"]).toBeUndefined();

    const unedited = project(["bullmq"]);
    forgetOwnersBefore(unedited);
    expect(kept(unedited, "bullmq")).toEqual({});
  });
});
