import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import {
  chmodSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { SERVER_PROVIDER_SELECTIONS } from "@podosoft/podokit-runtime";
import { hashContent } from "@podosoft/podokit-template-engine";
import { addModule, type AddOptions } from "./add";
import { create } from "./create";
import { eject } from "./eject";
import { hashFile } from "./file-content";
import { readFilesLock, walkFiles, writeFilesLock } from "./lockfile";
import { asOneChange, describeUnfinished, insideProject, readProjectFile, removeProjectFile, writeProjectFile } from "./project-files";
import { applyProviderChange, PROVIDERS_SOURCE, providerSource } from "./provider";
import { removeModule } from "./remove";
import { restore } from "./template-files";
import { applyUpdate } from "./update";

const LOG = ".podokit/unfinished.log";
const ASIDE = ".podokit/unfinished-1.log";
const STATE_FILES = [".podokit/manifest.json", ".podokit/files.lock"];
const APP = "apps/api/src/app.ts";
const API = "apps/api/package.json";
const TYPES = "apps/web/src/app.d.ts";
const WIDGET = "apps/api/src/widget/widget.ts";
const CORE = "apps/api/src/core/parts/core.ts";
const EDIT = "\nexport type OwnersType = string;\n";

const roots: string[] = [];
let stderr: MockInstance;
beforeEach(() => {
  stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
});
afterEach(() => {
  stderr.mockRestore();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function write(dir: string, path: string, content: string | Buffer): void {
  mkdirSync(dirname(join(dir, path)), { recursive: true });
  writeFileSync(join(dir, path), content);
}
const read = (dir: string, path: string): string => readFileSync(join(dir, path), "utf8");
const json = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
const lines = (count: number, name: string): string =>
  Array.from({ length: count }, (_, index) => `export const ${name}${index} = ${index};\n`).join("");

/** A small template with modules, because the tests run each command once for every file it changes. */
function templates(root: string): string {
  const dir = join(root, "templates");
  const files: Record<string, string | Buffer> = {
    "package.json": json({ name: "{{projectName}}", private: true }),
    "AGENTS.md": "# Agents\n<!-- podokit:end:agents-modules -->\n",
    "dot-env.example": "PORT=5002\n",
    "dot-podokit/dev.json": json({ schemaVersion: 1, hostname: "{{devHostname}}", webSocketPaths: [], apiPaths: [] }),
    "apps/api/package.json": json({ name: "api", dependencies: { elysia: "^1.0.0" } }),
    [APP]: "// podokit:begin:imports\n// podokit:end:imports\nexport const app = [\n  // podokit:end:modules\n];\n",
    [PROVIDERS_SOURCE]: providerSource(SERVER_PROVIDER_SELECTIONS),
    "apps/web/package.json": json({ name: "web" }),
    [TYPES]: lines(8, "base"),
    "apps/web/src/old.ts": "export const old = true;\n",
  };
  for (const [path, content] of Object.entries(files)) write(join(dir, "fullstack"), path, content);

  const module = (name: string, manifest: object, moduleFiles: Record<string, string | Buffer> = {}): void => {
    write(dir, `modules/${name}/module.manifest.json`, json({ name, description: name, targetApp: "api", ...manifest }));
    for (const [path, content] of Object.entries(moduleFiles)) write(dir, `modules/${name}/files/${path}`, content);
  };
  module("core", {}, { [CORE]: "// podokit:begin:core\n// podokit:end:core\n", "apps/api/src/core/index.ts": "export {};\n" });
  module(
    "widget",
    {
      requires: ["core"],
      dependencies: { "widget-lib": "^1.0.0", "cron-parser": "^4.9.0" },
      packageOverlays: { web: { devDependencies: { "widget-ui": "^1.0.0" } } },
      env: ["# widget", "WIDGET=1"],
      apiPaths: ["/api/widget/upload"],
      ownedGlobs: ["apps/web/src/widget.css"],
      inject: [
        { file: APP, marker: "// podokit:end:imports", text: 'import { widget } from "./widget/widget";' },
        { file: APP, marker: "// podokit:end:modules", text: "widget," },
        // Wiring in a file of another new module: what is on disk then is not what that module ships.
        { file: CORE, marker: "// podokit:end:core", text: 'export * from "../../widget/widget";' },
        { file: "AGENTS.md", marker: "<!-- podokit:end:agents-modules -->", text: "### widget\n- A widget.\n" },
      ],
    },
    {
      [WIDGET]: lines(40, "widget"),
      [TYPES]: lines(8, "base").replace("base0 = 0", "base0 = 10"),
      "apps/web/src/widget.css": ".widget {}\n",
      "apps/web/static/widget.png": Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0xff, 0xfe, 0x80]),
    },
  );
  module(
    "cache-memory",
    { provides: { cache: "memory" }, managedGlobs: ["apps/api/src/cache-memory/**", TYPES] },
    { "apps/api/src/cache-memory/cache.ts": "export const cache = new Map();\n" },
  );
  return dir;
}

interface Fixture {
  root: string;
  dir: string;
  templatesDir: string;
  modulesDir: string;
}

/** A project in which the owner edited a managed file, and has a package and a line that the widget declares too. */
function fixture(): Fixture {
  const root = mkdtempSync(join(tmpdir(), "podokit-project-files-"));
  roots.push(root);
  const templatesDir = templates(root);
  const dir = join(root, "app");
  create({ name: "app", template: "fullstack", templatesDir, targetDir: dir });
  write(dir, TYPES, read(dir, TYPES) + EDIT);
  write(dir, API, json({ name: "api", dependencies: { elysia: "^1.0.0", "cron-parser": "^4.9.0" }, scripts: { mine: "true" } }));
  write(dir, ".env.example", "PORT=5002\nWIDGET=1\nMINE=1\n");
  write(dir, "apps/api/src/mine.ts", "export const mine = true;\n");
  return { root, dir, templatesDir, modulesDir: join(templatesDir, "modules") };
}

const add = ({ dir, modulesDir }: Fixture, module = "widget", options: Partial<AddOptions> = {}) =>
  addModule({ projectRoot: dir, module, modulesDir, ...options });
const remove = ({ dir, modulesDir }: Fixture, module = "widget") => removeModule({ projectRoot: dir, module, modulesDir });

/** Every file with its hash and permissions, and every folder, so that a leftover of any kind shows. */
function contents(dir: string): Record<string, string> {
  const entries = readdirSync(dir, { recursive: true, withFileTypes: true });
  return Object.fromEntries(
    entries
      .map((entry) => join(entry.parentPath, entry.name))
      .sort()
      .map((path) => [
        path.slice(dir.length + 1),
        statSync(path).isDirectory() ? "folder" : `${hashContent(readFileSync(path))} ${statSync(path).mode.toString(8)}`,
      ]),
  );
}

const fs = createRequire(import.meta.url)("node:fs") as Record<string, (...args: never[]) => unknown>;

/**
 * Runs a command that is killed at its nth change on the disk: from there on nothing
 * reaches it, taking back included. With `half`, the nth write leaves the first half.
 * Returns how many changes the command made when it was not killed.
 */
function killedAt(nth: number, half: boolean, command: () => unknown): number | "killed" {
  let count = 0;
  const changes: Record<string, (target: string) => boolean> = {
    writeFileSync: () => true,
    appendFileSync: () => true,
    chmodSync: () => true,
    rmSync: () => true,
    mkdirSync: (target) => !existsSync(target),
    rmdirSync: (target) => existsSync(target) && readdirSync(target).length === 0,
  };
  const real = Object.fromEntries(Object.keys(changes).map((name) => [name, fs[name]!]));
  for (const [name, isChange] of Object.entries(changes)) {
    fs[name] = ((target: string, ...rest: unknown[]) => {
      if (!isChange(target)) return real[name]!(...([target, ...rest] as never[]));
      count += 1;
      if (count < nth) return real[name]!(...([target, ...rest] as never[]));
      if (count === nth && half && name.endsWith("FileSync")) {
        const content = Buffer.from(rest[0] as string);
        real[name]!(...([target, content.subarray(0, content.length / 2), rest[1]] as never[]));
      }
      throw new Error("killed");
    }) as never;
  }
  syncBuiltinESMExports();
  try {
    command();
    return count;
  } catch (error) {
    expect((error as Error).message).toContain("killed");
    return "killed";
  } finally {
    Object.assign(fs, real);
    syncBuiltinESMExports();
  }
}

/** The log of a command that was killed in this state of the project. */
function writeLog(dir: string, changes: { path: string; before: string | null; after: string | null }[], pid = 0): void {
  const base64 = (content: string | null): string | null => content === null ? null : Buffer.from(content).toString("base64");
  const entries = changes.map(({ path, before, after }) => ({ path, before: base64(before), after: base64(after) }));
  const header = { command: "podo add core", pid, from: STATE_FILES.map((path) => hashFile(read(dir, path))) };
  write(dir, LOG, [header, ...entries].map((line) => `${JSON.stringify(line)}\n`).join(""));
}

/** A newer version of the templates: one file changed, one gone, and two new ones in new folders. */
function newerTemplates({ root, templatesDir }: Fixture): string {
  const next = join(root, "next");
  cpSync(templatesDir, next, { recursive: true });
  const template = join(next, "fullstack");
  write(template, TYPES, lines(8, "base").replace("base2 = 2", "base2 = 20"));
  write(template, APP, read(template, APP).replace("export const app", "export const application"));
  rmSync(join(template, "apps/web/src/old.ts"));
  write(template, "apps/web/src/new/deep/a.ts", "export const a = 1;\n");
  write(template, "apps/web/src/new/b.ts", "export const b = 1;\n");
  return next;
}

/**
 * The project as PodoKit 1.16.1 recorded it after an edit, in a working copy that Git
 * checked out with CRLF: the lock names the edited file as generated.
 */
function asOfOldLock({ dir }: Fixture): void {
  const lock = readFilesLock(dir)!;
  lock.schemaVersion = 4;
  lock.files[TYPES]!.outHash = hashContent(read(dir, TYPES));
  writeFilesLock(dir, lock);
  for (const path of walkFiles(dir).filter((path) => !path.endsWith(".png"))) {
    write(dir, path, read(dir, path).replaceAll("\n", "\r\n"));
  }
}

const commands: [name: string, prepare: (project: Fixture) => () => unknown, where?: string][] = [
  ["podo add widget", (project) => () => add(project)],
  ["podo add widget", (project) => {
    asOfOldLock(project);
    const fetchTemplates = () => ({ dir: project.templatesDir, cleanup: () => {} });
    return () => add(project, "widget", { fetchTemplates });
  }, "a project of 1.16.1 with CRLF"],
  ["podo update --apply", (project) => {
    asOfOldLock(project);
    const next = newerTemplates(project);
    return () => applyUpdate(project.dir, next, { oldTemplatesDir: project.templatesDir });
  }, "a project of 1.16.1 with CRLF"],
  ["podo remove widget", (project) => {
    add(project);
    write(project.dir, "apps/web/src/widget.css", ".widget { color: red }\n");
    chmodSync(join(project.dir, WIDGET), 0o755);
    return () => remove(project);
  }],
  ["podo provider set cache memory --apply", ({ dir, modulesDir }) => () =>
    applyProviderChange(dir, "cache", "memory", { modulesDir })],
  [`podo eject ${TYPES}`, ({ dir }) => () => eject(dir, [TYPES])],
  [`podo restore ${TYPES} apps/web/src/old.ts`, ({ dir, templatesDir }) => {
    eject(dir, [TYPES]);
    rmSync(join(dir, "apps/web/src/old.ts"));
    return () => restore(dir, templatesDir, [TYPES, "apps/web/src/old.ts"]);
  }],
  ["podo update --apply", (project) => {
    const next = newerTemplates(project);
    return () => applyUpdate(project.dir, next, { oldTemplatesDir: project.templatesDir });
  }],
];

describe("a command that is cut off", () => {
  it.each(commands.map(([name, prepare, where = "a new project"]) => ({ name, prepare, where })))(
    "$name in $where, killed at any change, can be run again as if nothing had happened", ({ name, prepare }) => {
    const project = fixture();
    const { dir, root } = project;
    const run = prepare(project);
    const before = contents(dir);
    cpSync(dir, join(root, "before"), { recursive: true });

    const total = killedAt(Infinity, false, run) as number;
    const after = contents(dir);
    expect(after).not.toEqual(before);
    expect(existsSync(join(dir, LOG))).toBe(false);
    expect(total).toBeGreaterThan(4);
    rmSync(dir, { recursive: true });
    cpSync(join(root, "before"), dir, { recursive: true });

    for (const half of [false, true]) {
      for (let nth = 1; nth < total; nth += 1) {
        expect(killedAt(nth, half, run)).toBe("killed");
        // Any command takes the changes back; this one makes none of its own.
        eject(dir, []);
        expect(contents(dir), `killed at change ${nth} of ${total}`).toEqual(before);
      }
    }
    // The last change deletes the log. Nothing else is missing then, so nothing is taken back.
    expect(killedAt(total, false, run)).toBe("killed");
    expect(describeUnfinished(dir)).toBe("");
    stderr.mockClear();
    eject(dir, []);
    expect(stderr.mock.calls.join("")).toBe(`${name} was cut off the last time, but it had made all of its changes. They stay.\n`);
    expect(contents(dir)).toEqual(after);
    rmSync(dir, { recursive: true });
    cpSync(join(root, "before"), dir, { recursive: true });

    expect(killedAt(total - 1, false, run)).toBe("killed");
    expect(describeUnfinished(dir)).toContain(`${name} did not finish, and this project holds a part of its changes.`);
    stderr.mockClear();
    run();
    expect(stderr.mock.calls.join("")).toBe(`${name} did not finish the last time. What it had changed was taken back.\n`);
    expect(contents(dir)).toEqual(after);
    expect(describeUnfinished(dir)).toBe("");
  });

  it("takes the rest back when taking back is killed too", () => {
    const project = fixture();
    const { dir } = project;
    const before = contents(dir);
    const other = fixture();
    const total = killedAt(Infinity, false, () => add(other)) as number;
    for (const half of [false, true]) {
      for (let nth = 1; ; nth += 1) {
        expect(killedAt(total - 4, true, () => add(project))).toBe("killed");
        const killed = killedAt(nth, half, () => eject(dir, [])) === "killed";
        eject(dir, []);
        expect(contents(dir), `taking back, killed at change ${nth}`).toEqual(before);
        if (!killed) break;
      }
    }
  });

  it("takes other line endings for no change of the owner", () => {
    const { dir } = fixture();
    for (const [disk, after] of [["a\r\nc\r\n", "a\nb\n"], ["a\r\nd\r\n", "a\r\nd\r\n"]] as const) {
      writeLog(dir, [{ path: "mine.txt", before: "a\nb\n", after: "a\nc\n" }]);
      write(dir, "mine.txt", disk);
      eject(dir, []);
      expect(read(dir, "mine.txt")).toBe(after);
    }
  });

  it("leaves what the owner changed after the kill, and adds the module around it", () => {
    const project = fixture();
    const { dir } = project;
    const other = fixture();
    const total = killedAt(Infinity, false, () => add(other)) as number;
    // All files are written, and neither the manifest nor the lock.
    expect(killedAt(total - 3, false, () => add(project))).toBe("killed");
    const mine = `${read(dir, WIDGET)}// mine\n`;
    write(dir, WIDGET, mine);
    write(dir, APP, `${read(dir, APP)}// mine too\n`);

    const result = add(project);
    expect(stderr.mock.calls.join("")).toContain("These files hold something else since, so they stay as they are:\n");
    expect(result.merged).toContain(WIDGET);
    expect(read(dir, WIDGET)).toBe(mine);
    // The record is what the module ships, so that the edit still counts as one.
    expect(readFilesLock(dir)?.files[WIDGET]).toEqual({ tier: "managed", outHash: hashContent(lines(40, "widget")) });
    expect(read(dir, APP)).toContain("// mine too\n");
    expect(read(dir, APP).match(/widget,/g)).toHaveLength(1);
  });

  it("leaves an edit made after the kill for podo provider set as well, whose preview sees no file of the owner", () => {
    const { dir, modulesDir } = fixture();
    const set = (project: string) => applyProviderChange(project, "cache", "memory", { modulesDir });
    const other = fixture();
    const total = killedAt(Infinity, false, () => set(other.dir)) as number;
    expect(killedAt(total, false, () => set(dir))).toBe("killed");
    const path = "apps/api/src/cache-memory/cache.ts";
    write(dir, path, `${read(dir, path)}// mine\n`);
    set(dir);
    expect(read(dir, path)).toContain("// mine\n");
    expect(read(dir, PROVIDERS_SOURCE)).toContain('cache: "memory"');
  });

  it("puts everything back at once when a file cannot be written", () => {
    const project = fixture();
    const { dir } = project;
    const folder = join(dir, "apps/web/src");
    const before = contents(dir);
    chmodSync(folder, 0o555);
    const path = join(folder, "widget.css");
    let message = "";
    try {
      // Root writes anywhere, so there a folder in the place of the file has to do.
      if (process.getuid?.() === 0) mkdirSync(path);
      add(project);
    } catch (error) {
      message = (error as Error).message;
    }
    chmodSync(folder, 0o755);
    if (process.getuid?.() === 0) rmSync(path, { recursive: true });
    expect(message).toContain(path);
    expect(message).toMatch(/^podo add widget stopped: /);
    expect(message).toMatch(/\nNothing was changed\.$/);
    expect(contents(dir)).toEqual(before);
    expect(add(project).module).toBe("widget");
  });

  it("does not take back the changes of a command that is still running", () => {
    const project = fixture();
    const { dir } = project;
    // The parent of the test process is alive as long as the test is.
    writeLog(dir, [{ path: APP, before: "before", after: read(dir, APP) }], process.ppid);
    const now = Date.now();
    let looks = 0;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now + 11_000 * looks++);
    expect(() => add(project)).toThrow(`podo add core (process ${process.ppid}) is writing to this project. Nothing was changed.`);
    clock.mockRestore();
    expect(describeUnfinished(dir)).toBe("");
    expect(read(dir, APP)).not.toBe("before");

    // After a restart of the machine, another process can have the number.
    const old = new Date(Date.now() - 5 * 60_000);
    utimesSync(join(dir, LOG), old, old);
    expect(describeUnfinished(dir)).toContain("podo add core did not finish");
    eject(dir, []);
    expect(read(dir, APP)).toBe("before");
  });

  it("waits for another command that is writing", () => {
    const project = fixture();
    const { dir } = project;
    const script = `setTimeout(() => require("node:fs").rmSync(${JSON.stringify(join(dir, LOG))}), 300)`;
    const other = spawn(process.execPath, ["-e", script], { stdio: "ignore" });
    writeLog(dir, [], other.pid);
    expect(add(project).module).toBe("widget");
    expect(stderr).not.toHaveBeenCalled();
    expect(existsSync(join(dir, LOG))).toBe(false);
  });

  it("starts over when another command changed the project after it was read", () => {
    const { dir } = fixture();
    let reads = 0;
    asOneChange(dir, "podo add widget", () => {
      reads += 1;
      const manifest = read(dir, ".podokit/manifest.json");
      if (reads === 1) writeFileSync(join(dir, ".podokit/manifest.json"), `${manifest}\n`);
      writeProjectFile(dir, "read.txt", manifest);
    });
    expect(reads).toBe(2);
    expect(read(dir, "read.txt")).toBe(read(dir, ".podokit/manifest.json"));
    expect(existsSync(join(dir, LOG))).toBe(false);
  });

  it("says what to do about a log that cannot be read", () => {
    const { dir } = fixture();
    write(dir, LOG, "{ broken\n");
    expect(() => eject(dir, [TYPES])).toThrow(`Cannot read ${LOG}: `);
    expect(() => eject(dir, [TYPES])).toThrow("Delete it to go on with the files as they are.");

    writeLog(dir, [{ path: "../a", before: null, after: null }]);
    expect(() => eject(dir, [TYPES])).toThrow(
      /^podo add core did not finish the last time, and what it had changed cannot be taken back: \.\.\/a leads outside/,
    );
  });
});

