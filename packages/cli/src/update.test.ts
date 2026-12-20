import { describe, it, expect, afterEach } from "vitest";
import { hashContent } from "@podosoft/podokit-template-engine";
import {
  mkdtempSync,
  rmSync,
  writeFileSync,
  readFileSync,
  existsSync,
  cpSync,
  mkdirSync,
  renameSync,
  readdirSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { create } from "./create";
import { addModule } from "./add";
import { assembleProject } from "./assemble";
import { eject } from "./eject";
import { removeModule } from "./remove";
import {
  planUpdate,
  applyUpdate,
  compareVersions,
  describeRetiredDeploymentKeys,
  predictMerges,
  previewUpdate,
  publishedTemplates,
  retiredDeploymentKeys,
  summarize,
  targetProject,
  type PreviousTemplates,
} from "./update";
import { templateDiff } from "./template-files";
import { BUN_VERSION } from "./toolchain";
import {
  computeDrift,
  computeFilesLock,
  DEFAULT_MANAGED_OVERRIDES,
  readFilesLock,
  readManifest,
  writeFilesLock,
  writeManifest,
} from "./lockfile";

const REPO_TEMPLATES = resolve(process.cwd(), "..", "..", "templates");
const ADMIN_DASHBOARD_MANAGED_ROUTE_LOADERS = [
  "apps/web/src/routes/(app)/+layout.server.ts",
  "apps/web/src/routes/(admin)/+layout.server.ts",
  "apps/web/src/routes/(admin)/admin/account/+page.server.ts",
  "apps/web/src/routes/(admin)/admin/audit/+page.server.ts",
  "apps/web/src/routes/(admin)/admin/organizations/+page.server.ts",
  "apps/web/src/routes/(admin)/admin/sessions/+page.server.ts",
  "apps/web/src/routes/(admin)/admin/settings/+page.server.ts",
  "apps/web/src/routes/(admin)/admin/users/+page.server.ts",
  "apps/web/src/routes/(auth)/login/+page.server.ts",
  "apps/web/src/routes/(auth)/signup/+page.server.ts",
  "apps/web/src/routes/account/+page.server.ts",
  "apps/web/src/routes/setup-2fa/+page.server.ts",
];

function unreachableRegistry(): PreviousTemplates {
  throw new Error("registry unreachable");
}

const created: string[] = [];
function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "podokit-update-"));
  created.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("assembleProject", () => {
  it("matches what create+add write to disk (app.module wiring)", () => {
    const onDisk = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: REPO_TEMPLATES, targetDir: onDisk });
    addModule({ projectRoot: onDisk, module: "auth", modulesDir: join(REPO_TEMPLATES, "modules") });

    const tree = assembleProject({
      templatesDir: REPO_TEMPLATES,
      template: "fullstack",
      answers: { projectName: "app", packageManager: "npm" },
      modules: ["auth"],
    });

    const diskAppModule = readFileSync(join(onDisk, "apps/api/src/app.ts"), "utf8");
    expect(String(tree.get("apps/api/src/app.ts")?.content)).toBe(diskAppModule);
  });
});

describe("applyUpdate toolchain", () => {
  it("records the Bun release the updated templates pin", () => {
    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: REPO_TEMPLATES, targetDir: dir });
    const manifest = readManifest(dir)!;
    writeManifest(dir, {
      ...manifest,
      answers: { ...manifest.answers, runtimeVersion: "1.4.0" },
      toolchain: { ...manifest.toolchain, runtimeVersion: "1.4.0" },
    });
    applyUpdate(dir, REPO_TEMPLATES);
    const updated = readManifest(dir);
    expect(updated?.toolchain).toEqual({ runtime: "bun", runtimeVersion: BUN_VERSION, packageManager: "bun" });
    expect(updated?.answers.runtimeVersion).toBe(BUN_VERSION);
  });
});

describe("a managed file that the owner deleted", () => {
  it("is written again and named, until the owner ejects it first", () => {
    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: REPO_TEMPLATES, targetDir: dir });
    const path = "apps/api/Dockerfile";
    rmSync(join(dir, path));
    const change = previewUpdate(dir, REPO_TEMPLATES).plan.changes.find((entry) => entry.path === path)!;
    expect(change.action).toBe("add");
    expect(change.note).toMatch(/^you deleted or moved it, /);

    expect(applyUpdate(dir, REPO_TEMPLATES).writtenAgain).toEqual([path]);
    expect(applyUpdate(dir, REPO_TEMPLATES).writtenAgain).toEqual([]);
    eject(dir, [path]);
    rmSync(join(dir, path));
    expect(applyUpdate(dir, REPO_TEMPLATES)).toMatchObject({ written: [], writtenAgain: [] });
    expect(existsSync(join(dir, path))).toBe(false);
  });
});

describe("planUpdate (dry-run)", () => {
  it("reports everything up to date for a same-version project", () => {
    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: REPO_TEMPLATES, targetDir: dir });
    const plan = planUpdate(dir, REPO_TEMPLATES);
    const counts = summarize(plan);
    expect(counts.update).toBe(0);
    expect(counts.conflict).toBe(0);
    expect(counts["up-to-date"]).toBeGreaterThan(0);
  });

  it("keeps a user-edited managed file whose template did not change", () => {
    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: REPO_TEMPLATES, targetDir: dir });
    // edit a managed file
    const mainPath = join(dir, "apps/api/src/main.ts");
    writeFileSync(mainPath, readFileSync(mainPath, "utf8") + "\n// my edit\n");

    const plan = planUpdate(dir, REPO_TEMPLATES);
    const change = plan.changes.find((c) => c.path === "apps/api/src/main.ts");
    expect(change?.action).toBe("keep");
  });

  it("never reports owned files as changes to write", () => {
    const dir = join(tmp(), "app");
    create({ name: "app", template: "todo", templatesDir: REPO_TEMPLATES, targetDir: dir });
    // edit an owned (route) file
    const page = join(dir, "apps/web/src/routes/+page.svelte");
    writeFileSync(page, "<h1>changed</h1>");
    const plan = planUpdate(dir, REPO_TEMPLATES);
    const change = plan.changes.find((c) => c.path === "apps/web/src/routes/+page.svelte");
    expect(change?.action).toBe("skip");
  });

  it("does not restore an explicitly ejected route loader after it is relocated", () => {
    const dir = join(tmp(), "app");
    create({
      name: "app",
      template: "fullstack",
      templatesDir: REPO_TEMPLATES,
      targetDir: dir,
    });
    addModule({
      projectRoot: dir,
      module: "admin-dashboard",
      modulesDir: join(REPO_TEMPLATES, "modules"),
    });

    const originalLoader = "apps/web/src/routes/account/+page.server.ts";
    const originalPage = "apps/web/src/routes/account/+page.svelte";
    const relocatedDir = "apps/web/src/routes/(shell)/account";
    const relocatedLoader = `${relocatedDir}/+page.server.ts`;
    const relocatedPage = `${relocatedDir}/+page.svelte`;
    expect(eject(dir, [originalLoader]).ejected).toEqual([originalLoader]);
    mkdirSync(join(dir, relocatedDir), { recursive: true });
    renameSync(join(dir, originalLoader), join(dir, relocatedLoader));
    renameSync(join(dir, originalPage), join(dir, relocatedPage));

    const plan = planUpdate(dir, REPO_TEMPLATES);
    expect(plan.changes.find((change) => change.path === originalLoader)).toMatchObject({
      action: "skip",
      tier: "owned",
      note: "explicitly owned — missing or relocated; not restored",
    });

    const result = applyUpdate(dir, REPO_TEMPLATES);
    expect(result.written).not.toContain(originalLoader);
    expect(existsSync(join(dir, originalLoader))).toBe(false);
    expect(existsSync(join(dir, relocatedLoader))).toBe(true);
    expect(existsSync(join(dir, relocatedPage))).toBe(true);
    expect(planUpdate(dir, REPO_TEMPLATES).changes.find(
      (change) => change.path === originalLoader,
    )?.action).toBe("skip");
  });

  it("adopts an optional Playwright project extension as owned", () => {
    const dir = join(tmp(), "app");
    create({
      name: "app",
      template: "fullstack",
      templatesDir: REPO_TEMPLATES,
      targetDir: dir,
    });
    const extension = "tests/playwright.projects.cjs";
    const content = 'module.exports = [{ name: "mobile" }];\n';
    writeFileSync(join(dir, extension), content);

    const result = applyUpdate(dir, REPO_TEMPLATES);
    expect(result.written).not.toContain(extension);
    expect(readFileSync(join(dir, extension), "utf8")).toBe(content);
    expect(readFilesLock(dir)?.files[extension]?.tier).toBe("owned");
    expect(planUpdate(dir, REPO_TEMPLATES).changes.find(
      (change) => change.path === extension,
    )?.action).toBe("skip");
  });
});

describe("external module updates", () => {
  it("replays an installed package module and records its applied version", () => {
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: REPO_TEMPLATES, targetDir: project });
    const packageDir = join(project, "node_modules/@podosoft/podokit-module-blog");
    const rootPackagePath = join(project, "package.json");
    const rootPackage = JSON.parse(readFileSync(rootPackagePath, "utf8")) as {
      devDependencies?: Record<string, string>;
    };
    rootPackage.devDependencies = {
      ...rootPackage.devDependencies,
      "@podosoft/podokit-module-blog": "^0.1.0",
    };
    writeFileSync(rootPackagePath, `${JSON.stringify(rootPackage, null, 2)}\n`);
    const fileRel = "apps/api/src/blog/external.ts";
    mkdirSync(join(packageDir, "files/apps/api/src/blog"), { recursive: true });
    writeFileSync(
      join(packageDir, "package.json"),
      JSON.stringify({ name: "@podosoft/podokit-module-blog", version: "0.1.0" }),
    );
    writeFileSync(
      join(packageDir, "module.manifest.json"),
      JSON.stringify({ manifestVersion: 1, name: "blog", description: "test", targetApp: "api" }),
    );
    writeFileSync(join(packageDir, "files", fileRel), "export const version = 1;\n");

    addModule({ projectRoot: project, module: "blog", modulesDir: join(REPO_TEMPLATES, "modules") });
    const before = JSON.parse(readFileSync(join(project, ".podokit/manifest.json"), "utf8")) as {
      modules: { name: string; packageName?: string; moduleVersion?: string }[];
    };
    expect(before.modules.find((module) => module.name === "blog")).toMatchObject({
      packageName: "@podosoft/podokit-module-blog",
      moduleVersion: "0.1.0",
    });

    writeFileSync(
      join(packageDir, "package.json"),
      JSON.stringify({ name: "@podosoft/podokit-module-blog", version: "0.2.0" }),
    );
    writeFileSync(join(packageDir, "files", fileRel), "export const version = 2;\n");

    const plan = planUpdate(project, REPO_TEMPLATES);
    expect(plan.changes.find((change) => change.path === fileRel)?.action).toBe("update");
    expect(plan.changes.find((change) => change.path === "package.json")?.action).toBe("up-to-date");
    applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: REPO_TEMPLATES });
    expect(readFileSync(join(project, fileRel), "utf8")).toContain("version = 2");
    const after = JSON.parse(readFileSync(join(project, ".podokit/manifest.json"), "utf8")) as {
      modules: { name: string; moduleVersion?: string }[];
    };
    expect(after.modules.find((module) => module.name === "blog")?.moduleVersion).toBe("0.2.0");
  });

  it("keeps the root package.json clean when the package manager sorts external modules", () => {
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: REPO_TEMPLATES, targetDir: project });
    const rootPackagePath = join(project, "package.json");
    const install = (name: string): void => {
      const packageName = `@podosoft/podokit-module-${name}`;
      const packageDir = join(project, "node_modules", packageName);
      mkdirSync(join(packageDir, "files"), { recursive: true });
      writeFileSync(join(packageDir, "package.json"), JSON.stringify({ name: packageName, version: "1.1.1" }));
      writeFileSync(
        join(packageDir, "module.manifest.json"),
        JSON.stringify({ manifestVersion: 1, name, description: "test", targetApp: "api" }),
      );
      // Like `bun add -d`, which writes the section sorted by name.
      const rootPackage = JSON.parse(readFileSync(rootPackagePath, "utf8")) as {
        devDependencies?: Record<string, string>;
      };
      const devDependencies = { ...rootPackage.devDependencies, [packageName]: "1.1.1" };
      rootPackage.devDependencies = Object.fromEntries(
        Object.entries(devDependencies).sort(([a], [b]) => a.localeCompare(b)),
      );
      writeFileSync(rootPackagePath, `${JSON.stringify(rootPackage, null, 2)}\n`);
      addModule({ projectRoot: project, module: name, modulesDir: join(REPO_TEMPLATES, "modules") });
    };
    install("blog");
    install("analytics");
    expect(Object.keys(JSON.parse(readFileSync(rootPackagePath, "utf8")).devDependencies)).toEqual([
      "@podosoft/podokit-module-analytics",
      "@podosoft/podokit-module-blog",
    ]);

    expect(planUpdate(project, REPO_TEMPLATES).changes.find((change) => change.path === "package.json")?.action)
      .toBe("up-to-date");
    applyUpdate(project, REPO_TEMPLATES);
    expect(computeDrift(project).drifted).not.toContain("package.json");
  });

  it("refuses to apply an older installed external module than the project applied", () => {
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: REPO_TEMPLATES, targetDir: project });
    const packageDir = join(project, "node_modules/@podosoft/podokit-module-blog");
    const fileRel = "apps/api/src/blog/external.ts";
    const publish = (version: string): void => {
      mkdirSync(join(packageDir, "files/apps/api/src/blog"), { recursive: true });
      writeFileSync(
        join(packageDir, "package.json"),
        JSON.stringify({ name: "@podosoft/podokit-module-blog", version }),
      );
      writeFileSync(
        join(packageDir, "module.manifest.json"),
        JSON.stringify({ manifestVersion: 1, name: "blog", description: "test", targetApp: "api" }),
      );
      writeFileSync(join(packageDir, "files", fileRel), `export const version = "${version}";\n`);
    };
    publish("1.2.0");
    addModule({ projectRoot: project, module: "blog", modulesDir: join(REPO_TEMPLATES, "modules") });
    publish("1.1.9");
    const manifestBefore = readFileSync(join(project, ".podokit/manifest.json"), "utf8");

    const plan = planUpdate(project, REPO_TEMPLATES);
    expect(plan.moduleDowngrades).toEqual([
      { name: "blog", packageName: "@podosoft/podokit-module-blog", recorded: "1.2.0", installed: "1.1.9" },
    ]);
    expect(() => applyUpdate(project, REPO_TEMPLATES)).toThrow(
      "@podosoft/podokit-module-blog 1.1.9 is installed; the project applied 1.2.0",
    );
    expect(readFileSync(join(project, fileRel), "utf8")).toContain('"1.2.0"');
    expect(readFileSync(join(project, ".podokit/manifest.json"), "utf8")).toBe(manifestBefore);

    publish("1.10.0");
    expect(planUpdate(project, REPO_TEMPLATES).moduleDowngrades).toEqual([]);
  });

  it("asks for bun install when an external module's package is not installed", () => {
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: REPO_TEMPLATES, targetDir: project });
    const packageDir = join(project, "node_modules/@podosoft/podokit-module-blog");
    mkdirSync(packageDir, { recursive: true });
    writeFileSync(
      join(packageDir, "package.json"),
      JSON.stringify({ name: "@podosoft/podokit-module-blog", version: "0.1.0" }),
    );
    writeFileSync(
      join(packageDir, "module.manifest.json"),
      JSON.stringify({ manifestVersion: 1, name: "blog", description: "test", targetApp: "api" }),
    );
    addModule({ projectRoot: project, module: "blog", modulesDir: join(REPO_TEMPLATES, "modules") });
    const modulesDir = join(REPO_TEMPLATES, "modules");

    // A fresh clone or git worktree has no node_modules until it installs.
    rmSync(join(project, "node_modules"), { recursive: true, force: true });
    const noNodeModules =
      'Module "blog" comes from @podosoft/podokit-module-blog, but this project has no node_modules, ' +
      "as in a fresh clone or git worktree. Run bun install, then run this podo command again.";
    expect(() => planUpdate(project, REPO_TEMPLATES)).toThrow(noNodeModules);
    expect(() => applyUpdate(project, REPO_TEMPLATES)).toThrow(noNodeModules);
    expect(() => templateDiff(project, REPO_TEMPLATES, ["apps/api/src/main.ts"])).toThrow(noNodeModules);
    expect(() => removeModule({ projectRoot: project, module: "blog", modulesDir })).toThrow(noNodeModules);

    mkdirSync(join(project, "node_modules"));
    expect(() => planUpdate(project, REPO_TEMPLATES)).toThrow(
      'Module "blog" comes from @podosoft/podokit-module-blog, which is not installed. ' +
        "Run bun install, then run this podo command again.",
    );
  });

  it("orders module versions by semantic version", () => {
    expect(compareVersions("1.10.0", "1.9.0")).toBeGreaterThan(0);
    expect(compareVersions("1.1.1", "1.1.1")).toBe(0);
    expect(compareVersions("2.0.0-beta.2", "2.0.0")).toBeLessThan(0);
    expect(compareVersions("2.0.0-beta.10", "2.0.0-beta.2")).toBeGreaterThan(0);
    expect(compareVersions("0.9.0", "1.0.0")).toBeLessThan(0);
  });

  it("replays the recorded external module version for the merge base", () => {
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: REPO_TEMPLATES, targetDir: project });
    const packageDir = join(project, "node_modules/@podosoft/podokit-module-blog");
    mkdirSync(packageDir, { recursive: true });
    writeFileSync(
      join(packageDir, "package.json"),
      JSON.stringify({ name: "@podosoft/podokit-module-blog", version: "0.1.0" }),
    );
    writeFileSync(
      join(packageDir, "module.manifest.json"),
      JSON.stringify({ manifestVersion: 1, name: "blog", description: "test", targetApp: "api" }),
    );
    addModule({ projectRoot: project, module: "blog", modulesDir: join(REPO_TEMPLATES, "modules") });

    const mainPath = join(project, "apps/api/src/main.ts");
    writeFileSync(mainPath, `// application edit\n${readFileSync(mainPath, "utf8")}`);
    writeFileSync(
      join(packageDir, "package.json"),
      JSON.stringify({ name: "@podosoft/podokit-module-blog", version: "0.2.0" }),
    );
    // The template changes too, so the edit needs a 3-way merge.
    const newTemplates = join(tmp(), "new-templates");
    cpSync(REPO_TEMPLATES, newTemplates, { recursive: true });
    const templateMain = join(newTemplates, "fullstack/apps/api/src/main.ts");
    writeFileSync(templateMain, `${readFileSync(templateMain, "utf8")}\n// upstream footer\n`);

    const previousRoot = join(tmp(), "previous-modules");
    const previousPackageDir = join(previousRoot, "node_modules/@podosoft/podokit-module-blog");
    mkdirSync(previousPackageDir, { recursive: true });
    writeFileSync(join(previousRoot, "package.json"), JSON.stringify({ name: "previous-modules", private: true }));
    writeFileSync(
      join(previousPackageDir, "package.json"),
      JSON.stringify({ name: "@podosoft/podokit-module-blog", version: "0.1.0" }),
    );
    writeFileSync(
      join(previousPackageDir, "module.manifest.json"),
      JSON.stringify({ manifestVersion: 1, name: "blog", description: "test", targetApp: "api" }),
    );

    const result = applyUpdate(project, newTemplates, {
      oldTemplatesDir: REPO_TEMPLATES,
      oldExternalModulesRoot: previousRoot,
    });
    expect(result.merged).toContain("apps/api/src/main.ts");
    expect(readFileSync(mainPath, "utf8")).toContain("// application edit");
    expect(readFileSync(mainPath, "utf8")).toContain("// upstream footer");
    const manifest = JSON.parse(readFileSync(join(project, ".podokit/manifest.json"), "utf8")) as {
      modules: { name: string; moduleVersion?: string }[];
    };
    expect(manifest.modules.find((module) => module.name === "blog")?.moduleVersion).toBe("0.2.0");
  });
});

