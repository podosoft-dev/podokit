import { afterEach, describe, expect, it } from "vitest";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { addModule } from "./add";
import { create } from "./create";
import { editableText, hashFile, keepLineEndings, utf8Text } from "./file-content";
import { computeDrift, readFilesLock, readManifest, walkFiles, writeFilesLock, writeManifest } from "./lockfile";
import { applyProviderChange } from "./provider";
import { removeModule } from "./remove";
import { restore, templateDiff } from "./template-files";
import { applyUpdate, previewUpdate } from "./update";

const TEMPLATES = resolve(process.cwd(), "..", "..", "templates");
const MODULES = join(TEMPLATES, "modules");
const MAIN = "apps/api/src/main.ts";
const SERVE = "apps/api/src/core/serve.ts";
const ENV = ".env.example";

const created: string[] = [];
function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "podokit-file-content-"));
  created.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

const bytes = (dir: string, path: string): Buffer => readFileSync(join(dir, path));
const read = (dir: string, path: string): string => bytes(dir, path).toString("utf8");
const crlf = (text: string): string => text.replaceAll("\r\n", "\n").replaceAll("\n", "\r\n");

function project(modules: string[] = []): string {
  const dir = join(tmp(), "app");
  create({ name: "app", template: "fullstack", templatesDir: TEMPLATES, targetDir: dir });
  for (const module of modules) addModule({ projectRoot: dir, module, modulesDir: MODULES });
  return dir;
}

/** What Git does to a working copy with core.autocrlf=true. */
function checkOutWithCrlf(dir: string): void {
  for (const path of walkFiles(dir)) {
    const text = utf8Text(bytes(dir, path));
    if (text !== null) writeFileSync(join(dir, path), crlf(text));
  }
}

/** Files that are text and have a line that ends with a line feed only. */
function withLineFeed(dir: string): string[] {
  return walkFiles(dir).filter((path) => /(^|[^\r])\n/.test(utf8Text(bytes(dir, path)) ?? ""));
}

function nextTemplates(change: (template: string) => void): string {
  const dir = join(tmp(), "next");
  cpSync(TEMPLATES, dir, { recursive: true });
  change(join(dir, "fullstack"));
  return dir;
}

describe("a project with Windows line endings", () => {
  it("has no edits, and the lock and the manifest can be read", () => {
    const dir = project();
    checkOutWithCrlf(dir);
    expect(computeDrift(dir)).toEqual({ drifted: [], missing: [] });
    expect(templateDiff(dir, TEMPLATES, [MAIN]).files).toMatchObject([{ path: MAIN, status: "same" }]);
  });

  it("gets the files of the next version with its own line endings, and no others change", () => {
    const dir = project();
    checkOutWithCrlf(dir);
    writeFileSync(join(dir, MAIN), `${read(dir, MAIN)}// the owner's edit\r\n`);
    const before = Object.fromEntries(walkFiles(dir).map((path) => [path, read(dir, path)]));
    const next = nextTemplates((template) => {
      for (const path of [MAIN, SERVE]) writeFileSync(join(template, path), `// new\n${read(template, path)}`);
    });

    const result = applyUpdate(dir, next, { oldTemplatesDir: TEMPLATES });
    expect([result.written, result.merged, result.conflicts, result.kept]).toEqual([[SERVE], [MAIN], [], []]);
    expect(read(dir, SERVE)).toBe(`// new\r\n${before[SERVE]}`);
    expect(read(dir, MAIN)).toBe(`// new\r\n${before[MAIN]}`);
    const changed = Object.keys(before).filter((path) => read(dir, path) !== before[path]);
    expect(changed.filter((path) => !path.startsWith(".podokit/")).sort()).toEqual([SERVE, MAIN].sort());
    expect(withLineFeed(dir)).toEqual([]);
  });

  it("is the same after podo add and podo remove of a module that replaces files", () => {
    const dir = project();
    checkOutWithCrlf(dir);
    const before = Object.fromEntries(walkFiles(dir).map((path) => [path, read(dir, path)]));
    const files = walkFiles(dir);

    addModule({ projectRoot: dir, module: "admin-dashboard", modulesDir: MODULES });
    expect(withLineFeed(dir).filter((path) => files.includes(path))).toEqual([]);
    expect(computeDrift(dir).drifted).toEqual([]);
    const { modules } = readManifest(dir)!;
    for (const { name } of [...modules].reverse()) removeModule({ projectRoot: dir, module: name, modulesDir: MODULES });

    for (const [path, content] of Object.entries(before)) {
      // The modules leave their owned globs and the lock's records behind.
      if (!path.startsWith(".podokit/")) expect(read(dir, path), path).toBe(content);
    }
  });

  it("keeps its line endings in files that podo provider set and podo restore write", () => {
    const dir = project();
    checkOutWithCrlf(dir);
    applyProviderChange(dir, "database", "sqlite", { modulesDir: MODULES });
    expect(withLineFeed(dir)).toEqual([]);

    const original = read(dir, MAIN);
    writeFileSync(join(dir, MAIN), `${original}// the owner's edit\r\n`);
    const [difference] = templateDiff(dir, TEMPLATES, [MAIN]).files;
    expect(difference!.diff.split("\n").filter((line) => /^[+-](?![+-])/.test(line))).toEqual(["+// the owner's edit"]);
    restore(dir, TEMPLATES, [MAIN]);
    expect(read(dir, MAIN)).toBe(original);
  });

  it("is found unedited under a lock of PodoKit 1.16.1 too", () => {
    const dir = project(["logging"]);
    checkOutWithCrlf(dir);
    writeFilesLock(dir, { ...readFilesLock(dir)!, schemaVersion: 4 });
    writeManifest(dir, { ...readManifest(dir)!, podokitVersion: "1.0.0" });
    const next = nextTemplates((template) => writeFileSync(join(template, SERVE), `// new\n${read(template, SERVE)}`));
    const fetchTemplates = () => ({ dir: TEMPLATES, cleanup: () => {} });
    const { plan, falseRecords } = previewUpdate(dir, next, { fetchTemplates });
    expect(falseRecords).toEqual({ edited: [], own: [] });
    expect(plan.changes.filter(({ action }) => action !== "up-to-date" && action !== "skip")).toMatchObject([
      { path: SERVE, action: "update" },
    ]);
    expect(removeModule({ projectRoot: dir, module: "logging", modulesDir: MODULES }).keptEdited).toEqual([]);
  });
});

