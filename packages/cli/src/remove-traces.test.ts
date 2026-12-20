import { afterEach, describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { addModule, listModules } from "./add";
import { create } from "./create";
import { readManifest, walkFiles } from "./lockfile";
import { removeModule } from "./remove";

const REPO_ROOT = resolve(process.cwd(), "..", "..");
const TEMPLATES = join(REPO_ROOT, "templates");
const modulesDir = join(TEMPLATES, "modules");
const ENV = ".env.example";
const AGENTS = "AGENTS.md";

const created: string[] = [];
function project(modules: string[] = []): string {
  const root = mkdtempSync(join(tmpdir(), "podokit-traces-"));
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
const write = (dir: string, path: string, content: string): void => writeFileSync(join(dir, path), content);

/** Every file of the project, without PodoKit's own records. */
const files = (dir: string): Record<string, string> =>
  Object.fromEntries(walkFiles(dir).sort().map((path) => [path, read(dir, path)]));

describe("a project after podo add and podo remove", () => {
  it("is what it was, with the owner's text around that of every module", () => {
    const dir = project();
    const scope = join(dir, "node_modules/@podosoft");
    mkdirSync(scope, { recursive: true });
    for (const name of ["blog", "analytics"]) {
      symlinkSync(join(REPO_ROOT, `packages/podokit-module-${name}`), join(scope, `podokit-module-${name}`));
    }
    write(dir, ENV, `${read(dir, ENV)}\n# mine\nMINE=1\n`);
    write(dir, AGENTS, read(dir, AGENTS).replace("<!-- podokit:end:agents-modules -->", "### mine\n\n$&"));
    const before = files(dir);

    const names = listModules(modulesDir, dir).map((module) => module.name);
    expect(names).toContain("blog");
    for (const name of names) {
      if (!readManifest(dir)!.modules.some((module) => module.name === name)) add(dir, name);
    }
    const added = files(dir);
    expect(added[ENV]).not.toBe(before[ENV]);
    expect(added[AGENTS]).not.toBe(before[AGENTS]);
    write(dir, ENV, `${added[ENV]}\n# later\nLATER=1\n`);
    write(dir, AGENTS, `${added[AGENTS]}\nMore of mine.\n`);

    for (const { name } of readManifest(dir)!.modules.reverse()) remove(dir, name);
    expect(files(dir)).toEqual({
      ...before,
      [ENV]: `${before[ENV]}\n# later\nLATER=1\n`,
      [AGENTS]: `${before[AGENTS]}\nMore of mine.\n`,
    });
  }, 60_000);

  it("is the same as without the module when another one was added after it", () => {
    const dir = project(["logging", "sse"]);
    remove(dir, "logging");
    expect(files(dir)).toEqual(files(project(["sse"])));
  });

  it("has no final newline in .env.example when it had none", () => {
    const dir = project();
    write(dir, ENV, read(dir, ENV).trimEnd());
    const before = files(dir);
    add(dir, "logging");
    expect(read(dir, ENV)).toContain("\n\n# logging\nLOG_LEVEL=info");
    remove(dir, "logging");
    expect(files(dir)).toEqual(before);
  });

  it("keeps a line of the module that the owner changed, apart from the text above", () => {
    const dir = project();
    const before = read(dir, ENV);
    add(dir, "logging");
    write(dir, ENV, read(dir, ENV).replace("LOG_LEVEL=info", "LOG_LEVEL=debug"));
    remove(dir, "logging");
    expect(read(dir, ENV)).toBe(`${before}\nLOG_LEVEL=debug\n`);
  });
});