describe("applyUpdate", () => {
  // Build an "old" template set (a copy) and change a second copy to get a real
  // version delta. Never change the repository's templates: test files run in
  // parallel, and another file reading them mid-change fails.
  function oldTemplatesCopy(): string {
    const dir = join(tmp(), "old-templates");
    mkdirSync(dir, { recursive: true });
    cpSync(REPO_TEMPLATES, dir, { recursive: true });
    return dir;
  }
  function newTemplatesCopy(): string {
    const dir = join(tmp(), "new-templates");
    mkdirSync(dir, { recursive: true });
    cpSync(REPO_TEMPLATES, dir, { recursive: true });
    return dir;
  }

  // Projects generated before PodoKit's own skills were managed recorded no
  // default managed overrides, so every skill was owned.
  function withoutDefaultManagedOverrides(dir: string): void {
    const manifest = readManifest(dir)!;
    const managedOverrides = (manifest.managedOverrides ?? []).filter(
      (glob) => !DEFAULT_MANAGED_OVERRIDES.includes(glob),
    );
    writeManifest(dir, { ...manifest, managedOverrides });
    const lock = readFilesLock(dir)!;
    for (const [path, entry] of Object.entries(computeFilesLock(dir, manifest.ownedGlobs, managedOverrides).files)) {
      const previous = lock.files[path];
      if (!previous) continue;
      previous.tier = entry.tier;
      // As podo create records an owned file.
      if (entry.tier === "owned") previous.templateHash ??= previous.outHash;
    }
    writeFilesLock(dir, lock);
  }

  function legacyAdminTemplatesCopy(): string {
    const templates = oldTemplatesCopy();
    const moduleRoot = join(templates, "modules/admin-dashboard");
    const filesRoot = join(moduleRoot, "files");
    const routesRoot = join(filesRoot, "apps/web/src/routes");
    const componentsRoot = join(filesRoot, "apps/web/src/lib/components");

    mkdirSync(join(routesRoot, "(app)"), { recursive: true });
    renameSync(join(routesRoot, "(admin)/+layout.svelte"), join(routesRoot, "(app)/+layout.svelte"));
    renameSync(join(routesRoot, "(admin)/admin"), join(routesRoot, "(app)/admin"));
    rmSync(join(routesRoot, "(admin)/+layout.server.ts"));
    rmSync(join(routesRoot, "(admin)"), { recursive: true });
    renameSync(
      join(componentsRoot, "admin-sidebar.svelte"),
      join(componentsRoot, "app-sidebar.svelte"),
    );

    const legacyLayoutPath = join(routesRoot, "(app)/+layout.svelte");
    writeFileSync(
      legacyLayoutPath,
      readFileSync(legacyLayoutPath, "utf8")
        .replaceAll("AdminSidebar", "AppSidebar")
        .replace("admin-sidebar.svelte", "app-sidebar.svelte"),
    );

    const manifestPath = join(moduleRoot, "module.manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      manifestVersion?: number;
      managedOverrides: string[];
      migrations?: unknown[];
    };
    manifest.manifestVersion = 1;
    delete manifest.migrations;
    manifest.managedOverrides = manifest.managedOverrides
      .filter((path) => path !== "apps/web/src/routes/(admin)/+layout.server.ts")
      .map((path) => path.replace("routes/(admin)/admin/", "routes/(app)/admin/"));
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    return templates;
  }

  it("gives an existing app the image extension file its updated Dockerfile runs", () => {
    const oldTemplates = oldTemplatesCopy();
    const extension = "apps/api/image.extensions.sh";
    rmSync(join(oldTemplates, "fullstack", extension));
    const dockerfile = join(oldTemplates, "fullstack/apps/api/Dockerfile");
    writeFileSync(
      dockerfile,
      readFileSync(dockerfile, "utf8")
        .split("\n")
        .filter((line) => !line.includes("image.extensions.sh"))
        .join("\n"),
    );
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: project });
    expect(existsSync(join(project, extension))).toBe(false);

    const result = applyUpdate(project, REPO_TEMPLATES);
    expect(result.written).toEqual(expect.arrayContaining([extension, "apps/api/Dockerfile"]));
    expect(readFileSync(join(project, "apps/api/Dockerfile"), "utf8")).toContain(
      "COPY apps/api/image.extensions.sh /tmp/podokit/image.extensions.sh",
    );
    expect(readFilesLock(project)?.files[extension]?.tier).toBe("owned");

    // The application's packages survive the next update.
    writeFileSync(join(project, extension), "#!/bin/sh\nset -eu\napk add --no-cache poppler-utils\n");
    expect(planUpdate(project, REPO_TEMPLATES).changes.find((change) => change.path === extension)?.action).toBe("skip");
  });

  it("adds newly introduced owned template and module seeds once", () => {
    const oldTemplates = oldTemplatesCopy();
    const extension = "apps/api/src/app.extensions.ts";
    const settingsComponent =
      "apps/web/src/routes/(admin)/admin/settings/general-settings.svelte";
    rmSync(join(oldTemplates, "fullstack", extension));
    rmSync(join(oldTemplates, "modules/admin-dashboard/files", settingsComponent));

    const project = join(tmp(), "app");
    create({
      name: "app",
      template: "fullstack",
      templatesDir: oldTemplates,
      targetDir: project,
    });
    addModule({
      projectRoot: project,
      module: "admin-dashboard",
      modulesDir: join(oldTemplates, "modules"),
    });

    expect(existsSync(join(project, extension))).toBe(false);
    expect(existsSync(join(project, settingsComponent))).toBe(false);
    const plan = planUpdate(project, REPO_TEMPLATES);
    expect(plan.changes.find((change) => change.path === extension)).toMatchObject({
      action: "add",
      tier: "owned",
    });
    expect(plan.changes.find((change) => change.path === settingsComponent)).toMatchObject({
      action: "add",
      tier: "owned",
    });

    const result = applyUpdate(project, REPO_TEMPLATES);
    expect(result.written).toEqual(expect.arrayContaining([extension, settingsComponent]));
    expect(readFilesLock(project)?.files[extension]?.tier).toBe("owned");
    expect(readFilesLock(project)?.files[settingsComponent]?.tier).toBe("owned");

    writeFileSync(join(project, extension), "// application extension\n");
    rmSync(join(project, settingsComponent));
    const repeat = planUpdate(project, REPO_TEMPLATES);
    expect(repeat.changes.find((change) => change.path === extension)?.action).toBe("skip");
    expect(repeat.changes.find((change) => change.path === settingsComponent)?.action).toBe(
      "skip",
    );
  });

  it("gives an existing app the design guide, skill and check without touching owned files", () => {
    const oldTemplates = oldTemplatesCopy();
    const added = [
      "docs/DESIGN.md",
      ".claude/skills/podokit-design/SKILL.md",
      ".agents/skills/podokit-design/SKILL.md",
      "apps/web/src/lib/design/design-rules.ts",
      "apps/web/src/lib/design/design-rules.test.ts",
    ];
    const config = "apps/web/design-rules.json";
    // Template paths spell dotfiles as `dot-<name>`.
    for (const path of [...added, config]) {
      rmSync(join(oldTemplates, "fullstack", path.replace(/^\.(claude|agents)\//, "dot-$1/")));
    }
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: project });
    for (const path of [...added, config]) expect(existsSync(join(project, path)), path).toBe(false);
    const agents = join(project, "AGENTS.md");
    writeFileSync(agents, "# My own agent guidance\n");

    const plan = planUpdate(project, REPO_TEMPLATES);
    for (const path of added) {
      expect(plan.changes.find((change) => change.path === path), path).toMatchObject({
        action: "add",
        tier: "managed",
      });
    }
    expect(plan.changes.find((change) => change.path === "docs/DESIGN.md")?.note).toContain("adopt");
    expect(plan.changes.find((change) => change.path === config)).toMatchObject({
      action: "add",
      tier: "owned",
    });

    applyUpdate(project, REPO_TEMPLATES);
    for (const path of [...added, config]) expect(existsSync(join(project, path)), path).toBe(true);
    expect(readFileSync(agents, "utf8")).toBe("# My own agent guidance\n");
    expect(readFilesLock(project)?.files[config]?.tier).toBe("owned");
  });

  it("keeps the back-to-home link in an app whose owned admin layout predates the header link", () => {
    const oldTemplates = oldTemplatesCopy();
    const layoutPath = "apps/web/src/routes/(admin)/+layout.svelte";
    const sidebarPath = "apps/web/src/lib/components/admin-sidebar.svelte";
    // The layout of an earlier version: no header link, the sidebar keeps its own.
    const oldLayout = join(oldTemplates, "modules/admin-dashboard/files", layoutPath);
    writeFileSync(
      oldLayout,
      readFileSync(oldLayout, "utf8")
        .replace(/\s*<Button[^>]*data-testid="admin-back-to-app"[\s\S]*?<\/Button>/, "")
        .replace(" backLink={false}", ""),
    );
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: project });
    addModule({ projectRoot: project, module: "admin-dashboard", modulesDir: join(oldTemplates, "modules") });
    const before = readFileSync(join(project, layoutPath), "utf8");
    expect(before).not.toContain("admin-back-to-app");

    applyUpdate(project, REPO_TEMPLATES);

    // The owned layout is untouched, so it still relies on the sidebar…
    const layout = readFileSync(join(project, layoutPath), "utf8");
    expect(layout).toBe(before);
    expect(layout).not.toContain("backLink={false}");
    // …and the updated managed sidebar still draws the link unless told not to.
    const sidebar = readFileSync(join(project, sidebarPath), "utf8");
    expect(sidebar).toMatch(/backLink = true/);
    expect(sidebar).toMatch(/\{#if backLink\}[\s\S]*data-testid="admin-back-to-app"[\s\S]*\{\/if\}/);
    // The layout PodoKit generates now draws it in the header and turns the sidebar's off.
    const fresh = readFileSync(join(REPO_TEMPLATES, "modules/admin-dashboard/files", layoutPath), "utf8");
    expect(fresh).toContain('data-testid="admin-back-to-app"');
    expect(fresh).toContain("backLink={false}");
  });

  function legacyAdminProject(): string {
    const templates = legacyAdminTemplatesCopy();
    const project = join(tmp(), "legacy-admin-app");
    create({
      name: "legacy-admin-app",
      template: "fullstack",
      templatesDir: templates,
      targetDir: project,
    });
    addModule({
      projectRoot: project,
      module: "admin-dashboard",
      modulesDir: join(templates, "modules"),
    });
    return project;
  }

  it("moves the admin shell while preserving the product route group", () => {
    const project = legacyAdminProject();
    const oldAdminRoot = join(project, "apps/web/src/routes/(app)/admin");
    const oldLayout = join(project, "apps/web/src/routes/(app)/+layout.svelte");
    mkdirSync(join(oldAdminRoot, "reports"), { recursive: true });
    writeFileSync(join(oldAdminRoot, "reports/+page.svelte"), "<h1>Custom admin report</h1>\n");
    mkdirSync(join(project, "apps/web/src/routes/(app)/dashboard"), { recursive: true });
    writeFileSync(
      join(project, "apps/web/src/routes/(app)/dashboard/+page.svelte"),
      "<h1>Product dashboard</h1>\n",
    );
    writeFileSync(oldLayout, `${readFileSync(oldLayout, "utf8")}\n<!-- local shell edit -->\n`);

    const plan = planUpdate(project, REPO_TEMPLATES);
    expect(
      plan.changes.find(
        (change) =>
          change.fromPath === "apps/web/src/routes/(app)/admin/reports/+page.svelte",
      ),
    ).toMatchObject({
      action: "move",
      path: "apps/web/src/routes/(admin)/admin/reports/+page.svelte",
    });
    expect(
      plan.changes.some(
        (change) => change.fromPath === "apps/web/src/routes/(app)/dashboard/+page.svelte",
      ),
    ).toBe(false);

    const result = applyUpdate(project, REPO_TEMPLATES);
    expect(result.conflicts).toEqual([]);
    expect(result.moved).toContainEqual({
      from: "apps/web/src/routes/(app)/admin/reports/+page.svelte",
      to: "apps/web/src/routes/(admin)/admin/reports/+page.svelte",
    });
    expect(existsSync(join(project, "apps/web/src/routes/(app)/+layout.server.ts"))).toBe(true);
    expect(existsSync(join(project, "apps/web/src/routes/(app)/+layout.svelte"))).toBe(false);
    expect(existsSync(join(project, "apps/web/src/routes/(app)/accept-invitation"))).toBe(true);
    expect(existsSync(join(project, "apps/web/src/routes/(app)/dashboard/+page.svelte"))).toBe(true);
    expect(
      readFileSync(join(project, "apps/web/src/routes/(admin)/+layout.svelte"), "utf8"),
    ).toContain("local shell edit");
    expect(
      readFileSync(join(project, "apps/web/src/routes/(admin)/+layout.svelte"), "utf8"),
    ).toContain('AdminSidebar from "#lib/components/admin-sidebar.svelte"');
    expect(
      readFileSync(
        join(project, "apps/web/src/routes/(admin)/admin/reports/+page.svelte"),
        "utf8",
      ),
    ).toContain("Custom admin report");
    expect(existsSync(join(project, "apps/web/src/lib/components/admin-sidebar.svelte"))).toBe(
      true,
    );
    expect(existsSync(join(project, "apps/web/src/lib/components/app-sidebar.svelte"))).toBe(
      false,
    );

    const manifest = JSON.parse(
      readFileSync(join(project, ".podokit/manifest.json"), "utf8"),
    ) as {
      schemaVersion: number;
      modules: { name: string; appliedMigrations?: string[] }[];
      managedOverrides: string[];
    };
    expect(manifest.schemaVersion).toBe(4);
    expect(readFilesLock(project)?.schemaVersion).toBe(5);
    expect(
      manifest.modules.find((module) => module.name === "admin-dashboard")
        ?.appliedMigrations,
    ).toContain("admin-route-group");
    expect(manifest.managedOverrides).toContain(
      "apps/web/src/routes/(admin)/admin/users/+page.server.ts",
    );
    expect(manifest.managedOverrides).not.toContain(
      "apps/web/src/routes/(app)/admin/users/+page.server.ts",
    );
    expect(summarize(planUpdate(project, REPO_TEMPLATES)).move).toBe(0);
  });

  it("moves files with their Windows line endings, edited or not", () => {
    const project = legacyAdminProject();
    const APP = "apps/web/src/routes/(app)";
    const ADMIN = "apps/web/src/routes/(admin)";
    const crlf = (path: string, edit = ""): void => {
      const text = `${readFileSync(join(project, path), "utf8")}${edit}`;
      writeFileSync(join(project, path), text.replaceAll("\n", "\r\n"));
    };
    crlf(`${APP}/+layout.svelte`, "\n<!-- local shell edit -->\n");
    crlf(`${APP}/admin/users/+page.svelte`);

    applyUpdate(project, REPO_TEMPLATES);
    const layout = readFileSync(join(project, ADMIN, "+layout.svelte"), "utf8");
    expect(layout).toContain("local shell edit");
    expect(layout).toContain("AdminSidebar");
    const users = readFileSync(join(project, ADMIN, "admin/users/+page.svelte"), "utf8");
    for (const text of [layout, users]) expect(text).not.toMatch(/[^\r]\n/);
  });

  it("keeps the edit in a file that moves when an older lock names it as generated", () => {
    const templates = legacyAdminTemplatesCopy();
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: templates, targetDir: project });
    addModule({ projectRoot: project, module: "admin-dashboard", modulesDir: join(templates, "modules") });
    const layout = "apps/web/src/routes/(app)/+layout.svelte";
    writeFileSync(join(project, layout), `${readFileSync(join(project, layout), "utf8")}\n<!-- local shell edit -->\n`);
    const lock = readFilesLock(project)!;
    lock.files[layout] = { tier: "managed", outHash: hashContent(readFileSync(join(project, layout))) };
    writeFilesLock(project, { ...lock, schemaVersion: 4 });

    // Only the files that the migration moves, so that nothing else asks for the check.
    const onlyPaths = ["apps/web/src/routes/(admin)/admin/**"];
    applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: templates, onlyPaths });
    expect(readFileSync(join(project, "apps/web/src/routes/(admin)/+layout.svelte"), "utf8")).toContain("local shell edit");
  });

  it("aborts the admin route migration when a destination exists", () => {
    const project = legacyAdminProject();
    const collision = join(project, "apps/web/src/routes/(admin)/admin/users/+page.svelte");
    mkdirSync(join(collision, ".."), { recursive: true });
    writeFileSync(collision, "<h1>Existing destination</h1>\n");

    const plan = planUpdate(project, REPO_TEMPLATES);
    expect(plan.changes.some((change) => change.action === "conflict")).toBe(true);
    expect(() => applyUpdate(project, REPO_TEMPLATES)).toThrow(
      /destination already exists/,
    );
    expect(
      existsSync(join(project, "apps/web/src/routes/(app)/admin/users/+page.svelte")),
    ).toBe(true);
    expect(readFileSync(collision, "utf8")).toContain("Existing destination");
  });

  it("requires external modules to adopt a migrated route prefix first", () => {
    const project = legacyAdminProject();
    const packageRoot = join(
      project,
      "node_modules/@podosoft/podokit-module-legacy-admin",
    );
    const oldExtension = "apps/web/src/routes/(app)/admin/extension/+page.svelte";
    mkdirSync(join(packageRoot, "files", oldExtension, ".."), { recursive: true });
    writeFileSync(
      join(packageRoot, "package.json"),
      JSON.stringify({
        name: "@podosoft/podokit-module-legacy-admin",
        version: "0.1.0",
      }),
    );
    writeFileSync(
      join(packageRoot, "module.manifest.json"),
      JSON.stringify({
        manifestVersion: 1,
        name: "legacy-admin",
        description: "Legacy admin extension",
        targetApp: "web",
      }),
    );
    writeFileSync(join(packageRoot, "files", oldExtension), "<h1>Extension</h1>\n");
    addModule({
      projectRoot: project,
      module: "@podosoft/podokit-module-legacy-admin",
      modulesDir: join(REPO_TEMPLATES, "modules"),
    });

    const blocked = planUpdate(project, REPO_TEMPLATES);
    expect(
      blocked.changes.find(
        (change) =>
          change.action === "conflict" &&
          change.note.includes("upgrade external modules before updating"),
      ),
    ).toBeDefined();
    expect(() => applyUpdate(project, REPO_TEMPLATES)).toThrow(
      /upgrade external modules before updating/,
    );
    expect(existsSync(join(project, oldExtension))).toBe(true);

    const newExtension = oldExtension.replace(
      "routes/(app)/admin/",
      "routes/(admin)/admin/",
    );
    mkdirSync(join(packageRoot, "files", newExtension, ".."), { recursive: true });
    renameSync(
      join(packageRoot, "files", oldExtension),
      join(packageRoot, "files", newExtension),
    );
    rmSync(join(packageRoot, "files/apps/web/src/routes/(app)"), {
      recursive: true,
    });

    const result = applyUpdate(project, REPO_TEMPLATES);
    expect(result.moved).toContainEqual({
      from: oldExtension,
      to: newExtension,
    });
    expect(existsSync(join(project, newExtension))).toBe(true);
    expect(existsSync(join(project, oldExtension))).toBe(false);
  });

  it("promotes newly declared module-owned paths during update", () => {
    const oldTemplates = oldTemplatesCopy();
    const newTemplates = oldTemplatesCopy();
    const newManifestPath = join(newTemplates, "modules/admin-dashboard/module.manifest.json");
    const newManifest = JSON.parse(readFileSync(newManifestPath, "utf8")) as { ownedGlobs?: string[] };
    const ownedFile = "apps/api/src/site-settings/site-settings.service.ts";
    newManifest.ownedGlobs = [...(newManifest.ownedGlobs ?? []), ownedFile];
    writeFileSync(newManifestPath, `${JSON.stringify(newManifest, null, 2)}\n`);

    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: dir });
    addModule({ projectRoot: dir, module: "admin-dashboard", modulesDir: join(oldTemplates, "modules") });

    expect(readFilesLock(dir)?.files[ownedFile]?.tier).toBe("managed");
    expect(planUpdate(dir, newTemplates).changes.find((change) => change.path === ownedFile)?.action).toBe("skip");

    applyUpdate(dir, newTemplates);
    expect(readFilesLock(dir)?.files[ownedFile]?.tier).toBe("owned");
    const manifest = JSON.parse(readFileSync(join(dir, ".podokit/manifest.json"), "utf8")) as {
      ownedGlobs: string[];
    };
    expect(manifest.ownedGlobs).toContain(ownedFile);
  });

  it("adds module requirements introduced by target templates", () => {
    const oldTemplates = oldTemplatesCopy();
    const newTemplates = oldTemplatesCopy();
    const featureFile = "apps/api/src/update-feature.ts";
    const dependencyFile = "apps/api/src/update-dependency.ts";

    for (const templates of [oldTemplates, newTemplates]) {
      const featureRoot = join(templates, "modules/update-feature");
      const dependencyRoot = join(templates, "modules/update-dependency");
      mkdirSync(join(featureRoot, "files/apps/api/src"), { recursive: true });
      mkdirSync(join(dependencyRoot, "files/apps/api/src"), { recursive: true });
      writeFileSync(
        join(featureRoot, "module.manifest.json"),
        `${JSON.stringify({
          name: "update-feature",
          description: "Update feature",
          targetApp: "api",
        }, null, 2)}\n`,
      );
      writeFileSync(
        join(dependencyRoot, "module.manifest.json"),
        `${JSON.stringify({
          name: "update-dependency",
          description: "Update dependency",
          targetApp: "api",
        }, null, 2)}\n`,
      );
      writeFileSync(
        join(featureRoot, "files", featureFile),
        'export { updateDependency } from "./update-dependency";\n',
      );
      writeFileSync(
        join(dependencyRoot, "files", dependencyFile),
        "export const updateDependency = true;\n",
      );
    }

    const targetManifestPath = join(
      newTemplates,
      "modules/update-feature/module.manifest.json",
    );
    const targetManifest = JSON.parse(
      readFileSync(targetManifestPath, "utf8"),
    ) as Record<string, unknown>;
    targetManifest.requires = ["update-dependency"];
    writeFileSync(targetManifestPath, `${JSON.stringify(targetManifest, null, 2)}\n`);

    const project = join(tmp(), "app");
    create({
      name: "app",
      template: "fullstack",
      templatesDir: oldTemplates,
      targetDir: project,
    });
    addModule({
      projectRoot: project,
      module: "update-feature",
      modulesDir: join(oldTemplates, "modules"),
    });
    expect(existsSync(join(project, dependencyFile))).toBe(false);

    const plan = planUpdate(project, newTemplates);
    expect(plan.modules).toEqual(["update-dependency", "update-feature"]);
    expect(plan.changes.find((change) => change.path === dependencyFile)?.action).toBe(
      "add",
    );

    const result = applyUpdate(project, newTemplates, {
      oldTemplatesDir: oldTemplates,
    });
    expect(result.written).toContain(dependencyFile);
    expect(readFileSync(join(project, featureFile), "utf8")).toContain(
      "update-dependency",
    );
    const manifest = JSON.parse(
      readFileSync(join(project, ".podokit/manifest.json"), "utf8"),
    ) as {
      modules: { name: string; order: number }[];
    };
    expect(manifest.modules.map((module) => module.name)).toEqual([
      "update-dependency",
      "update-feature",
    ]);
    expect(manifest.modules.map((module) => module.order)).toEqual([0, 1]);
    expect(
      planUpdate(project, newTemplates).changes.find(
        (change) => change.path === dependencyFile,
      )?.action,
    ).toBe("up-to-date");
  });

  it("promotes newly declared default-owned paths during update", () => {
    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: REPO_TEMPLATES, targetDir: dir });
    const manifestPath = join(dir, ".podokit/manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { ownedGlobs: string[] };
    manifest.ownedGlobs = manifest.ownedGlobs.filter((glob) => glob !== ".podokit/dev.json");
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    const devConfigPath = join(dir, ".podokit/dev.json");
    writeFileSync(devConfigPath, '{"schemaVersion":1,"hostname":"custom.localhost"}\n');

    expect(planUpdate(dir, REPO_TEMPLATES).changes.find((change) => change.path === ".podokit/dev.json")?.action).toBe("skip");

    applyUpdate(dir, REPO_TEMPLATES);
    const refreshed = JSON.parse(readFileSync(manifestPath, "utf8")) as { ownedGlobs: string[] };
    expect(refreshed.ownedGlobs).toContain(".podokit/dev.json");
    expect(readFileSync(devConfigPath, "utf8")).toContain("custom.localhost");
  });

  it("promotes a module skill from owned to managed during update", () => {
    const oldTemplates = oldTemplatesCopy();
    const oldAuthManifestPath = join(oldTemplates, "modules/auth/module.manifest.json");
    const oldAuthManifest = JSON.parse(readFileSync(oldAuthManifestPath, "utf8")) as {
      managedOverrides?: string[];
    };
    delete oldAuthManifest.managedOverrides;
    writeFileSync(oldAuthManifestPath, `${JSON.stringify(oldAuthManifest, null, 2)}\n`);
    const oldSkillPath = join(
      oldTemplates,
      "modules/auth/files/dot-claude/skills/podokit-configure-auth/SKILL.md",
    );
    writeFileSync(oldSkillPath, "---\nname: podokit-configure-auth\ndescription: Old skill.\n---\n\n# Old skill\n");
    rmSync(
      join(
        oldTemplates,
        "modules/auth/files/dot-claude/skills/podokit-configure-auth/references/bootstrap-admin.md",
      ),
    );

    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: dir });
    addModule({ projectRoot: dir, module: "auth", modulesDir: join(oldTemplates, "modules") });
    withoutDefaultManagedOverrides(dir);
    const skill = ".claude/skills/podokit-configure-auth/SKILL.md";
    expect(readFilesLock(dir)?.files[skill]?.tier).toBe("owned");

    const plan = planUpdate(dir, REPO_TEMPLATES);
    expect(plan.changes.find((change) => change.path === skill)?.action).toBe("update");
    expect(
      plan.changes.find(
        (change) =>
          change.path ===
          ".claude/skills/podokit-configure-auth/references/bootstrap-admin.md",
      )?.action,
    ).toBe("add");

    const result = applyUpdate(dir, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });
    expect(result.written).toContain(skill);
    expect(readFilesLock(dir)?.files[skill]?.tier).toBe("managed");
    const manifest = JSON.parse(readFileSync(join(dir, ".podokit/manifest.json"), "utf8")) as {
      managedOverrides?: string[];
    };
    expect(manifest.managedOverrides).toContain(
      ".claude/skills/podokit-configure-auth/**",
    );
  });

  it("promotes PodoKit's own skills to managed and leaves the app's skills owned", () => {
    const oldTemplates = oldTemplatesCopy();
    const updateSkill = ".claude/skills/podokit-update/SKILL.md";
    const deploySkill = ".agents/skills/podokit-deploy/SKILL.md";
    const routeSkill = ".claude/skills/podokit-sveltekit-route/SKILL.md";
    const appSkill = ".claude/skills/release-notes/SKILL.md";
    writeFileSync(
      join(oldTemplates, "fullstack/dot-claude/skills/podokit-update/SKILL.md"),
      "---\nname: podokit-update\ndescription: Old skill.\n---\n\n# Old skill\n",
    );
    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: dir });
    withoutDefaultManagedOverrides(dir);
    mkdirSync(join(dir, ".claude/skills/release-notes"), { recursive: true });
    writeFileSync(join(dir, appSkill), "# The app's own skill\n");
    writeFileSync(join(dir, deploySkill), `${readFileSync(join(dir, deploySkill), "utf8")}\nLocal note.\n`);
    // An app that wants to keep its own copy of a PodoKit skill lists it as owned.
    const manifest = readManifest(dir)!;
    writeManifest(dir, { ...manifest, ownedGlobs: [...manifest.ownedGlobs, routeSkill] });
    writeFileSync(join(dir, routeSkill), "# Kept by the app\n");
    const recorded = readFilesLock(dir)!;
    expect(recorded.files[updateSkill]?.tier).toBe("owned");
    delete recorded.files[routeSkill]!.templateHash;
    writeFilesLock(dir, recorded);

    const plan = planUpdate(dir, REPO_TEMPLATES);
    const action = (path: string): string | undefined =>
      plan.changes.find((change) => change.path === path)?.action;
    expect(action(updateSkill)).toBe("update");
    // The app edited it and the template did not change, so the edit stays.
    expect(action(deploySkill)).toBe("keep");
    // Claimed by the app and edited; the lock has no template for it yet, so it
    // is named for review and never written.
    expect(action(routeSkill)).toBe("review");
    expect(action(appSkill)).toBeUndefined();

    const result = applyUpdate(dir, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });
    expect(result.written).toContain(updateSkill);
    expect(result.kept.map((file) => file.path)).toContain(deploySkill);
    expect(readFileSync(join(dir, updateSkill), "utf8")).toBe(
      readFileSync(join(REPO_TEMPLATES, "fullstack/dot-claude/skills/podokit-update/SKILL.md"), "utf8"),
    );
    expect(readFileSync(join(dir, deploySkill), "utf8")).toContain("Local note.");
    expect(readFileSync(join(dir, routeSkill), "utf8")).toBe("# Kept by the app\n");
    expect(readFileSync(join(dir, appSkill), "utf8")).toBe("# The app's own skill\n");
    const lock = readFilesLock(dir)!;
    expect(lock.files[updateSkill]?.tier).toBe("managed");
    expect(lock.files[deploySkill]?.tier).toBe("managed");
    expect(lock.files[routeSkill]?.tier).toBe("owned");
    expect(lock.files[appSkill]?.tier).toBe("owned");
    expect(readManifest(dir)?.managedOverrides).toEqual(expect.arrayContaining(DEFAULT_MANAGED_OVERRIDES));
  });

  it("keeps an owned file's edits when a newer version starts managing it", () => {
    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: REPO_TEMPLATES, targetDir: dir });
    withoutDefaultManagedOverrides(dir);
    const skill = ".agents/skills/podokit-deploy/SKILL.md";
    const template = readFileSync(join(dir, skill), "utf8");
    const edited = `${template}\nLocal note.\n`;
    writeFileSync(join(dir, skill), edited);
    // After the edit, podo add or an update recomputed the lock: an owned
    // entry's outHash follows the working copy, its templateHash the template.
    const lock = readFilesLock(dir)!;
    lock.files[skill] = { tier: "owned", outHash: hashContent(edited), templateHash: hashContent(template) };
    writeFilesLock(dir, lock);

    expect(planUpdate(dir, REPO_TEMPLATES).changes.find((change) => change.path === skill)).toMatchObject({
      tier: "managed",
      action: "keep",
    });
    applyUpdate(dir, REPO_TEMPLATES);
    expect(readFileSync(join(dir, skill), "utf8")).toBe(edited);
    expect(readFilesLock(dir)?.files[skill]?.tier).toBe("managed");
  });

  it("merges into an owned file that a newer version manages when the lock does not name its template", () => {
    const oldTemplates = oldTemplatesCopy();
    const skill = ".agents/skills/podokit-deploy/SKILL.md";
    const oldSkill = join(oldTemplates, "fullstack/dot-agents/skills/podokit-deploy/SKILL.md");
    writeFileSync(oldSkill, readFileSync(oldSkill, "utf8").replace(/^# .*$/m, "# An earlier title"));
    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: dir });
    withoutDefaultManagedOverrides(dir);
    const edited = `${readFileSync(join(dir, skill), "utf8")}\nLocal note.\n`;
    writeFileSync(join(dir, skill), edited);
    // The outHash of an owned file is the working copy's and no proof that PodoKit wrote it.
    const lock = readFilesLock(dir)!;
    lock.files[skill] = { tier: "owned", outHash: hashContent(edited) };
    writeFilesLock(dir, lock);

    const result = applyUpdate(dir, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });
    expect(result.merged).toEqual([skill]);
    expect(readFileSync(join(dir, skill), "utf8")).toContain("Local note.");
    expect(readFileSync(join(dir, skill), "utf8")).not.toContain("An earlier title");
  });

  it("does not overwrite an ejected edit that an older lock names as the template's", () => {
    const oldTemplates = oldTemplatesCopy();
    const skill = ".agents/skills/podokit-deploy/SKILL.md";
    const oldSkill = join(oldTemplates, "fullstack/dot-agents/skills/podokit-deploy/SKILL.md");
    writeFileSync(oldSkill, readFileSync(oldSkill, "utf8").replace(/^# .*$/m, "# An earlier title"));
    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: dir });
    withoutDefaultManagedOverrides(dir);
    const edited = `${readFileSync(join(dir, skill), "utf8")}\nLocal note.\n`;
    writeFileSync(join(dir, skill), edited);
    const lock = readFilesLock(dir)!;
    lock.files[skill] = { tier: "owned", outHash: hashContent(edited), templateHash: hashContent(edited) };
    writeFilesLock(dir, { ...lock, schemaVersion: 4 });

    const result = applyUpdate(dir, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });
    expect([result.merged, result.written]).toEqual([[skill], []]);
    expect(readFileSync(join(dir, skill), "utf8")).toContain("Local note.");
  });

  it("promotes pristine module route loaders from owned to managed", () => {
    const oldTemplates = oldTemplatesCopy();
    const oldManifestPath = join(oldTemplates, "modules/admin-dashboard/module.manifest.json");
    const oldManifest = JSON.parse(readFileSync(oldManifestPath, "utf8")) as {
      managedOverrides?: string[];
    };
    delete oldManifest.managedOverrides;
    writeFileSync(oldManifestPath, `${JSON.stringify(oldManifest, null, 2)}\n`);

    const oldUsersLoaderPath = join(
      oldTemplates,
      "modules/admin-dashboard/files/apps/web/src/routes/(admin)/admin/users/+page.server.ts",
    );
    writeFileSync(
      oldUsersLoaderPath,
      readFileSync(oldUsersLoaderPath, "utf8").replace(
        "requireAdmin(locals.user, locals);",
        "requireAdmin(locals.user);",
      ),
    );

    const project = join(tmp(), "app");
    create({
      name: "app",
      template: "fullstack",
      templatesDir: oldTemplates,
      targetDir: project,
    });
    addModule({
      projectRoot: project,
      module: "admin-dashboard",
      modulesDir: join(oldTemplates, "modules"),
    });

    const usersLoader = "apps/web/src/routes/(admin)/admin/users/+page.server.ts";
    expect(readFilesLock(project)?.files[usersLoader]?.tier).toBe("owned");
    expect(readFilesLock(project)?.files["apps/web/src/routes/+layout.server.ts"]?.tier).toBe(
      "owned",
    );

    const plan = planUpdate(project, REPO_TEMPLATES);
    expect(plan.changes.find((change) => change.path === usersLoader)?.action).toBe("update");
    expect(
      plan.changes.find((change) => change.path === "apps/web/src/routes/+layout.server.ts")
        ?.action,
    ).toBe("skip");

    const result = applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });
    expect(result.conflicts).toEqual([]);
    expect(result.written).toContain(usersLoader);
    expect(readFileSync(join(project, usersLoader), "utf8")).toContain(
      "requireAdmin(locals.user, locals);",
    );
    for (const path of ADMIN_DASHBOARD_MANAGED_ROUTE_LOADERS) {
      expect(readFilesLock(project)?.files[path]?.tier).toBe("managed");
    }
    expect(readFilesLock(project)?.files["apps/web/src/routes/+layout.server.ts"]?.tier).toBe(
      "owned",
    );
    const manifest = JSON.parse(readFileSync(join(project, ".podokit/manifest.json"), "utf8")) as {
      managedOverrides?: string[];
    };
    expect(manifest.managedOverrides).toEqual(
      expect.arrayContaining(ADMIN_DASHBOARD_MANAGED_ROUTE_LOADERS),
    );
  });

  it("three-way merges an edited route loader when a module starts managing it", () => {
    const oldTemplates = oldTemplatesCopy();
    const oldManifestPath = join(oldTemplates, "modules/admin-dashboard/module.manifest.json");
    const oldManifest = JSON.parse(readFileSync(oldManifestPath, "utf8")) as {
      managedOverrides?: string[];
    };
    delete oldManifest.managedOverrides;
    writeFileSync(oldManifestPath, `${JSON.stringify(oldManifest, null, 2)}\n`);

    const usersLoader = "apps/web/src/routes/(admin)/admin/users/+page.server.ts";
    const oldUsersLoaderPath = join(oldTemplates, "modules/admin-dashboard/files", usersLoader);
    writeFileSync(
      oldUsersLoaderPath,
      readFileSync(oldUsersLoaderPath, "utf8").replace(
        "requireAdmin(locals.user, locals);",
        "requireAdmin(locals.user);",
      ),
    );

    const project = join(tmp(), "app");
    create({
      name: "app",
      template: "fullstack",
      templatesDir: oldTemplates,
      targetDir: project,
    });
    addModule({
      projectRoot: project,
      module: "admin-dashboard",
      modulesDir: join(oldTemplates, "modules"),
    });
    const projectLoaderPath = join(project, usersLoader);
    writeFileSync(
      projectLoaderPath,
      `${readFileSync(projectLoaderPath, "utf8")}\n// application-specific audit hook\n`,
    );

    const plan = planUpdate(project, REPO_TEMPLATES);
    expect(plan.changes.find((change) => change.path === usersLoader)?.action).toBe("merge");

    const result = applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });
    const merged = readFileSync(projectLoaderPath, "utf8");
    expect(result.merged).toContain(usersLoader);
    expect(result.conflicts).toEqual([]);
    expect(merged).toContain("requireAdmin(locals.user, locals);");
    expect(merged).toContain("// application-specific audit hook");
    expect(readFilesLock(project)?.files[usersLoader]?.tier).toBe("managed");
  });

  it("applies a clean update to an unedited managed file", () => {
    const oldTemplates = oldTemplatesCopy();
    const dir = join(tmp(), "app");
    // generate from the OLD templates
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: dir });
    // NEW templates change a managed file
    const newTemplates = newTemplatesCopy();
    const tplMain = join(newTemplates, "fullstack/apps/api/src/main.ts");
    writeFileSync(tplMain, readFileSync(tplMain, "utf8") + "\n// new in this version\n");
    const result = applyUpdate(dir, newTemplates, { oldTemplatesDir: oldTemplates });
    expect(result.written).toContain("apps/api/src/main.ts");
    expect(readFileSync(join(dir, "apps/api/src/main.ts"), "utf8")).toContain("// new in this version");
    expect(result.conflicts).toEqual([]);
  });

  it("3-way merges a user edit with an upstream change without losing either", () => {
    const oldTemplates = oldTemplatesCopy();
    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: dir });
    // user edits the FIRST line region; upstream edits the END — disjoint => clean 3-way
    const appMain = join(dir, "apps/api/src/main.ts");
    writeFileSync(appMain, "// my header\n" + readFileSync(appMain, "utf8"));
    const newTemplates = newTemplatesCopy();
    const tplMain = join(newTemplates, "fullstack/apps/api/src/main.ts");
    writeFileSync(tplMain, readFileSync(tplMain, "utf8") + "\n// upstream footer\n");
    const result = applyUpdate(dir, newTemplates, { oldTemplatesDir: oldTemplates });
    const merged = readFileSync(appMain, "utf8");
    expect(merged).toContain("// my header"); // user edit preserved
    expect(merged).toContain("// upstream footer"); // upstream change applied
    expect(result.conflicts).toEqual([]);

    // The lock keeps PodoKit's assembled output as the baseline. A repeated
    // update must still recognise the merged user header as an edit instead
    // of replacing the whole file with the template.
    const repeated = planUpdate(dir, newTemplates);
    expect(repeated.changes.find((change) => change.path === "apps/api/src/main.ts")?.action).toBe("keep");
    // With the template unchanged since, the next update keeps the merged file.
    const sameVersion = applyUpdate(dir, newTemplates, { fetchTemplates: unreachableRegistry });
    expect(sameVersion.kept.map((file) => file.path)).toContain("apps/api/src/main.ts");
    expect(sameVersion.conflicts).toEqual([]);
    expect(readFileSync(appMain, "utf8")).toBe(merged);
  });

  it("does not adopt unrelated application files as managed during update", () => {
    const oldTemplates = oldTemplatesCopy();
    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: dir });
    const custom = join(dir, "apps/api/src/customer-domain.ts");
    writeFileSync(custom, "export const customerDomain = true;\n");

    applyUpdate(dir, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });

    expect(existsSync(custom)).toBe(true);
    expect(readFilesLock(dir)?.files["apps/api/src/customer-domain.ts"]).toBeUndefined();
    expect(planUpdate(dir, REPO_TEMPLATES).changes.some((change) => change.path === "apps/api/src/customer-domain.ts")).toBe(false);
  });

  it("merges against the recorded version's fetched templates without --from", () => {
    const oldTemplates = oldTemplatesCopy();
    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: dir });
    writeManifest(dir, { ...readManifest(dir)!, podokitVersion: "1.5.0" });
    const appMain = join(dir, "apps/api/src/main.ts");
    writeFileSync(appMain, "// my header\n" + readFileSync(appMain, "utf8"));
    const newTemplates = newTemplatesCopy();
    const tplMain = join(newTemplates, "fullstack/apps/api/src/main.ts");
    writeFileSync(tplMain, readFileSync(tplMain, "utf8") + "\n// upstream footer\n");
    const requested: string[] = [];
    let cleanedUp = false;
    const result = applyUpdate(dir, newTemplates, {
      fetchTemplates: (version) => {
        requested.push(version);
        return { dir: oldTemplates, cleanup: () => { cleanedUp = true; } };
      },
    });
    expect(requested).toEqual(["1.5.0"]);
    expect(cleanedUp).toBe(true);
    expect(result.merged).toContain("apps/api/src/main.ts");
    expect(result.conflicts).toEqual([]);
    const merged = readFileSync(appMain, "utf8");
    expect(merged).toContain("// my header");
    expect(merged).toContain("// upstream footer");
    expect(readManifest(dir)?.podokitVersion).not.toBe("1.5.0");
  });

  it("keeps --from ahead of fetching the recorded version's templates", () => {
    const oldTemplates = oldTemplatesCopy();
    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: dir });
    writeManifest(dir, { ...readManifest(dir)!, podokitVersion: "1.5.0" });
    const appMain = join(dir, "apps/api/src/main.ts");
    writeFileSync(appMain, "// my header\n" + readFileSync(appMain, "utf8"));
    const newTemplates = newTemplatesCopy();
    const tplMain = join(newTemplates, "fullstack/apps/api/src/main.ts");
    writeFileSync(tplMain, readFileSync(tplMain, "utf8") + "\n// upstream footer\n");
    const result = applyUpdate(dir, newTemplates, {
      oldTemplatesDir: oldTemplates,
      fetchTemplates: unreachableRegistry,
    });
    expect(result.merged).toContain("apps/api/src/main.ts");
  });

  it("refuses before writing when the recorded version's templates are unavailable", () => {
    const oldTemplates = oldTemplatesCopy();
    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: dir });
    writeManifest(dir, { ...readManifest(dir)!, podokitVersion: "1.5.0" });
    const appMain = join(dir, "apps/api/src/main.ts");
    const edited = readFileSync(appMain, "utf8") + "\n// precious edit\n";
    writeFileSync(appMain, edited);
    const newTemplates = newTemplatesCopy();
    const tplMain = join(newTemplates, "fullstack/apps/api/src/main.ts");
    const tplSmoke = join(newTemplates, "fullstack/tests/ui/smoke.ui.spec.ts");
    const originalSmoke = readFileSync(tplSmoke, "utf8");
    const manifestBefore = readFileSync(join(dir, ".podokit/manifest.json"), "utf8");
    const lockBefore = readFileSync(join(dir, ".podokit/files.lock"), "utf8");
    writeFileSync(tplMain, readFileSync(tplMain, "utf8") + "\n// upstream\n");
    writeFileSync(tplSmoke, originalSmoke + "\n// clean upstream change\n");
    expect(() => applyUpdate(dir, newTemplates, { fetchTemplates: unreachableRegistry })).toThrow(
      /registry unreachable\n.*templates of 1\.5\.0.*\n  - apps\/api\/src\/main\.ts\nNothing was written.*--from <dir>/s,
    );
    expect(readFileSync(appMain, "utf8")).toBe(edited);
    expect(readFileSync(join(dir, "tests/ui/smoke.ui.spec.ts"), "utf8")).toBe(originalSmoke);
    expect(readFileSync(join(dir, ".podokit/manifest.json"), "utf8")).toBe(manifestBefore);
    expect(readFileSync(join(dir, ".podokit/files.lock"), "utf8")).toBe(lockBefore);
  });

  it("refuses a recorded version that is not an exact published version", () => {
    expect(() => publishedTemplates("file:../templates")).toThrow(
      '"file:../templates" is not a published @podosoft/podokit version.',
    );
  });

  it("reports edited files it cannot merge, with the reason, instead of as conflicts", () => {
    const oldTemplates = oldTemplatesCopy();
    // The previous version generated a file this one drops, and not a file this one adds.
    const legacy = "apps/api/src/legacy-helper.ts";
    writeFileSync(join(oldTemplates, "fullstack", legacy), "export const legacy = true;\n");
    rmSync(join(oldTemplates, "fullstack/tests/ui/smoke.ui.spec.ts"));
    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: dir });
    writeFileSync(join(dir, legacy), "export const legacy = false;\n");
    const smoke = "tests/ui/smoke.ui.spec.ts";
    mkdirSync(join(dir, "tests/ui"), { recursive: true });
    writeFileSync(join(dir, smoke), "// the application's own smoke test\n");

    const result = applyUpdate(dir, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });

    expect(result.conflicts).toEqual([]);
    expect(result.kept).toEqual([
      {
        path: legacy,
        reason: "removed upstream but edited locally; kept, delete it when you no longer need it",
      },
      {
        path: smoke,
        reason: `the previous version's templates do not generate it, so there is no merge base; compare it with podo diff ${smoke}`,
      },
    ]);
    expect(readFileSync(join(dir, legacy), "utf8")).toBe("export const legacy = false;\n");
    expect(readFileSync(join(dir, smoke), "utf8")).toBe("// the application's own smoke test\n");
  });
});