describe("a file with bytes that are not UTF-8 text", () => {
  /** Puts a Latin-1 "é" at the end of a file. */
  function appendLatin1(dir: string, path: string): Buffer {
    const content = Buffer.concat([bytes(dir, path), Buffer.from("# caf"), Buffer.from([0xe9]), Buffer.from("\n")]);
    writeFileSync(join(dir, path), content);
    return content;
  }

  it("is kept and named by podo update, and stays to be merged", () => {
    const dir = project();
    const edited = appendLatin1(dir, SERVE);
    const next = nextTemplates((template) => writeFileSync(join(template, SERVE), `// new\n${read(template, SERVE)}`));
    const { outHash } = readFilesLock(dir)!.files[SERVE]!;

    const { plan } = previewUpdate(dir, next, { oldTemplatesDir: TEMPLATES });
    const note = expect.stringContaining("it is not UTF-8 text, so nothing was merged and your version stays") as string;
    expect(plan.changes.find(({ path }) => path === SERVE)).toMatchObject({ action: "keep", note });
    const result = applyUpdate(dir, next, { oldTemplatesDir: TEMPLATES });
    expect(result.kept).toEqual([{ path: SERVE, reason: note }]);
    expect(bytes(dir, SERVE).equals(edited)).toBe(true);
    expect(readFilesLock(dir)!.files[SERVE]!.outHash).toBe(outHash);
  });

  it("stops podo add before it writes when the module changes a part of the file", () => {
    const dir = project();
    const edited = appendLatin1(dir, ENV);
    expect(() => addModule({ projectRoot: dir, module: "mailer", modulesDir: MODULES })).toThrow(
      `${ENV} holds bytes that are not UTF-8 text`,
    );
    expect(bytes(dir, ENV).equals(edited)).toBe(true);
    expect(readManifest(dir)!.modules).toEqual([]);
  });

  it("stops podo remove before it removes anything", () => {
    const dir = project(["mailer"]);
    const edited = appendLatin1(dir, ENV);
    const before = walkFiles(dir);
    expect(() => removeModule({ projectRoot: dir, module: "mailer", modulesDir: MODULES })).toThrow(
      `${ENV} holds bytes that are not UTF-8 text`,
    );
    expect(walkFiles(dir)).toEqual(before);
    expect(bytes(dir, ENV).equals(edited)).toBe(true);
  });

  it("is written as it is when it is the template's", () => {
    const dir = project();
    const image = Buffer.from([0x89, 0x50, 0x0d, 0x0a, 0x1a, 0x0a, 0xff, 0xfe]);
    const next = nextTemplates((template) => writeFileSync(join(template, "apps/web/static/new.png"), image));
    applyUpdate(dir, next, { oldTemplatesDir: TEMPLATES });
    expect(bytes(dir, "apps/web/static/new.png").equals(image)).toBe(true);
  });
});

describe("the helpers", () => {
  it("compares text without its line endings, and other bytes as they are", () => {
    expect(hashFile("a\r\nb\r\n")).toBe(hashFile(Buffer.from("a\nb\n")));
    expect(hashFile(Buffer.from([0xff, 0x0d, 0x0a]))).not.toBe(hashFile(Buffer.from([0xff, 0x0a])));
    expect(hashFile("a\rb")).not.toBe(hashFile("a\nb"));
  });

  it("writes the line endings that most lines have, and does not touch a file that says the same", () => {
    expect(keepLineEndings("a\nb\n", Buffer.from("x\r\ny\r\nz\n"))).toBe("a\r\nb\r\n");
    expect(keepLineEndings("a\r\nb\n", Buffer.from("x\ny\r\nz\n"))).toBe("a\nb\n");
    const mixed = Buffer.from("x\ny\r\n");
    expect(keepLineEndings("x\ny\n", mixed)).toBe(mixed);
    const binary = Buffer.from([0, 0x0d, 0x0a]);
    expect(keepLineEndings(binary, Buffer.from("x\ny\n"))).toBe(binary);
  });

  it("keeps a byte order mark, and refuses to change a part of other bytes", () => {
    expect(editableText("a.txt", Buffer.from("\ufeffa\r\n"))).toBe("\ufeffa\n");
    expect(() => editableText("a.txt", Buffer.from([0xe9]))).toThrow("a.txt holds bytes that are not UTF-8 text");
  });
});