describe("the log of a killed command in another state of the project", () => {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
  const git = (dir: string, ...args: string[]): string =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], {
      cwd: dir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_SYSTEM: "/dev/null" },
    });
  const commit = (dir: string, name: string): void => {
    git(dir, "add", "-A");
    git(dir, "commit", "-q", "--allow-empty", "-m", name);
    git(dir, "branch", "-f", name);
  };
  const files = (dir: string): Record<string, string> =>
    Object.fromEntries(Object.entries(contents(dir)).filter(([path]) => !/^\.git(\/|$)|^\.podokit\/unfinished/.test(path)));

  interface History extends Fixture {
    run: () => unknown;
    /** How many changes the command makes. */
    total: number;
    /** The project with the finished command. */
    after: Record<string, string>;
  }

  /**
   * A project with the branches `old` and `older`, which have another manifest and lock, `before`,
   * where the command starts, `finished`, where somebody else ran it, and `later`, with one more module.
   */
  function history(prepare: (project: Fixture) => () => unknown): History {
    const project = fixture();
    const { dir } = project;
    write(dir, ".gitignore", "*.log\n");
    git(dir, "init", "-q", "-b", "work");
    commit(dir, "older");
    add(project, "core");
    commit(dir, "old");
    const run = prepare(project);
    write(dir, "notes.txt", "mine\n");
    commit(dir, "before");
    const total = killedAt(Infinity, false, run) as number;
    const after = files(dir);
    commit(dir, "finished");
    add(project, "cache-memory");
    commit(dir, "later");
    git(dir, "checkout", "-q", "-B", "work", "before");
    stderr.mockClear();
    return { ...project, run, total, after };
  }

  const changing: [name: string, prepare: (project: Fixture) => () => unknown][] = [
    ["podo add widget", (project) => () => add(project)],
    ["podo remove widget", (project) => {
      add(project);
      return () => remove(project);
    }],
    ["podo update --apply", (project) => {
      const next = newerTemplates(project);
      return () => applyUpdate(project.dir, next, { oldTemplatesDir: project.templatesDir });
    }],
  ];
  /** Early, in the middle, and the last two changes before the log goes: the manifest and the lock. */
  const points = (total: number): number[] => [5, Math.floor(total / 2), total - 2, total - 1];
  const each = changing.map(([name, prepare]) => ({ name, prepare }));

  it.each(each)("$name runs as usual after git took its half out, or away and back", ({ prepare }) => {
    const { dir, run, total, after } = history(prepare);
    const before = files(dir);
    for (const nth of points(total)) {
      expect(killedAt(nth, true, run)).toBe("killed");
      git(dir, "checkout", ".");
      git(dir, "clean", "-fdq");
      expect(describeUnfinished(dir)).toBe("");
      run();
      expect(files(dir), `taken out after ${nth}`).toEqual(after);
      git(dir, "add", "-A");
      git(dir, "reset", "-q", "--hard", "before");

      expect(killedAt(nth, true, run)).toBe("killed");
      git(dir, "stash", "-u");
      expect(files(dir)).toEqual(before);
      git(dir, "stash", "pop");
      run();
      expect(files(dir), `stashed after ${nth}`).toEqual(after);
      git(dir, "add", "-A");
      git(dir, "reset", "-q", "--hard", "before");
      expect(existsSync(join(dir, LOG))).toBe(false);
      expect(existsSync(join(dir, ASIDE))).toBe(false);
    }
  });

  it.each(each)("$name leaves the finished change that git brought", ({ name, prepare }) => {
    const { dir, run, total, after } = history(prepare);
    for (const state of ["finished", "later"]) {
      for (const nth of points(total)) {
        expect(killedAt(nth, true, run)).toBe("killed");
        git(dir, "reset", "-q", "--hard", state);
        const there = files(dir);
        expect(git(dir, "status", "--short")).toBe("");

        const isComplete = read(dir, LOG).endsWith('{"complete":true}\n');
        if (state === "finished" && isComplete) {
          // The log had it all already, and so has the project now.
          expect(describeUnfinished(dir)).toBe("");
          eject(dir, []);
          expect(stderr.mock.calls.join("")).toBe(`${name} was cut off the last time, but it had made all of its changes. They stay.\n`);
          stderr.mockClear();
          expect(files(dir), `${state} after ${nth}`).toEqual(there);
          expect(existsSync(join(dir, LOG))).toBe(false);
          git(dir, "reset", "-q", "--hard", "before");
          continue;
        }
        expect(describeUnfinished(dir)).toContain(`${name} did not finish the last time, and the project is in another state now: `);
        expect(() => eject(dir, [])).toThrow(/Nothing was changed or taken back\. These files are as that command left them:\n  - /);
        expect(files(dir), `${state} after ${nth}`).toEqual(there);
        // It is said once. The earlier content of the files is still there.
        expect(describeUnfinished(dir)).toBe("");
        eject(dir, []);
        expect(files(dir)).toEqual(there);
        expect(existsSync(join(dir, LOG))).toBe(false);
        rmSync(join(dir, ASIDE));
        git(dir, "reset", "-q", "--hard", "before");
      }
    }
    expect(after).not.toEqual(files(dir));
    expect(stderr).not.toHaveBeenCalled();
  });

  it.each(each)("$name that was complete but for its log is left as git has it", ({ name, prepare }) => {
    const { dir, run, total, after } = history(prepare);
    expect(killedAt(total, false, run)).toBe("killed");
    commit(dir, "mine");
    write(dir, "notes.txt", "more\n");
    expect(describeUnfinished(dir)).toBe("");
    eject(dir, []);
    expect(stderr.mock.calls.join("")).toBe(`${name} was cut off the last time, but it had made all of its changes. They stay.\n`);
    expect(files(dir)).toEqual({ ...after, "notes.txt": contents(dir)["notes.txt"] });
    expect(existsSync(join(dir, LOG))).toBe(false);
  });

  it.each(each)("$name changes nothing in an older state, and can be taken back where it was cut off", ({ name, prepare }) => {
    const { dir, run, total, after } = history(prepare);
    for (const nth of points(total)) {
      expect(killedAt(nth, true, run)).toBe("killed");
      git(dir, "stash", "-u");
      git(dir, "checkout", "-q", "older");
      const there = files(dir);
      const moved = `${name} did not finish the last time, and the project is in another state now: `;
      stderr.mockClear();
      if (name === "podo remove widget") {
        // Without the widget the wiring is as in the state before it, so that is named once.
        expect(() => eject(dir, [])).toThrow(`${moved}${STATE_FILES.join(" and ")} changed since`);
        eject(dir, []);
        expect(stderr).not.toHaveBeenCalled();
      } else {
        eject(dir, []);
        expect(stderr.mock.calls.join("")).toContain(moved);
        expect(stderr.mock.calls.join("")).toContain("None of the changes of that command are in it.");
      }
      expect(files(dir), `older after ${nth}`).toEqual(there);

      git(dir, "checkout", "-q", "work");
      git(dir, "stash", "pop");
      cpSync(join(dir, ASIDE), join(dir, LOG));
      rmSync(join(dir, ASIDE));
      run();
      expect(files(dir), `back after ${nth}`).toEqual(after);
      git(dir, "add", "-A");
      git(dir, "reset", "-q", "--hard", "before");
    }
  });

  it.each(STATE_FILES)("leaves every file when the owner changed %s, and takes them back when it is as it was", (path) => {
    const { dir, run, total, after } = history((project) => () => add(project));
    expect(killedAt(Math.floor(total / 2), false, run)).toBe("killed");
    const before = read(dir, path);
    write(dir, path, before.replace('"schemaVersion"', '"mine": true, "schemaVersion"'));
    const there = files(dir);
    let message = "";
    try {
      run();
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain(`podo add widget did not finish the last time, and the project is in another state now: ${path} changed since`);
    expect(message).toContain(`bring ${path} back as it was then`);
    expect(message).toContain(`rename ${ASIDE} to ${LOG}, and run podo add widget again.`);
    expect(files(dir)).toEqual(there);

    // Other line endings are no change.
    write(dir, path, before.replaceAll("\n", "\r\n"));
    cpSync(join(dir, ASIDE), join(dir, LOG));
    rmSync(join(dir, ASIDE));
    eject(dir, []);
    write(dir, path, before);
    expect(git(dir, "status", "--short")).toBe("");
    run();
    expect(files(dir)).toEqual(after);
  });

  it("takes a missing file for a part of the half only where the lock has it", () => {
    const project = fixture();
    const { dir } = project;
    add(project);
    for (const recorded of [true, false]) {
      writeLog(dir, [{ path: WIDGET, before: "widget\n", after: null }]);
      rmSync(join(dir, WIDGET), { force: true });
      const lock = readFilesLock(dir)!;
      if (!recorded) delete lock.files[WIDGET];
      lock.files["notes.txt"] = { tier: "owned", outHash: `${recorded}` };
      writeFilesLock(dir, lock);
      if (recorded) expect(() => eject(dir, [])).toThrow(`These files are as that command left them:\n  - ${WIDGET}\n`);
      else eject(dir, []);
    }
    expect(stderr.mock.calls.join("")).toContain("None of the changes of that command are in it.");
  });

  it("names at most ten files, and keeps the logs of two commands", () => {
    const { dir } = fixture();
    const names = Array.from({ length: 12 }, (_, index) => `new${index}.txt`);
    for (const [index, aside] of [ASIDE, ".podokit/unfinished-2.log"].entries()) {
      writeLog(dir, names.map((path) => ({ path, before: null, after: "x" })));
      for (const path of names) write(dir, path, "x");
      const manifest = read(dir, STATE_FILES[0]!);
      write(dir, STATE_FILES[0]!, `${manifest}\n`);
      expect(() => eject(dir, [])).toThrow(`  - new9.txt\n  and 2 more\n`);
      expect(existsSync(join(dir, aside)), `${index}`).toBe(true);
    }
  });
});