describe("update preview labels", () => {
  const EXCEPTION = "apps/api/src/common/app-exception.ts";
  const MAIN = "apps/api/src/main.ts";
  const OPTIONS = "apps/api/src/config/server-options.ts";
  const BUILD_SPEC = "apps/api/src/build.spec.ts";
  const HEALTH = "apps/api/src/health/health.plugin.ts";
  const KEPT = "edited locally; the template did not change, so your version stays";

  function templatesCopy(name: string): string {
    const dir = join(tmp(), name);
    cpSync(REPO_TEMPLATES, dir, { recursive: true });
    return dir;
  }
  function append(path: string, text: string): void {
    writeFileSync(path, readFileSync(path, "utf8") + text);
  }
  function suffixFirstLine(path: string, suffix: string): void {
    const [first = "", ...rest] = readFileSync(path, "utf8").split("\n");
    writeFileSync(path, [first + suffix, ...rest].join("\n"));
  }

  // A project generated from one template set, edited locally, and a next
  // template set that changes some of the same files.
  function scenario(): { dir: string; oldTemplates: string; newTemplates: string } {
    const oldTemplates = templatesCopy("old-templates");
    const newTemplates = templatesCopy("new-templates");
    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: dir });
    const next = (path: string): string => join(newTemplates, "fullstack", path);
    append(join(dir, EXCEPTION), "\n// app: local tweak\n");
    writeFileSync(join(dir, MAIN), `// app header\n${readFileSync(join(dir, MAIN), "utf8")}`);
    append(next(MAIN), "\n// upstream footer\n");
    suffixFirstLine(join(dir, OPTIONS), " // app");
    suffixFirstLine(next(OPTIONS), " // upstream");
    append(join(dir, BUILD_SPEC), "\n// app: extra case\n");
    rmSync(next(BUILD_SPEC));
    append(next(HEALTH), "\n// upstream change\n");
    return { dir, oldTemplates, newTemplates };
  }

  it("keeps an edit to a file whose template did not change instead of reporting a conflict", () => {
    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: REPO_TEMPLATES, targetDir: dir });
    append(join(dir, EXCEPTION), "\n// app: local tweak\n");

    const plan = planUpdate(dir, REPO_TEMPLATES);
    expect(plan.changes.find((change) => change.path === EXCEPTION)).toMatchObject({
      action: "keep",
      note: KEPT,
    });
    expect(summarize(plan)).toMatchObject({ keep: 1, merge: 0, conflict: 0 });
  });

  it("tells edits the template also changed apart from edits it did not", () => {
    const { dir, newTemplates } = scenario();
    const plan = planUpdate(dir, newTemplates);
    const change = (path: string): unknown => plan.changes.find((entry) => entry.path === path);

    expect(change(EXCEPTION)).toMatchObject({ action: "keep", note: KEPT });
    const merge = "edited locally and the template changed; --apply 3-way merges it";
    expect(change(MAIN)).toMatchObject({ action: "merge", note: merge });
    expect(change(OPTIONS)).toMatchObject({ action: "merge", note: merge });
    expect(change(BUILD_SPEC)).toMatchObject({
      action: "keep",
      note: "removed upstream but edited locally; kept, delete it when you no longer need it",
    });
    expect(change(HEALTH)).toMatchObject({ action: "update", note: "clean update" });
    expect(summarize(plan)).toMatchObject({ update: 1, merge: 2, keep: 2, conflict: 0 });
  });

  it("predicts each merge when the previous templates are given", () => {
    const { dir, oldTemplates, newTemplates } = scenario();
    const plan = predictMerges(dir, newTemplates, planUpdate(dir, newTemplates), oldTemplates);
    const change = (path: string): unknown => plan.changes.find((entry) => entry.path === path);

    expect(change(MAIN)).toMatchObject({
      action: "merge",
      note: "edited locally and the template changed; merges cleanly",
    });
    expect(change(OPTIONS)).toMatchObject({
      action: "conflict",
      note: "edited locally and the template changed; the merge leaves conflict markers to resolve",
    });
    expect(change(EXCEPTION)).toMatchObject({ action: "keep" });
    expect(summarize(plan)).toMatchObject({ update: 1, merge: 1, conflict: 1, keep: 2 });
  });

  it("applies what the preview reported", () => {
    const { dir, oldTemplates, newTemplates } = scenario();
    const edited = readFileSync(join(dir, EXCEPTION), "utf8");
    const plan = predictMerges(dir, newTemplates, planUpdate(dir, newTemplates), oldTemplates);
    const counts = summarize(plan);

    const result = applyUpdate(dir, newTemplates, { oldTemplatesDir: oldTemplates });

    expect(result.written).toEqual([HEALTH]);
    expect(result.written.length).toBe(counts.update + counts.add);
    expect(result.merged).toEqual([MAIN]);
    expect(result.merged.length).toBe(counts.merge);
    expect(result.conflicts).toEqual([OPTIONS]);
    expect(result.conflicts.length).toBe(counts.conflict);
    expect(result.kept).toEqual(
      plan.changes
        .filter((change) => change.action === "keep")
        .map((change) => ({ path: change.path, reason: change.note })),
    );
    expect(result.kept.map((file) => file.path)).toEqual([BUILD_SPEC, EXCEPTION]);
    expect(readFileSync(join(dir, EXCEPTION), "utf8")).toBe(edited);
    expect(readFileSync(join(dir, BUILD_SPEC), "utf8")).toContain("// app: extra case");

    // The kept edit is still an edit on the next update, not generated output.
    expect(planUpdate(dir, newTemplates).changes.find((change) => change.path === EXCEPTION)).toMatchObject({
      action: "keep",
    });
  });

  it("previews a merge conflict without --from, from the recorded version's templates", () => {
    // An app sets another version of a package that the template raises.
    const PACKAGE = "apps/api/package.json";
    const oldTemplates = templatesCopy("old-templates");
    const newTemplates = templatesCopy("new-templates");
    const bun = /"@types\/bun": "[^"]+"/;
    const oldPackage = join(oldTemplates, "fullstack", PACKAGE);
    writeFileSync(oldPackage, readFileSync(oldPackage, "utf8").replace(bun, '"@types/bun": "^1.3.0"'));
    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: dir });
    writeManifest(dir, { ...readManifest(dir)!, podokitVersion: "1.5.0" });
    const appPackage = join(dir, PACKAGE);
    writeFileSync(
      appPackage,
      readFileSync(appPackage, "utf8").replace(bun, '"@types/archiver": "^6.0.3",\n    "@types/bun": "1.2.0"'),
    );
    const edited = readFileSync(appPackage, "utf8");
    const fetchTemplates = (version: string): PreviousTemplates => {
      expect(version).toBe("1.5.0");
      return { dir: oldTemplates, cleanup: () => undefined };
    };

    // Planning alone, as the preview did without --from, calls it a merge.
    expect(planUpdate(dir, newTemplates).changes.find((change) => change.path === PACKAGE)?.action).toBe("merge");

    const preview = previewUpdate(dir, newTemplates, { fetchTemplates });
    expect(preview.mergesUnchecked).toBeUndefined();
    const raised = JSON.parse(`{${readFileSync(join(newTemplates, "fullstack", PACKAGE), "utf8").match(bun)![0]}}`) as object;
    const difference = `devDependencies.@types/bun: you have "1.2.0", the template has "${Object.values(raised)[0]}"`;
    expect(preview.plan.changes.find((change) => change.path === PACKAGE)).toMatchObject({
      action: "conflict",
      note: `edited locally and the template changed the same entries; yours stay: ${difference}`,
    });
    expect(summarize(preview.plan).conflict).toBe(1);

    const result = applyUpdate(dir, newTemplates, { fetchTemplates });
    expect(result.conflicts).toEqual([PACKAGE]);
    expect(result.differences).toEqual({ [PACKAGE]: [difference] });
    expect(readFileSync(appPackage, "utf8")).toBe(edited);
    // The template's value has been seen, so the next update leaves the owner's alone.
    expect(previewUpdate(dir, newTemplates).plan.changes.find((change) => change.path === PACKAGE)?.action).toBe("keep");
  });

  it("keeps a package.json that is not valid JSON until it can be merged", () => {
    const PACKAGE = "apps/api/package.json";
    const { dir, oldTemplates, newTemplates } = scenario();
    const template = join(newTemplates, "fullstack", PACKAGE);
    const pkg = JSON.parse(readFileSync(template, "utf8")) as { scripts: Record<string, string> };
    pkg.scripts.added = "true";
    writeFileSync(template, `${JSON.stringify(pkg, null, 2)}\n`);
    const file = join(dir, PACKAGE);
    const whole = readFileSync(file, "utf8");
    writeFileSync(file, `<<<<<<< current\n${whole}`);

    const { kept } = applyUpdate(dir, newTemplates, { oldTemplatesDir: oldTemplates });
    expect(kept.find(({ path }) => path === PACKAGE)?.reason).toMatch(/it is not valid JSON, so nothing was merged.*--from <dir>/);
    expect(readFileSync(file, "utf8")).toBe(`<<<<<<< current\n${whole}`);

    writeFileSync(file, whole.replace('"scripts": {', '"scripts": {\n    "mine": "true",'));
    expect(applyUpdate(dir, newTemplates, { oldTemplatesDir: oldTemplates }).merged).toContain(PACKAGE);
    expect((JSON.parse(readFileSync(file, "utf8")) as typeof pkg).scripts).toMatchObject({ mine: "true", added: "true" });
  });

  it("says that nothing was merged when the merge base already is the new template", () => {
    // A project generated by another build with this CLI's version number: the
    // installed templates are the merge base and the new version at once.
    const { dir, oldTemplates, newTemplates } = scenario();
    const edited = readFileSync(join(dir, MAIN), "utf8");

    const preview = previewUpdate(dir, newTemplates);
    const reason = preview.plan.changes.find((change) => change.path === MAIN)?.note;
    expect(reason).toMatch(/nothing was merged; compare it with podo diff apps\/api\/src\/main\.ts, or pass .* --from <dir>$/);
    expect(summarize(preview.plan)).toMatchObject({ merge: 0, conflict: 0 });

    const result = applyUpdate(dir, newTemplates);
    expect(result.merged).toEqual([]);
    expect(result.kept).toContainEqual({ path: MAIN, reason });
    expect(result.kept.length).toBe(summarize(preview.plan).keep);
    expect(readFileSync(join(dir, MAIN), "utf8")).toBe(edited);

    // The change is still there to merge once its previous templates are given.
    expect(applyUpdate(dir, newTemplates, { oldTemplatesDir: oldTemplates }).merged).toEqual([MAIN]);
    expect(readFileSync(join(dir, MAIN), "utf8")).toContain("// app header");
    expect(readFileSync(join(dir, MAIN), "utf8")).toContain("// upstream footer");
  });

  it("says when the preview could not check its merges", () => {
    const { dir, newTemplates } = scenario();
    writeManifest(dir, { ...readManifest(dir)!, podokitVersion: "1.5.0" });
    const preview = previewUpdate(dir, newTemplates, { fetchTemplates: unreachableRegistry });
    expect(preview.mergesUnchecked).toBe("registry unreachable");
    expect(summarize(preview.plan)).toMatchObject({ merge: 2, conflict: 0 });
  });

  it("keeps edits the template did not change without the previous templates", () => {
    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: REPO_TEMPLATES, targetDir: dir });
    writeManifest(dir, { ...readManifest(dir)!, podokitVersion: "1.5.0" });
    append(join(dir, EXCEPTION), "\n// app: local tweak\n");
    const edited = readFileSync(join(dir, EXCEPTION), "utf8");

    const result = applyUpdate(dir, REPO_TEMPLATES, { fetchTemplates: unreachableRegistry });

    expect(result.kept).toEqual([{ path: EXCEPTION, reason: KEPT }]);
    expect(result.merged).toEqual([]);
    expect(readFileSync(join(dir, EXCEPTION), "utf8")).toBe(edited);
    expect(readManifest(dir)?.podokitVersion).not.toBe("1.5.0");
  });
});

describe("provider requirements introduced by target templates", () => {
  // An earlier release in which no module declared requiresCapabilities.
  function templatesWithoutCapabilityRequirements(): string {
    const dir = join(tmp(), "old-templates");
    cpSync(REPO_TEMPLATES, dir, { recursive: true });
    const modulesDir = join(dir, "modules");
    for (const name of readdirSync(modulesDir)) {
      const manifestPath = join(modulesDir, name, "module.manifest.json");
      const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Record<string, unknown>;
      delete manifest.requiresCapabilities;
      writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    }
    return dir;
  }

  function moduleLine(name: string): string {
    const manifest = JSON.parse(
      readFileSync(join(REPO_TEMPLATES, "modules", name, "module.manifest.json"), "utf8"),
    ) as { inject: { marker: string; text: string }[] };
    return manifest.inject.find((entry) => entry.marker === "// podokit:end:modules")!.text;
  }

  function recordedModules(project: string): string[] {
    const manifest = JSON.parse(
      readFileSync(join(project, ".podokit/manifest.json"), "utf8"),
    ) as { modules: { name: string; order: number }[] };
    return [...manifest.modules].sort((a, b) => a.order - b.order).map((module) => module.name);
  }

  it.each([
    { module: "sse", providers: ["events-redis"] },
    { module: "file-upload", providers: ["object-storage-s3"] },
    { module: "rate-limit", providers: ["redis"] },
    { module: "job-progress", providers: ["bullmq", "events-redis"] },
  ])("adds the selected provider $providers.0 that $module now requires, ahead of it", ({ module, providers }) => {
    const oldTemplates = templatesWithoutCapabilityRequirements();
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: project });
    addModule({ projectRoot: project, module, modulesDir: join(oldTemplates, "modules") });
    for (const provider of providers) expect(recordedModules(project)).not.toContain(provider);

    const plan = planUpdate(project, REPO_TEMPLATES);
    expect(plan.addedModules.map((added) => added.name).sort()).toEqual([...providers].sort());
    for (const added of plan.addedModules) expect(added.capability).toBeDefined();

    const result = applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });
    expect(result.addedModules.sort()).toEqual([...providers].sort());
    expect(result.conflicts).toEqual([]);

    const order = recordedModules(project);
    const app = readFileSync(join(project, "apps/api/src/app.ts"), "utf8");
    for (const provider of providers) {
      expect(order.indexOf(provider)).toBeLessThan(order.indexOf(module));
      expect(app.indexOf(moduleLine(provider))).toBeGreaterThan(-1);
      expect(app.indexOf(moduleLine(provider))).toBeLessThan(app.indexOf(moduleLine(module)));
    }
    const replanned = planUpdate(project, REPO_TEMPLATES);
    expect(replanned.addedModules).toEqual([]);
    expect(replanned.changes.filter((change) => !["up-to-date", "skip"].includes(change.action)))
      .toEqual([]);
  });

  it("follows the project's provider selection", () => {
    const oldTemplates = templatesWithoutCapabilityRequirements();
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: project });
    addModule({ projectRoot: project, module: "sse", modulesDir: join(oldTemplates, "modules") });
    const manifestPath = join(project, ".podokit/manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      providers: Record<string, string>;
    };
    manifest.providers.events = "memory";
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);

    expect(planUpdate(project, REPO_TEMPLATES).addedModules).toEqual([
      { name: "events-memory", requiredBy: "sse", capability: "events", provider: "memory" },
    ]);
  });

  it("moves a provider recorded after its dependent ahead of it", () => {
    const oldTemplates = templatesWithoutCapabilityRequirements();
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: project });
    addModule({ projectRoot: project, module: "sse", modulesDir: join(oldTemplates, "modules") });
    addModule({ projectRoot: project, module: "events-redis", modulesDir: join(oldTemplates, "modules") });
    expect(recordedModules(project)).toEqual(["sse", "events-redis"]);

    const plan = planUpdate(project, REPO_TEMPLATES);
    expect(plan.addedModules).toEqual([]);
    expect(plan.modules).toEqual(["events-redis", "sse"]);
    expect(plan.changes.find((change) => change.path === "apps/api/src/app.ts")?.action)
      .toBe("update");

    applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });
    expect(recordedModules(project)).toEqual(["events-redis", "sse"]);
    const app = readFileSync(join(project, "apps/api/src/app.ts"), "utf8");
    expect(app.indexOf(moduleLine("events-redis"))).toBeLessThan(app.indexOf(moduleLine("sse")));
  });
});