describe("a folder where PodoKit has a file", () => {
  const CSS = "apps/web/src/widget.css";
  const message = (path: string): string => `Cannot read ${path}: it is a folder here, and PodoKit has a file of that name. Move the folder`;

  it.each([
    ["a managed file", WIDGET, false],
    ["a file of the application", CSS, false],
    ["a file that the lock does not have", WIDGET, true],
  ])("is named by podo remove, which changes nothing: %s", (_name, path, unrecorded) => {
    const project = fixture();
    const { dir } = project;
    add(project);
    rmSync(join(dir, path));
    write(dir, `${path}/mine.ts`, "export const mine = true;\n");
    if (unrecorded) {
      const lock = readFilesLock(dir)!;
      delete lock.files[path];
      writeFilesLock(dir, lock);
    }
    const before = contents(dir);
    expect(() => remove(project)).toThrow(message(path));
    expect(contents(dir)).toEqual(before);
  });

  it.skipIf(process.getuid?.() === 0)("is told from a file that may not be read, which is named too", () => {
    const { dir } = fixture();
    chmodSync(join(dir, APP), 0o000);
    expect(() => readProjectFile(dir, APP)).toThrow(`Cannot read ${APP}: EACCES`);
  });

  it("is named by podo add and podo update as well", () => {
    const project = fixture();
    const { dir, templatesDir } = project;
    write(dir, `${WIDGET}/mine.ts`, "export const mine = true;\n");
    const before = contents(dir);
    expect(() => add(project)).toThrow(message(WIDGET));
    expect(contents(dir)).toEqual(before);

    rmSync(join(dir, APP));
    mkdirSync(join(dir, APP));
    const next = newerTemplates(project);
    expect(() => applyUpdate(dir, next, { oldTemplatesDir: templatesDir })).toThrow(message(APP));
  });
});