describe("migrate:all launcher", () => {
  const LAUNCHER = "apps/api/scripts/run-migrations.mjs";
  const API_PACKAGE = "apps/api/package.json";

  // Before the base template owned the launcher, base apps ran only compiled
  // migrations and the auth module shipped its own launcher.
  function templatesWithAuthLauncher(): string {
    const dir = join(tmp(), "old-templates");
    cpSync(REPO_TEMPLATES, dir, { recursive: true });
    const base = join(dir, "fullstack");
    const launcher = readFileSync(join(base, LAUNCHER), "utf8");
    rmSync(join(base, LAUNCHER));
    mkdirSync(join(dir, "modules/auth/files/apps/api/scripts"), { recursive: true });
    writeFileSync(join(dir, "modules/auth/files", LAUNCHER), `${launcher}// auth copy\n`);
    const packagePath = join(base, API_PACKAGE);
    writeFileSync(
      packagePath,
      readFileSync(packagePath, "utf8").replace(
        '"migrate:all": "bun scripts/run-migrations.mjs"',
        '"migrate:all": "bun dist/database/migrate.js"',
      ),
    );
    const manifestPath = join(dir, "modules/auth/module.manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { scripts: Record<string, string> };
    manifest.scripts = { "migrate:all": "bun scripts/run-migrations.mjs", ...manifest.scripts };
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    return dir;
  }

  function migrateScript(project: string): string | undefined {
    const pkg = JSON.parse(readFileSync(join(project, API_PACKAGE), "utf8")) as { scripts: Record<string, string> };
    return pkg.scripts["migrate:all"];
  }

  it("gives an existing app without auth the launcher and the source-capable script", () => {
    const oldTemplates = templatesWithAuthLauncher();
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: project });
    expect(existsSync(join(project, LAUNCHER))).toBe(false);
    expect(migrateScript(project)).toBe("bun dist/database/migrate.js");

    const result = applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });

    expect(result.conflicts).toEqual([]);
    expect(readFileSync(join(project, LAUNCHER), "utf8")).toBe(
      readFileSync(join(REPO_TEMPLATES, "fullstack", LAUNCHER), "utf8"),
    );
    expect(migrateScript(project)).toBe("bun scripts/run-migrations.mjs");
  });

  it("replaces the auth module's launcher in place and keeps the script", () => {
    const oldTemplates = templatesWithAuthLauncher();
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: project });
    addModule({ projectRoot: project, module: "auth", modulesDir: join(oldTemplates, "modules") });
    expect(readFileSync(join(project, LAUNCHER), "utf8")).toContain("// auth copy");

    const result = applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });

    expect(result.conflicts).toEqual([]);
    expect(readFileSync(join(project, LAUNCHER), "utf8")).toBe(
      readFileSync(join(REPO_TEMPLATES, "fullstack", LAUNCHER), "utf8"),
    );
    expect(migrateScript(project)).toBe("bun scripts/run-migrations.mjs");
    expect(planUpdate(project, REPO_TEMPLATES).changes.find((change) => change.path === LAUNCHER)?.action)
      .toBe("up-to-date");
  });
});

describe("app-owned public paths", () => {
  const SEED = "apps/web/src/lib/server/public-paths.ts";
  const GUARDS = "apps/web/src/lib/server/guards.ts";

  // The admin-dashboard layout before it shipped the app-owned public path list.
  function templatesWithoutPublicPaths(): string {
    const dir = join(tmp(), "old-templates");
    cpSync(REPO_TEMPLATES, dir, { recursive: true });
    const module = join(dir, "modules/admin-dashboard");
    rmSync(join(module, "files", SEED));
    const guardsPath = join(module, "files", GUARDS);
    writeFileSync(
      guardsPath,
      readFileSync(guardsPath, "utf8")
        .replace('import { APP_PUBLIC_PATHS } from "./public-paths";\n', "")
        .replace("  ...APP_PUBLIC_PATHS,\n", ""),
    );
    const manifestPath = join(module, "module.manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { ownedGlobs: string[] };
    manifest.ownedGlobs = manifest.ownedGlobs.filter((glob) => glob !== SEED);
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    return dir;
  }

  function oldApp(oldTemplates: string): string {
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: project });
    addModule({ projectRoot: project, module: "admin-dashboard", modulesDir: join(oldTemplates, "modules") });
    expect(existsSync(join(project, SEED))).toBe(false);
    return project;
  }

  it("creates the owned file for an existing app and wires it into the guards", () => {
    const oldTemplates = templatesWithoutPublicPaths();
    const project = oldApp(oldTemplates);

    const plan = planUpdate(project, REPO_TEMPLATES);
    expect(plan.changes.find((change) => change.path === SEED)).toMatchObject({ action: "add", tier: "owned" });
    applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });

    expect(readFileSync(join(project, SEED), "utf8")).toContain("export const APP_PUBLIC_PATHS: readonly string[] = [];");
    const guards = readFileSync(join(project, GUARDS), "utf8");
    expect(guards).toContain('import { APP_PUBLIC_PATHS } from "./public-paths";');
    expect(guards).toContain('  "/maintenance",\n  ...APP_PUBLIC_PATHS,\n');
    expect(readFilesLock(project)?.files[SEED]?.tier).toBe("owned");

    // The application owns the list from now on.
    writeFileSync(join(project, SEED), 'export const APP_PUBLIC_PATHS: readonly string[] = ["/pricing"];\n');
    expect(planUpdate(project, REPO_TEMPLATES).changes.find((change) => change.path === SEED)?.action).toBe("skip");
    applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });
    expect(readFileSync(join(project, SEED), "utf8")).toContain('"/pricing"');
  });

  it("keeps an app's own list and merges the same guards edit cleanly", () => {
    const oldTemplates = templatesWithoutPublicPaths();
    const project = oldApp(oldTemplates);
    // An app that already made this change by hand before updating.
    const own = 'export const APP_PUBLIC_PATHS: readonly string[] = ["/about"];\n';
    writeFileSync(join(project, SEED), own);
    writeFileSync(
      join(project, GUARDS),
      readFileSync(join(project, GUARDS), "utf8")
        .replace('import { error } from "@sveltejs/kit";\n', 'import { error } from "@sveltejs/kit";\nimport { APP_PUBLIC_PATHS } from "./public-paths";\n')
        .replace('  "/maintenance",\n', '  "/maintenance",\n  ...APP_PUBLIC_PATHS,\n'),
    );

    const result = applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });

    expect(result.conflicts).toEqual([]);
    expect(readFileSync(join(project, SEED), "utf8")).toBe(own);
    const guards = readFileSync(join(project, GUARDS), "utf8");
    expect(guards.match(/\.\.\.APP_PUBLIC_PATHS,/g)).toHaveLength(1);
    expect(guards.match(/from "\.\/public-paths"/g)).toHaveLength(1);
    expect(planUpdate(project, REPO_TEMPLATES).changes.find((change) => change.path === GUARDS)?.action)
      .toBe("up-to-date");
  });
});