describe("a link that leads to no file, or another thing that is none", () => {
  it("is named and left as it is", () => {
    const project = fixture();
    const { dir, templatesDir, modulesDir } = project;
    symlinkSync("missing", join(dir, "apps/api/src/.#app.ts"));
    execFileSync("mkfifo", [join(dir, "apps/pipe")]);
    symlinkSync("itself", join(dir, "apps/itself"));
    symlinkSync("../..", join(dir, "apps/api/project"));
    const next = newerTemplates(project);
    const links = ["apps/api/project", "apps/api/src/.#app.ts", "apps/itself", "apps/pipe"];
    const before = walkFiles(dir);
    const commands: [string, () => unknown][] = [
      ["podo add widget", () => add(project)],
      ["podo provider set cache memory --apply", () => applyProviderChange(dir, "cache", "memory", { modulesDir })],
      ["podo remove widget", () => remove(project)],
      ["podo update --apply", () => applyUpdate(dir, next, { oldTemplatesDir: templatesDir })],
    ];
    for (const [name, run] of commands) {
      stderr.mockClear();
      run();
      const named = stderr.mock.calls.join("");
      expect(named).toContain(`${name} left these out. They are links that lead nowhere or in a circle, or no files at all:\n`);
      expect(named.match(/^ {2}- .*$/gm)!.sort()).toEqual(links.map((path) => `  - ${path}`));
    }
    expect(before.filter((path) => /pipe|#|itself|project/.test(path))).toEqual([]);
    expect(lstatSync(join(dir, "apps/api/src/.#app.ts")).isSymbolicLink()).toBe(true);
    expect(Object.keys(readFilesLock(dir)!.files).filter((path) => /pipe|#|itself|project/.test(path))).toEqual([]);
  });
});

describe("a project that cannot be read", () => {
  const BROKEN = "{ broken";
  const asFolder = (dir: string, path: string): void => {
    rmSync(join(dir, path));
    mkdirSync(join(dir, path));
  };
  const asText = (dir: string, path: string): void => write(dir, path, BROKEN);

  /** The message of a command that has to stop before its first change. */
  function refusal(dir: string, command: () => unknown): string {
    const before = contents(dir);
    let message = "";
    const changes = killedAt(Infinity, false, () => {
      try {
        command();
      } catch (error) {
        message = (error as Error).message;
      }
    });
    expect(changes).toBe(0);
    expect(contents(dir)).toEqual(before);
    return message;
  }

  it.each([
    ["package.json", asText],
    ["apps/api/package.json", asText],
    ["apps/web/package.json", asText],
    [".podokit/manifest.json", asText],
    [".podokit/files.lock", asText],
    [".env.example", asFolder],
    ["AGENTS.md", asFolder],
  ])("is left alone by podo add and podo remove, which name %s", (path, spoil) => {
    const project = fixture();
    const { dir, root } = project;
    cpSync(dir, join(root, "plain"), { recursive: true });
    add(project);
    spoil(dir, path);
    expect(refusal(dir, () => remove(project))).toContain(`Cannot read ${path}: `);

    const plain = { ...project, dir: join(root, "plain") };
    spoil(plain.dir, path);
    expect(refusal(plain.dir, () => add(plain))).toContain(`Cannot read ${path}: `);
  });

  it("is left alone by podo provider set, podo eject, and podo restore", () => {
    const { dir, modulesDir, templatesDir } = fixture();
    for (const path of [".podokit/manifest.json", ".podokit/files.lock"]) {
      const content = read(dir, path);
      asText(dir, path);
      const named = `Cannot read ${path}: `;
      expect(refusal(dir, () => eject(dir, [TYPES]))).toContain(named);
      expect(refusal(dir, () => restore(dir, templatesDir, [TYPES]))).toContain(named);
      expect(refusal(dir, () => applyProviderChange(dir, "cache", "memory", { modulesDir }))).toContain(named);
      write(dir, path, content);
    }
  });
});

describe("the path of a file that podo changes", () => {
  it.each(["", "..", "../a", "a/../../b", "a/../b", "/etc/a", "C:\\a", "..\\a", "\\a"])("is inside the project, and %j is refused", (path) => {
    const { dir } = fixture();
    expect(() => insideProject(dir, path)).toThrow("leads outside the project");
    expect(() => writeProjectFile(dir, path, "x")).toThrow("leads outside the project");
    expect(() => removeProjectFile(dir, path)).toThrow("leads outside the project");
  });

  it("may go through a link that stays inside the project, and no other", () => {
    const { dir, root } = fixture();
    const outside = join(root, "outside");
    write(outside, "kept.txt", "kept");
    symlinkSync(outside, join(dir, "shared"));
    symlinkSync(join(outside, "kept.txt"), join(dir, "file.txt"));
    symlinkSync(join(outside, "missing"), join(dir, "nowhere"));
    for (const path of ["shared/kept.txt", "shared/new/a.txt", "file.txt"]) {
      expect(() => writeProjectFile(dir, path, "x"), path).toThrow("leads outside the project");
    }
    expect(() => writeProjectFile(dir, "nowhere/a.txt", "x")).toThrow("leads through a link to nowhere");
    expect(() => writeProjectFile(dir, "nowhere", "x")).toThrow("leads through a link to nowhere");
    expect(() => removeProjectFile(dir, "shared/kept.txt")).toThrow("leads outside the project");
    expect(readdirSync(outside)).toEqual(["kept.txt"]);

    // Deleting the link leaves what it points to.
    removeProjectFile(dir, "file.txt");
    expect(lstatSync(join(dir, "file.txt"), { throwIfNoEntry: false })).toBeUndefined();
    expect(read(outside, "kept.txt")).toBe("kept");

    symlinkSync("apps/web", join(dir, "web"));
    writeProjectFile(dir, "web/inside.txt", "x");
    expect(read(dir, "apps/web/inside.txt")).toBe("x");
    // A project that is itself behind a link is not outside of itself.
    symlinkSync(dir, join(root, "link"));
    writeProjectFile(join(root, "link"), "b.txt", "x");
    expect(read(dir, "b.txt")).toBe("x");
  });

  it("is inside the project also in the lock, or podo update changes nothing", () => {
    const project = fixture();
    const { dir, root } = project;
    write(root, "outside.txt", "kept");
    const lock = readFilesLock(dir)!;
    lock.files["../outside.txt"] = { tier: "managed", outHash: hashContent("kept") };
    writeFilesLock(dir, lock);
    const before = contents(dir);
    const next = newerTemplates(project);
    expect(() => applyUpdate(dir, next, { oldTemplatesDir: project.templatesDir })).toThrow(
      "../outside.txt leads outside the project",
    );
    expect(read(root, "outside.txt")).toBe("kept");
    expect(contents(dir)).toEqual(before);
  });

  it.each([
    ["an app", { packageOverlays: { "../../outside": { dependencies: { a: "1.0.0" } } } }, {}],
    ["a file to wire", { inject: [{ file: "../outside/index.ts", marker: "// here", text: "wired();" }] }, {}],
    ["a file", {}, { "dot-./outside/new.ts": "export {};\n" }],
    ["a file below a folder that is a link", {}, { "linked/new.ts": "export {};\n" }],
  ])("is inside the project also for %s of a module, or podo add changes nothing", (_name, manifest, files) => {
    const project = fixture();
    const { dir, root, modulesDir } = project;
    write(root, "outside/package.json", json({ name: "outside" }));
    write(root, "outside/index.ts", "// here\n");
    symlinkSync(join(root, "outside"), join(dir, "linked"));
    write(modulesDir, "other/module.manifest.json", json({ name: "other", description: "", targetApp: "api", ...manifest }));
    for (const [path, content] of Object.entries(files)) write(modulesDir, `other/files/${path}`, content as string);
    const before = contents(root);
    expect(() => add(project, "other")).toThrow("leads outside the project");
    expect(contents(root)).toEqual(before);
  });
});