describe("app-owned proxy headers", () => {
  const SEED = "apps/web/src/lib/server/proxy-headers.ts";
  const PROXY = "apps/web/src/lib/server/backend-proxy.ts";
  const IMPORT = 'import { APP_FORWARDED_REQUEST_HEADERS, APP_RELAYED_RESPONSE_HEADERS } from "./proxy-headers";\n';

  // The fullstack layout before the proxy read app-owned header lists.
  function templatesWithoutProxyHeaders(): string {
    const dir = join(tmp(), "old-templates");
    cpSync(REPO_TEMPLATES, dir, { recursive: true });
    const server = join(dir, "fullstack/apps/web/src/lib/server");
    rmSync(join(server, "proxy-headers.ts"));
    const proxyPath = join(server, "backend-proxy.ts");
    const current = readFileSync(proxyPath, "utf8");
    const mergeStart = current.indexOf("// Hop-by-hop headers describe a single connection");
    const mergeEnd = current.indexOf("\n", current.indexOf('"APP_RELAYED_RESPONSE_HEADERS",\n);')) + 1;
    expect(current).toContain(IMPORT);
    expect(mergeStart).toBeGreaterThan(0);
    writeFileSync(
      proxyPath,
      (current.slice(0, mergeStart) + current.slice(mergeEnd + 1))
        .replace(IMPORT, "")
        .replace("// Applications add their own header names in the app-owned proxy-headers.ts.\n", "")
        .replace("for (const name of forwardedHeaders)", "for (const name of FORWARDED_HEADERS)")
        .replace("for (const name of relayedResponseHeaders)", "for (const name of RELAYED_RESPONSE_HEADERS)"),
    );
    return dir;
  }

  function oldApp(oldTemplates: string): string {
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: project });
    const manifest = readManifest(project);
    if (!manifest) throw new Error("expected manifest");
    writeManifest(project, { ...manifest, ownedGlobs: manifest.ownedGlobs.filter((glob) => glob !== SEED) });
    expect(existsSync(join(project, SEED))).toBe(false);
    expect(readFileSync(join(project, PROXY), "utf8")).not.toContain("proxy-headers");
    return project;
  }

  it("creates the owned file once for an existing app and wires it into the proxy", () => {
    const oldTemplates = templatesWithoutProxyHeaders();
    const project = oldApp(oldTemplates);

    const plan = planUpdate(project, REPO_TEMPLATES);
    expect(plan.changes.find((change) => change.path === SEED)).toMatchObject({ action: "add", tier: "owned" });
    const result = applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });

    expect(result.conflicts).toEqual([]);
    expect(readFileSync(join(project, SEED), "utf8")).toContain(
      "export const APP_RELAYED_RESPONSE_HEADERS: readonly string[] = [];",
    );
    expect(readFileSync(join(project, PROXY), "utf8")).toBe(
      readFileSync(join(REPO_TEMPLATES, "fullstack", PROXY), "utf8"),
    );
    expect(readFilesLock(project)?.files[SEED]?.tier).toBe("owned");

    const own =
      'export const APP_FORWARDED_REQUEST_HEADERS: readonly string[] = ["x-api-key"];\n' +
      'export const APP_RELAYED_RESPONSE_HEADERS: readonly string[] = ["x-checksum-sha256"];\n';
    writeFileSync(join(project, SEED), own);
    expect(planUpdate(project, REPO_TEMPLATES).changes.find((change) => change.path === SEED)?.action).toBe("skip");
    applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });
    expect(readFileSync(join(project, SEED), "utf8")).toBe(own);
  });

  it("merges an app's edits to the managed header lists so they can move to the owned file", () => {
    const oldTemplates = templatesWithoutProxyHeaders();
    const project = oldApp(oldTemplates);
    // How apps added headers before the owned file existed.
    writeFileSync(
      join(project, PROXY),
      readFileSync(join(project, PROXY), "utf8")
        .replace('  "user-agent",\n', '  "user-agent",\n  "x-api-key",\n  "mcp-session-id",\n')
        .replace('  "x-next-cursor",\n];', '  "x-next-cursor",\n  "mcp-session-id",\n  "x-checksum-sha256",\n];'),
    );

    const result = applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });

    expect(result.conflicts).toEqual([]);
    const merged = readFileSync(join(project, PROXY), "utf8");
    expect(merged).toContain(IMPORT);
    expect(merged).toContain('  "user-agent",\n  "x-api-key",\n  "mcp-session-id",\n');
    expect(merged).toContain('  "x-checksum-sha256",\n];\n\n// Hop-by-hop headers');
    expect(merged).toContain("for (const name of forwardedHeaders)");

    // Moving the names into the owned file returns the proxy to the managed copy.
    writeFileSync(
      join(project, SEED),
      'export const APP_FORWARDED_REQUEST_HEADERS: readonly string[] = ["x-api-key", "mcp-session-id"];\n' +
        'export const APP_RELAYED_RESPONSE_HEADERS: readonly string[] = ["mcp-session-id", "x-checksum-sha256"];\n',
    );
    writeFileSync(join(project, PROXY), readFileSync(join(REPO_TEMPLATES, "fullstack", PROXY), "utf8"));
    expect(planUpdate(project, REPO_TEMPLATES).changes.find((change) => change.path === PROXY)?.action)
      .toBe("up-to-date");
  });
});

describe("app-owned error page", () => {
  const SEED = "apps/web/src/error.html";

  function oldApp(): { project: string; oldTemplates: string } {
    const oldTemplates = join(tmp(), "old-templates");
    cpSync(REPO_TEMPLATES, oldTemplates, { recursive: true });
    rmSync(join(oldTemplates, "fullstack", SEED));
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: project });
    const manifest = readManifest(project);
    if (!manifest) throw new Error("expected manifest");
    writeManifest(project, { ...manifest, ownedGlobs: manifest.ownedGlobs.filter((glob) => glob !== SEED) });
    expect(existsSync(join(project, SEED))).toBe(false);
    return { project, oldTemplates };
  }

  it("creates the page once for an existing app and never overwrites it", () => {
    const { project, oldTemplates } = oldApp();

    expect(planUpdate(project, REPO_TEMPLATES).changes.find((change) => change.path === SEED)).toMatchObject({
      action: "add",
      tier: "owned",
    });
    const result = applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });

    expect(result.conflicts).toEqual([]);
    expect(readFileSync(join(project, SEED), "utf8")).toBe(
      readFileSync(join(REPO_TEMPLATES, "fullstack", SEED), "utf8"),
    );
    expect(readFilesLock(project)?.files[SEED]?.tier).toBe("owned");

    const own = "<!doctype html><title>%sveltekit.status%</title><p>%sveltekit.error.message%</p>\n";
    writeFileSync(join(project, SEED), own);
    expect(planUpdate(project, REPO_TEMPLATES).changes.find((change) => change.path === SEED)?.action).toBe("skip");
    applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });
    expect(readFileSync(join(project, SEED), "utf8")).toBe(own);
  });

  it("keeps an error page the app added before updating", () => {
    const { project, oldTemplates } = oldApp();
    const own = "<!doctype html><h1>%sveltekit.status% %sveltekit.error.message%</h1>\n";
    writeFileSync(join(project, SEED), own);

    expect(planUpdate(project, REPO_TEMPLATES).changes.find((change) => change.path === SEED)?.action).toBe("skip");
    const result = applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });

    expect(result.conflicts).toEqual([]);
    expect(readFileSync(join(project, SEED), "utf8")).toBe(own);
    expect(readFilesLock(project)?.files[SEED]?.tier).toBe("owned");
  });
});

describe("app-owned body limits", () => {
  const SEED = "apps/web/src/lib/server/body-limits.ts";
  const PROXY = "apps/web/src/lib/server/backend-proxy.ts";

  it("creates the owned file once for an existing app and never overwrites it", () => {
    const oldTemplates = join(tmp(), "old-templates");
    cpSync(REPO_TEMPLATES, oldTemplates, { recursive: true });
    const server = join(oldTemplates, "fullstack/apps/web/src/lib/server");
    rmSync(join(server, "body-limits.ts"));
    const proxyPath = join(server, "backend-proxy.ts");
    const current = readFileSync(proxyPath, "utf8");
    expect(current).toContain('import { APP_BODY_LIMITS } from "./body-limits";\n');
    writeFileSync(
      proxyPath,
      current
        .replace('import { APP_BODY_LIMITS } from "./body-limits";\n', "")
        .replace("sortedBodyLimits(APP_BODY_LIMITS)", "sortedBodyLimits([])"),
    );
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: project });
    const manifest = readManifest(project);
    if (!manifest) throw new Error("expected manifest");
    writeManifest(project, { ...manifest, ownedGlobs: manifest.ownedGlobs.filter((glob) => glob !== SEED) });
    expect(existsSync(join(project, SEED))).toBe(false);

    expect(planUpdate(project, REPO_TEMPLATES).changes.find((change) => change.path === SEED)).toMatchObject({
      action: "add",
      tier: "owned",
    });
    const result = applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });

    expect(result.conflicts).toEqual([]);
    expect(readFileSync(join(project, PROXY), "utf8")).toContain('from "./body-limits"');
    expect(readFilesLock(project)?.files[SEED]?.tier).toBe("owned");

    const own =
      'export const APP_BODY_LIMITS: ReadonlyArray<{ pathPrefix: string; maxBytes: number }> = [\n' +
      '  { pathPrefix: "/api/feedback/", maxBytes: 65536 },\n];\n';
    writeFileSync(join(project, SEED), own);
    expect(planUpdate(project, REPO_TEMPLATES).changes.find((change) => change.path === SEED)?.action).toBe("skip");
    applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });
    expect(readFileSync(join(project, SEED), "utf8")).toBe(own);
  });
});

describe("app-owned proxy timeouts", () => {
  const SEED = "apps/web/src/lib/server/proxy-timeouts.ts";
  const PROXY = "apps/web/src/lib/server/backend-proxy.ts";

  it("creates the owned file once for an existing app and never overwrites it", () => {
    const oldTemplates = join(tmp(), "old-templates");
    cpSync(REPO_TEMPLATES, oldTemplates, { recursive: true });
    const server = join(oldTemplates, "fullstack/apps/web/src/lib/server");
    rmSync(join(server, "proxy-timeouts.ts"));
    const proxyPath = join(server, "backend-proxy.ts");
    const current = readFileSync(proxyPath, "utf8");
    expect(current).toContain('import { APP_PROXY_TIMEOUTS } from "./proxy-timeouts";\n');
    writeFileSync(
      proxyPath,
      current
        .replace('import { APP_PROXY_TIMEOUTS } from "./proxy-timeouts";\n', "")
        .replace("sortedProxyTimeouts(APP_PROXY_TIMEOUTS)", "sortedProxyTimeouts([])"),
    );
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: project });
    const manifest = readManifest(project);
    if (!manifest) throw new Error("expected manifest");
    writeManifest(project, { ...manifest, ownedGlobs: manifest.ownedGlobs.filter((glob) => glob !== SEED) });
    expect(existsSync(join(project, SEED))).toBe(false);

    expect(planUpdate(project, REPO_TEMPLATES).changes.find((change) => change.path === SEED)).toMatchObject({
      action: "add",
      tier: "owned",
    });
    const result = applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });

    expect(result.conflicts).toEqual([]);
    expect(readFileSync(join(project, PROXY), "utf8")).toContain('from "./proxy-timeouts"');
    expect(readFilesLock(project)?.files[SEED]?.tier).toBe("owned");

    const own =
      "export const APP_PROXY_TIMEOUTS: ReadonlyArray<{ pathPrefix: string; timeoutMs: number | null }> = [\n" +
      '  { pathPrefix: "/api/file-transfers/", timeoutMs: null },\n];\n';
    writeFileSync(join(project, SEED), own);
    expect(planUpdate(project, REPO_TEMPLATES).changes.find((change) => change.path === SEED)?.action).toBe("skip");
    applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });
    expect(readFileSync(join(project, SEED), "utf8")).toBe(own);
  });
});

describe("app-owned asset paths", () => {
  const SEED = "apps/web/src/lib/server/asset-paths.ts";
  const DECISION = "apps/web/src/lib/server/runtime-context.ts";
  const HOOKS = "apps/web/src/hooks.server.ts";

  // The admin-dashboard layout before the hook consulted an app-owned asset list.
  function templatesWithoutAssetPaths(): string {
    const dir = join(tmp(), "old-templates");
    cpSync(REPO_TEMPLATES, dir, { recursive: true });
    const module = join(dir, "modules/admin-dashboard");
    rmSync(join(module, "files", SEED));
    rmSync(join(module, "files", DECISION));
    rmSync(join(module, "files", "apps/web/src/lib/server/runtime-context.test.ts"));
    const manifestPath = join(module, "module.manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { ownedGlobs: string[] };
    manifest.ownedGlobs = manifest.ownedGlobs.filter((glob) => glob !== SEED);
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    return dir;
  }

  it("creates the owned list once for an existing app and keeps the app's entries", () => {
    const oldTemplates = templatesWithoutAssetPaths();
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: project });
    addModule({ projectRoot: project, module: "admin-dashboard", modulesDir: join(oldTemplates, "modules") });
    expect(existsSync(join(project, SEED))).toBe(false);

    const plan = planUpdate(project, REPO_TEMPLATES);
    expect(plan.changes.find((change) => change.path === SEED)).toMatchObject({ action: "add", tier: "owned" });
    expect(plan.changes.find((change) => change.path === DECISION)?.action).toBe("add");
    applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });

    expect(readFileSync(join(project, SEED), "utf8")).toContain("export const APP_ASSET_PATHS: readonly string[] = [];");
    expect(readFileSync(join(project, HOOKS), "utf8")).toContain("needsRuntimeContext(event, { building, route })");
    expect(readFilesLock(project)?.files[SEED]?.tier).toBe("owned");

    writeFileSync(join(project, SEED), 'export const APP_ASSET_PATHS: readonly string[] = ["/docs"];\n');
    expect(planUpdate(project, REPO_TEMPLATES).changes.find((change) => change.path === SEED)?.action).toBe("skip");
    applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });
    expect(readFileSync(join(project, SEED), "utf8")).toContain('"/docs"');
  });
});

describe("app-owned web extension seams", () => {
  const MODULE_SEEDS = [
    "apps/web/src/lib/server/app-hooks.ts",
    "apps/web/src/lib/server/non-indexable-paths.ts",
    "apps/web/src/lib/admin/app-nav.ts",
  ];
  const VITE_SEED = "apps/web/vite.extensions.ts";
  const STYLE_SEED = "apps/web/src/app.extensions.css";
  const ENV_SEED = "apps/web/src/env.ts";

  // The fullstack and admin-dashboard layouts before they shipped these seams.
  function templatesWithoutSeams(): string {
    const dir = join(tmp(), "old-templates");
    cpSync(REPO_TEMPLATES, dir, { recursive: true });
    const module = join(dir, "modules/admin-dashboard");
    for (const seed of MODULE_SEEDS) rmSync(join(module, "files", seed));
    const manifestPath = join(module, "module.manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { ownedGlobs: string[] };
    manifest.ownedGlobs = manifest.ownedGlobs.filter((glob) => !MODULE_SEEDS.includes(glob));
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    rmSync(join(dir, "fullstack", VITE_SEED));
    rmSync(join(dir, "fullstack", STYLE_SEED));
    rmSync(join(dir, "fullstack", ENV_SEED));
    return dir;
  }

  it("creates each owned seam once for an existing app and keeps the app's version", () => {
    const oldTemplates = templatesWithoutSeams();
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: project });
    addModule({ projectRoot: project, module: "admin-dashboard", modulesDir: join(oldTemplates, "modules") });
    const manifest = readManifest(project);
    if (!manifest) throw new Error("expected manifest");
    writeManifest(project, {
      ...manifest,
      ownedGlobs: manifest.ownedGlobs.filter((glob) => ![VITE_SEED, STYLE_SEED, ENV_SEED].includes(glob)),
    });
    for (const seed of [...MODULE_SEEDS, VITE_SEED, STYLE_SEED, ENV_SEED]) expect(existsSync(join(project, seed))).toBe(false);

    const plan = planUpdate(project, REPO_TEMPLATES);
    for (const seed of [...MODULE_SEEDS, VITE_SEED, STYLE_SEED, ENV_SEED]) {
      expect(plan.changes.find((change) => change.path === seed)).toMatchObject({ action: "add", tier: "owned" });
    }
    const result = applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });

    expect(result.conflicts).toEqual([]);
    expect(readFileSync(join(project, "apps/web/src/hooks.server.ts"), "utf8")).toContain(
      'import { appHandle } from "#lib/server/app-hooks.js";',
    );
    expect(readFileSync(join(project, "apps/web/vite.config.ts"), "utf8")).toContain('from "./vite.extensions.ts"');
    for (const seed of [...MODULE_SEEDS, VITE_SEED, STYLE_SEED, ENV_SEED]) {
      expect(readFilesLock(project)?.files[seed]?.tier).toBe("owned");
    }

    const own = 'export const APP_NON_INDEXABLE_PATHS: readonly string[] = ["/"];\n';
    writeFileSync(join(project, MODULE_SEEDS[1] ?? ""), own);
    rmSync(join(project, VITE_SEED));
    const next = planUpdate(project, REPO_TEMPLATES);
    expect(next.changes.find((change) => change.path === MODULE_SEEDS[1])?.action).toBe("skip");
    expect(next.changes.find((change) => change.path === VITE_SEED)?.action).toBe("skip");
    applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });
    expect(readFileSync(join(project, MODULE_SEEDS[1] ?? ""), "utf8")).toBe(own);
    expect(existsSync(join(project, VITE_SEED))).toBe(false);
  });
});

describe("committed container environment example", () => {
  // The fullstack layout before .env.docker became a local copy of a committed example.
  function templatesWithIgnoredContainerEnv(): string {
    const dir = join(tmp(), "old-templates");
    cpSync(REPO_TEMPLATES, dir, { recursive: true });
    const fullstack = join(dir, "fullstack");
    const example = readFileSync(join(fullstack, "dot-env.docker.example"), "utf8");
    rmSync(join(fullstack, "dot-env.docker.example"));
    writeFileSync(
      join(fullstack, "dot-env.docker"),
      example.replace(/^BETTER_AUTH_SECRET=$/m, "BETTER_AUTH_SECRET=change-me-in-container-min-32-characters"),
    );
    const gitignore = join(fullstack, "dot-gitignore");
    writeFileSync(gitignore, readFileSync(gitignore, "utf8").replace("!.env.docker.example\n", ""));
    return dir;
  }

  it("adds the example, reports the owned .gitignore, and keeps the app's .env.docker", () => {
    const oldTemplates = templatesWithIgnoredContainerEnv();
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: project });
    const localEnv = `${readFileSync(join(project, ".env.docker"), "utf8")}GOOGLE_CLIENT_SECRET=local-only\n`;
    writeFileSync(join(project, ".env.docker"), localEnv);
    expect(existsSync(join(project, ".env.docker.example"))).toBe(false);

    const plan = planUpdate(project, REPO_TEMPLATES);
    expect(plan.changes.find((change) => change.path === ".env.docker.example")?.action).toBe("add");
    const result = applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });

    expect(result.conflicts).toEqual([]);
    expect(readFileSync(join(project, ".env.docker.example"), "utf8")).toMatch(/^BETTER_AUTH_SECRET=$/m);
    // .gitignore is owned: the update names it instead of adding the exception.
    expect(result.review).toEqual([".gitignore"]);
    expect(readFileSync(join(project, ".gitignore"), "utf8")).not.toContain("!.env.docker.example");
    expect(readFileSync(join(project, ".env.docker"), "utf8")).toBe(localEnv);
  });
});

describe("local env files in the lock", () => {
  it("never records them and drops entries an earlier version wrote", () => {
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: REPO_TEMPLATES, targetDir: project });
    const env = "BETTER_AUTH_SECRET=local-only\n";
    writeFileSync(join(project, ".env"), env);
    writeFileSync(join(project, ".env.docker"), env);
    writeFileSync(join(project, "apps/api/.env"), env);
    // Earlier versions recorded the hash of whatever env files were on disk.
    const lockFile = join(project, ".podokit/files.lock");
    const stale = JSON.parse(readFileSync(lockFile, "utf8")) as {
      files: Record<string, { tier: string; outHash: string }>;
    };
    stale.files[".env"] = { tier: "managed", outHash: "sha256:stale" };
    stale.files[".env.docker"] = { tier: "owned", outHash: "sha256:stale" };
    stale.files["apps/api/.env"] = { tier: "managed", outHash: "sha256:stale" };
    writeFileSync(lockFile, `${JSON.stringify(stale, null, 2)}\n`);

    const plan = planUpdate(project, REPO_TEMPLATES);
    expect(plan.changes.filter((change) => change.path.split("/").pop()?.startsWith(".env") &&
      !change.path.endsWith(".example"))).toEqual([]);
    applyUpdate(project, REPO_TEMPLATES);

    const lock = readFileSync(lockFile, "utf8");
    expect(lock).not.toContain('".env"');
    expect(lock).not.toContain('".env.docker"');
    expect(lock).not.toContain('"apps/api/.env"');
    expect(lock).toContain('".env.example"');
    for (const path of [".env", ".env.docker", "apps/api/.env"]) {
      expect(readFileSync(join(project, path), "utf8")).toBe(env);
    }
  });

  it("leaves them out when a module is added or removed", () => {
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: REPO_TEMPLATES, targetDir: project });
    writeFileSync(join(project, ".env"), "SECRET=local-only\n");
    writeFileSync(join(project, ".env.docker"), "SECRET=local-only\n");
    const modulesDir = join(REPO_TEMPLATES, "modules");
    addModule({ projectRoot: project, module: "redis", modulesDir });
    removeModule({ projectRoot: project, module: "redis", modulesDir });
    const files = Object.keys(readFilesLock(project)?.files ?? {});
    const raw = JSON.parse(readFileSync(join(project, ".podokit/files.lock"), "utf8")) as { files: object };
    expect(files).toEqual(Object.keys(raw.files));
    expect(files).not.toContain(".env");
    expect(files).not.toContain(".env.docker");
  });
});

describe("project files applications rewrite", () => {
  const SEEDS = ["README.md", "tests/README.md", ".gitignore", ".env.example", ".env.docker.example", "infra/k3s/**"];

  // Projects generated before these files were owned seeds recorded them as managed.
  function withManagedProjectFiles(dir: string): void {
    const manifest = readManifest(dir)!;
    const ownedGlobs = manifest.ownedGlobs.filter((glob) => !SEEDS.includes(glob));
    writeManifest(dir, { ...manifest, ownedGlobs });
    const lock = computeFilesLock(dir, ownedGlobs, manifest.managedOverrides ?? []);
    writeFilesLock(dir, lock);
  }

  it("turns them into owned seeds without merging the app's edits", () => {
    const oldTemplates = join(tmp(), "old-templates");
    cpSync(REPO_TEMPLATES, oldTemplates, { recursive: true });
    const configMap = join(oldTemplates, "fullstack/infra/k3s/configmap.yaml");
    writeFileSync(configMap, readFileSync(configMap, "utf8").replace(/\n$/, "\n# an earlier version\n"));
    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: dir });
    withManagedProjectFiles(dir);
    expect(readFilesLock(dir)?.files["README.md"]?.tier).toBe("managed");

    const edits: Record<string, string> = {
      "README.md": "# My product\n",
      "tests/README.md": "# How we test\n",
      ".gitignore": `${readFileSync(join(dir, ".gitignore"), "utf8")}dist-cjs/\n`,
      ".env.example": readFileSync(join(dir, ".env.example"), "utf8").replace("PORT=5002", "PORT=6002"),
      "infra/k3s/api-deployment.yaml": "# hand-managed\n",
    };
    for (const [path, content] of Object.entries(edits)) writeFileSync(join(dir, path), content);
    rmSync(join(dir, "infra/k3s/ingress.yaml"));

    const plan = planUpdate(dir, REPO_TEMPLATES);
    const change = (path: string) => plan.changes.find((entry) => entry.path === path);
    for (const path of Object.keys(edits)) {
      expect(change(path)).toMatchObject({ tier: "owned", action: "skip" });
    }
    expect(change("infra/k3s/configmap.yaml")).toMatchObject({ tier: "owned", action: "review" });
    expect(change("infra/k3s/ingress.yaml")).toMatchObject({ tier: "owned", action: "skip" });
    expect(plan.changes.filter((entry) => entry.action === "conflict")).toEqual([]);

    const result = applyUpdate(dir, REPO_TEMPLATES);
    expect(result.review).toEqual(["infra/k3s/configmap.yaml"]);
    for (const [path, content] of Object.entries(edits)) {
      expect(readFileSync(join(dir, path), "utf8")).toBe(content);
      expect(readFilesLock(dir)?.files[path]?.tier).toBe("owned");
    }
    expect(existsSync(join(dir, "infra/k3s/ingress.yaml"))).toBe(false);
    expect(readManifest(dir)?.ownedGlobs).toEqual(expect.arrayContaining(SEEDS));
    expect(planUpdate(dir, REPO_TEMPLATES).changes.filter((entry) => entry.action !== "up-to-date" && entry.action !== "skip"))
      .toEqual([]);
  });
});

describe("development hostname in rendered files", () => {
  it("follows .podokit/dev.json instead of the project name", () => {
    const dir = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: REPO_TEMPLATES, targetDir: dir });
    expect(readFileSync(join(dir, ".env.docker.example"), "utf8")).toContain(
      "CORS_ORIGIN=http://app.localhost,http://localhost\n",
    );
    writeFileSync(
      join(dir, ".podokit/dev.json"),
      `${JSON.stringify({ schemaVersion: 1, hostname: "shop.localhost", webSocketPaths: [], apiPaths: [] }, null, 2)}\n`,
    );

    const { tree } = targetProject(dir, REPO_TEMPLATES);
    const text = (path: string): string => String(tree.get(path)?.content);
    expect(text(".env.docker.example")).toContain("CORS_ORIGIN=http://shop.localhost,http://localhost\n");
    expect(text(".env.docker.example")).toContain("BETTER_AUTH_URL=http://shop.localhost\n");
    expect(text("tests/README.md")).toContain("E2E_BASE_URL=http://shop.localhost ");
    expect(text(".podokit/dev.json")).toBe(readFileSync(join(dir, ".podokit/dev.json"), "utf8"));
  });
});

describe("audit hook registration", () => {
  const AUTH = "apps/api/src/auth/auth.ts";
  const IMPORT = 'import { auditPlugin } from "../audit/audit-hook";';
  const PLUGIN = "plugins.push(auditPlugin());";
  const OLD_IMPORT = 'import { auditAfterHook } from "../audit/audit-hook";';
  const OLD_HOOK = "hooks.after = auditAfterHook;";

  // Earlier audit-log versions set Better Auth's top-level hooks.after, which runs
  // before every plugin's after hooks and saw a pending two-factor sign-in as a
  // finished one.
  function templatesWithTopLevelHook(): string {
    const dir = join(tmp(), "old-templates");
    cpSync(REPO_TEMPLATES, dir, { recursive: true });
    const manifestPath = join(dir, "modules/audit-log/module.manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as { inject: { text: string }[] };
    const replaced = { [IMPORT]: OLD_IMPORT, [PLUGIN]: OLD_HOOK };
    for (const injection of manifest.inject) injection.text = replaced[injection.text] ?? injection.text;
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    return dir;
  }

  function projectWithTopLevelHook(oldTemplates: string): string {
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: project });
    addModule({ projectRoot: project, module: "audit-log", modulesDir: join(oldTemplates, "modules") });
    const auth = readFileSync(join(project, AUTH), "utf8");
    expect(auth).toContain(OLD_IMPORT);
    expect(auth).toContain(OLD_HOOK);
    return project;
  }

  function expectPluginOnly(auth: string): void {
    expect(auth).not.toContain("auditAfterHook");
    expect(auth.split(IMPORT)).toHaveLength(2);
    expect(auth.split(PLUGIN)).toHaveLength(2);
  }

  it("replaces the top-level hook with the plugin in an unedited auth.ts", () => {
    const oldTemplates = templatesWithTopLevelHook();
    const project = projectWithTopLevelHook(oldTemplates);

    const result = applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });

    expect(result.written).toContain(AUTH);
    expect(result.conflicts).toEqual([]);
    expectPluginOnly(readFileSync(join(project, AUTH), "utf8"));
  });

  it("merges the plugin into an auth.ts the application edited", () => {
    const oldTemplates = templatesWithTopLevelHook();
    const project = projectWithTopLevelHook(oldTemplates);
    const authPath = join(project, AUTH);
    writeFileSync(
      authPath,
      readFileSync(authPath, "utf8").replace("const webOrigins = ", "// application note\nconst webOrigins = "),
    );

    const result = applyUpdate(project, REPO_TEMPLATES, { oldTemplatesDir: oldTemplates });

    expect(result.merged).toContain(AUTH);
    expect(result.conflicts).toEqual([]);
    const auth = readFileSync(authPath, "utf8");
    expect(auth).toContain("// application note\nconst webOrigins = ");
    expectPluginOnly(auth);
  });
});

describe("retired deployment keys", () => {
  it("names each profile that still sets a client address key the release derives", () => {
    const dir = tmp();
    mkdirSync(join(dir, ".podokit", "deploy"), { recursive: true });
    writeFileSync(
      join(dir, ".podokit", "deploy", "production.json"),
      JSON.stringify({ runtimeConfig: { RATE_LIMIT_TRUSTED_PROXY_HOPS: "2", TRUSTED_PROXY_HOPS: "2", APP_NAME: "x" } }),
    );
    writeFileSync(join(dir, ".podokit", "deploy", "staging.json"), JSON.stringify({ runtimeConfig: { APP_NAME: "x" } }));
    writeFileSync(join(dir, ".podokit", "deploy", "broken.json"), "{");

    const found = retiredDeploymentKeys(dir);

    expect(found).toEqual([
      { file: ".podokit/deploy/production.json", keys: ["RATE_LIMIT_TRUSTED_PROXY_HOPS", "TRUSTED_PROXY_HOPS"] },
    ]);
    const report = describeRetiredDeploymentKeys(found);
    expect(report).toContain(".podokit/deploy/production.json  runtimeConfig RATE_LIMIT_TRUSTED_PROXY_HOPS, TRUSTED_PROXY_HOPS");
    expect(report).toContain("set exposure.edgeProxies");
    expect(describeRetiredDeploymentKeys(retiredDeploymentKeys(tmp()))).toBe("");
  });
});
