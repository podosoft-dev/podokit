import { describe, it, expect, afterEach } from "vitest";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { create } from "./create";
import { addModule, listModules } from "./add";
import {
  computeFilesLock,
  computeDrift,
  readFilesLock,
  readManifest,
  writeFilesLock,
  writeManifest,
} from "./lockfile";
import { applyProviderChange } from "./provider";
import { removeModule } from "./remove";
import { planUpdate } from "./update";
import { templateDiff } from "./template-files";

const REPO_TEMPLATES = resolve(process.cwd(), "..", "..", "templates");
const MODULES = join(REPO_TEMPLATES, "modules");

const created: string[] = [];
function tmp(): string {
  const dir = mkdtempSync(join(tmpdir(), "podokit-add-"));
  created.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function generate(template: string): string {
  const target = join(tmp(), "app");
  create({ name: "app", template, templatesDir: REPO_TEMPLATES, targetDir: target });
  return target;
}

describe("listModules", () => {
  it("includes auth", () => {
    expect(listModules(MODULES).map((m) => m.name)).toContain("auth");
  });
});

describe("turnstile module", () => {
  it("adds the human check and declares its site key in the owned web env file", () => {
    const project = generate("fullstack");
    const result = addModule({ projectRoot: project, module: "turnstile", modulesDir: MODULES });

    for (const path of [
      "apps/api/src/turnstile/turnstile.ts",
      "apps/api/src/turnstile/turnstile.spec.ts",
      "apps/web/src/lib/turnstile.ts",
      "apps/web/src/lib/components/turnstile.svelte",
      "tests/helpers/turnstile.ts",
      "tests/ui/turnstile.ui.spec.ts",
    ]) {
      expect(existsSync(join(project, path)), path).toBe(true);
    }
    const webEnv = readFileSync(join(project, "apps/web/src/env.ts"), "utf8");
    expect(webEnv).toMatch(/\n  PUBLIC_TURNSTILE_SITE_KEY: \{ public: true, .*\n  \/\/ podokit:end:web-env\n/);
    const env = readFileSync(join(project, ".env.example"), "utf8").split("\n");
    for (const line of ["TURNSTILE_SECRET_KEY=", "PUBLIC_TURNSTILE_SITE_KEY=", "TURNSTILE_VERIFY_TIMEOUT_MS=5000"]) {
      expect(env).toContain(line);
    }
    expect(readFileSync(join(project, "AGENTS.md"), "utf8")).toContain("### turnstile");
    expect(result.instructions.join("\n")).toContain("requireHuman");
    // The env file stays the application's: updates never overwrite it.
    expect(readFilesLock(project)?.files["apps/web/src/env.ts"]?.tier).toBe("owned");
    expect(readFilesLock(project)?.files["apps/web/src/lib/components/turnstile.svelte"]?.tier).toBe("managed");
  });

  it("asks for podo update --apply in a project without the web env file", () => {
    const project = generate("fullstack");
    rmSync(join(project, "apps/web/src/env.ts"));

    expect(() => addModule({ projectRoot: project, module: "turnstile", modulesDir: MODULES })).toThrow(
      "Run podo update --apply",
    );
    expect(existsSync(join(project, "apps/api/src/turnstile"))).toBe(false);
  });
});

describe("module project baseline requirements", () => {
  it("stops before mutation when a required baseline file is missing", () => {
    const project = generate("fullstack");
    const readiness = join(
      project,
      "apps/api/src/health/readiness.service.ts",
    );
    rmSync(readiness);

    expect(() =>
      addModule({
        projectRoot: project,
        module: "object-storage-s3",
        modulesDir: MODULES,
      }),
    ).toThrow("Run podo update --apply");
    expect(existsSync(join(project, "apps/api/src/storage"))).toBe(false);
  });

  it("rejects required file paths that escape the project", () => {
    const project = generate("fullstack");
    const modulesDir = join(tmp(), "modules");
    writeFile(
      join(modulesDir, "unsafe", "module.manifest.json"),
      JSON.stringify({
        name: "unsafe",
        description: "test",
        targetApp: "api",
        requiredProjectFiles: ["../outside"],
      }),
    );

    expect(() =>
      addModule({ projectRoot: project, module: "unsafe", modulesDir }),
    ).toThrow("invalid required project file");
  });

  it("stops before mutation when a required baseline contract is stale", () => {
    const project = generate("fullstack");
    const modulesDir = join(tmp(), "modules");
    const baseline = "apps/api/src/config/runtime.ts";
    writeFile(join(project, baseline), "export const runtime = true;\n");
    writeFile(
      join(modulesDir, "contractual", "module.manifest.json"),
      JSON.stringify({
        name: "contractual",
        description: "test",
        targetApp: "api",
        requiredProjectContents: {
          [baseline]: ["export const requiredRuntime = true;"],
        },
      }),
    );
    writeFile(
      join(
        modulesDir,
        "contractual",
        "files/apps/api/src/contractual/contractual.module.ts",
      ),
      "export class ContractualModule {}\n",
    );

    expect(() =>
      addModule({ projectRoot: project, module: "contractual", modulesDir }),
    ).toThrow("Incompatible");
    expect(
      existsSync(
        join(
          project,
          "apps/api/src/contractual/contractual.module.ts",
        ),
      ),
    ).toBe(false);
  });

  it("preflights every required module before applying any overlay", () => {
    const project = generate("fullstack");
    const modulesDir = join(tmp(), "modules");
    writeFile(
      join(modulesDir, "first", "module.manifest.json"),
      JSON.stringify({
        name: "first",
        description: "test",
        targetApp: "api",
      }),
    );
    writeFile(
      join(
        modulesDir,
        "first",
        "files/apps/api/src/first/first.module.ts",
      ),
      "export class FirstModule {}\n",
    );
    writeFile(
      join(modulesDir, "second", "module.manifest.json"),
      JSON.stringify({
        name: "second",
        description: "test",
        targetApp: "api",
        requiredProjectFiles: ["apps/api/src/missing-baseline.ts"],
      }),
    );
    writeFile(
      join(modulesDir, "parent", "module.manifest.json"),
      JSON.stringify({
        name: "parent",
        description: "test",
        targetApp: "api",
        requires: ["first", "second"],
      }),
    );

    expect(() =>
      addModule({ projectRoot: project, module: "parent", modulesDir }),
    ).toThrow("requires a newer PodoKit project baseline");
    expect(
      existsSync(join(project, "apps/api/src/first/first.module.ts")),
    ).toBe(false);
  });
});

describe("provider capability requirements", () => {
  it("adds the selected S3 provider for file upload by default", () => {
    const project = generate("fullstack");
    const result = addModule({ projectRoot: project, module: "file-upload", modulesDir: MODULES });
    expect(result.added).toContain("object-storage-s3");
    expect(readManifest(project)?.modules.map((entry) => entry.name)).toEqual([
      "object-storage-s3",
      "file-upload",
    ]);
  });

  it("adds local object storage after changing the capability selection", () => {
    const project = generate("fullstack");
    applyProviderChange(project, "object-storage", "local");
    const result = addModule({ projectRoot: project, module: "file-upload", modulesDir: MODULES });
    expect(result.added).toContain("object-storage-local");
    expect(result.added).not.toContain("object-storage-s3");
    expect(existsSync(join(project, "apps/api/src/storage-local/storage-local.module.ts"))).toBe(true);
  });

  it("validates provider declarations in manifest v3", () => {
    const project = generate("fullstack");
    const modulesDir = join(tmp(), "modules");
    writeFile(
      join(modulesDir, "invalid-provider", "module.manifest.json"),
      JSON.stringify({
        manifestVersion: 3,
        name: "invalid-provider",
        description: "test",
        targetApp: "api",
        provides: { cache: "unknown" },
      }),
    );
    expect(() => addModule({ projectRoot: project, module: "invalid-provider", modulesDir }))
      .toThrow("declares invalid provider");
  });

  it.each([{ database: ["mysql"] }, { storage: ["s3"] }, { database: [] }, { database: "postgres" }])(
    "rejects the supportedProviders declaration %j",
    (supportedProviders) => {
      const project = generate("fullstack");
      const modulesDir = join(tmp(), "modules");
      writeFile(
        join(modulesDir, "picky", "module.manifest.json"),
        JSON.stringify({ name: "picky", description: "test", targetApp: "api", supportedProviders }),
      );
      expect(() => addModule({ projectRoot: project, module: "picky", modulesDir }))
        .toThrow("declares invalid supportedProviders");
    },
  );
});

describe("modules that work with one database only", () => {
  /** Every file of a project but its installed packages, with its content. */
  function contents(root: string): Record<string, string> {
    return Object.fromEntries(
      readdirSync(root, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile() && !entry.parentPath.startsWith(join(root, "node_modules")))
        .map((entry) => {
          const path = join(entry.parentPath, entry.name);
          return [path, readFileSync(path, "base64")];
        }),
    );
  }

  function sqliteProject(module: string): string {
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: REPO_TEMPLATES, targetDir: project, database: "sqlite" });
    installPackage(project, module);
    return project;
  }

  function installPackage(project: string, module: string): void {
    const name = `podokit-module-${module}`;
    cpSync(resolve(process.cwd(), "..", name), join(project, "node_modules", "@podosoft", name), { recursive: true });
  }

  // Their migrations and queries are PostgreSQL's, and migrate:all failed on SQLite.
  it.each(["blog", "analytics"])("refuses %s on SQLite before writing anything", (module) => {
    const project = sqliteProject(module);
    const before = contents(project);

    expect(() => addModule({ projectRoot: project, module, modulesDir: MODULES })).toThrow(
      new RegExp(`"${module}" does not work with this project's database provider "sqlite"; it supports postgres only\\. Nothing was added\\.`),
    );
    // Not through a module that requires it either.
    const modulesDir = join(tmp(), "modules");
    cpSync(MODULES, modulesDir, { recursive: true });
    writeFile(
      join(modulesDir, "outer", "module.manifest.json"),
      JSON.stringify({ name: "outer", description: "test", targetApp: "api", requires: [module] }),
    );
    expect(() => addModule({ projectRoot: project, module: "outer", modulesDir })).toThrow(`"${module}" does not work`);
    expect(contents(project)).toEqual(before);
  });

  // The app refuses the provider by itself, because DATABASE_PROVIDER can select SQLite later.
  it("tells the app which providers an installed module supports", () => {
    const file = "apps/api/src/config/module-providers.ts";
    const project = generate("fullstack");
    const before = readFileSync(join(project, file), "utf8");
    installPackage(project, "analytics");
    addModule({ projectRoot: project, module: "analytics", modulesDir: MODULES });
    expect(readFileSync(join(project, file), "utf8")).toContain(
      '  // podokit:begin:module-providers\n  "analytics": { "database": ["postgres"] },\n  // podokit:end:module-providers\n',
    );
    expect(planUpdate(project, REPO_TEMPLATES).changes.find((change) => change.path === file)?.action).toBe("up-to-date");
    removeModule({ projectRoot: project, module: "analytics", modulesDir: MODULES });
    expect(readFileSync(join(project, file), "utf8")).toBe(before);

    // A project from before that file gets it, with the line, from podo update.
    rmSync(join(project, file));
    expect(() => addModule({ projectRoot: project, module: "analytics", modulesDir: MODULES })).not.toThrow();
  });

  it("refuses to switch to SQLite while one is installed, and allows the other capabilities", () => {
    const project = generate("fullstack");
    installPackage(project, "analytics");
    addModule({ projectRoot: project, module: "analytics", modulesDir: MODULES });
    const before = contents(project);

    expect(() => applyProviderChange(project, "database", "sqlite", { modulesDir: MODULES })).toThrow(
      /installed module "analytics" does not work with the database provider "sqlite"; it supports postgres only\. Nothing was changed\..*podo remove analytics/,
    );
    expect(contents(project)).toEqual(before);
    expect(applyProviderChange(project, "cache", "memory", { modulesDir: MODULES }).changed).toBe(true);
  });
});

describe("module-declared ownedGlobs", () => {
  it("merges into the manifest so the module's public path stays owned", () => {
    const project = generate("fullstack");
    // a throwaway fixture module that ships a #lib file and declares it owned
    const modulesDir = join(tmp(), "modules");
    const fileRel = "apps/web/src/lib/widget/Widget.svelte";
    writeFile(join(modulesDir, "widget", "files", fileRel), "<p>widget</p>");
    writeFile(
      join(modulesDir, "widget", "module.manifest.json"),
      JSON.stringify({
        name: "widget",
        description: "test",
        targetApp: "web",
        ownedGlobs: ["apps/web/src/lib/widget/**"],
      }),
    );

    const result = addModule({ projectRoot: project, module: "widget", modulesDir });
    expect(result.ownedGlobs).toContain("apps/web/src/lib/widget/**");

    const manifest = JSON.parse(readFileSync(join(project, ".podokit/manifest.json"), "utf8")) as {
      ownedGlobs: string[];
    };
    expect(manifest.ownedGlobs).toContain("apps/web/src/lib/widget/**");
    const lock = JSON.parse(readFileSync(join(project, ".podokit/files.lock"), "utf8")) as {
      files: Record<string, { tier: string }>;
    };
    expect(lock.files[fileRel].tier).toBe("owned");
  });
});

describe("module-declared package overlays", () => {
  it("merges scripts into an app other than targetApp", () => {
    const project = generate("fullstack");
    const modulesDir = join(tmp(), "modules");
    writeFile(
      join(modulesDir, "multi-app", "module.manifest.json"),
      JSON.stringify({
        name: "multi-app",
        description: "test",
        targetApp: "web",
        packageOverlays: { api: { scripts: { "multi:check": "node scripts/check.mjs" } } },
      }),
    );

    const result = addModule({ projectRoot: project, module: "multi-app", modulesDir });
    const apiPkg = JSON.parse(readFileSync(join(project, "apps/api/package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(apiPkg.scripts["multi:check"]).toBe("node scripts/check.mjs");
    expect(result.touched).toContain("apps/api/package.json");
  });
});

describe("adopting an existing owned feature", () => {
  it("preserves owned files by default and adopts only declared managed paths", () => {
    const project = generate("fullstack");
    const modulesDir = join(tmp(), "modules");
    const fileRel = "apps/api/src/blog/legacy.ts";
    writeFile(join(project, fileRel), "legacy\n");
    const projectManifest = readManifest(project)!;
    projectManifest.ownedGlobs.push(fileRel);
    writeManifest(project, projectManifest);
    writeFilesLock(project, computeFilesLock(project, projectManifest.ownedGlobs));

    writeFile(join(modulesDir, "blog", "files", fileRel), "managed\n");
    writeFile(
      join(modulesDir, "blog", "module.manifest.json"),
      JSON.stringify({
        name: "blog",
        description: "test",
        targetApp: "api",
        managedGlobs: ["apps/api/src/blog/**"],
      }),
    );

    const preserved = addModule({ projectRoot: project, module: "blog", modulesDir });
    expect(preserved.preserved).toContain(fileRel);
    expect(readFileSync(join(project, fileRel), "utf8")).toBe("legacy\n");

    const adopted = addModule({ projectRoot: project, module: "blog", modulesDir, adopt: true });
    expect(adopted.adopted).toContain(fileRel);
    expect(readFileSync(join(project, fileRel), "utf8")).toBe("managed\n");
    expect(readManifest(project)?.ownedGlobs).not.toContain(fileRel);
    expect(readFilesLock(project)?.files[fileRel].tier).toBe("managed");
  });
});

describe("lock safety while adding modules", () => {
  it("keeps pre-existing drift and unrelated app files outside the generated baseline", () => {
    const project = generate("fullstack");
    const appModule = "apps/api/src/app.ts";
    const previousEntry = readFilesLock(project)!.files[appModule];
    writeFileSync(join(project, appModule), `${readFileSync(join(project, appModule), "utf8")}\n// app edit\n`);
    const appFile = "apps/api/src/customer-domain.ts";
    writeFile(join(project, appFile), "export const customerDomain = true;\n");

    const modulesDir = join(tmp(), "modules");
    writeFile(
      join(modulesDir, "widget", "module.manifest.json"),
      JSON.stringify({
        name: "widget",
        description: "test",
        targetApp: "api",
        inject: [
          {
            file: appModule,
            marker: "// podokit:end:imports",
            text: 'import { WidgetModule } from "./widget/widget.module";',
          },
        ],
      }),
    );
    writeFile(
      join(modulesDir, "widget", "files/apps/api/src/widget/widget.module.ts"),
      "export class WidgetModule {}\n",
    );

    addModule({ projectRoot: project, module: "widget", modulesDir });

    const lock = readFilesLock(project)!;
    expect(lock.files[appModule].outHash).toBe(previousEntry.outHash);
    expect(lock.files[appFile]).toBeUndefined();
    expect(lock.files["apps/api/src/widget/widget.module.ts"]?.tier).toBe("managed");
    expect(computeDrift(project).drifted).toContain(appModule);
  });
});

describe("external-module resolution", () => {
  function installPackageModule(project: string, pkg: string, manifest: object, fileRel?: string): void {
    const pkgDir = join(project, "node_modules", pkg);
    writeFile(join(pkgDir, "package.json"), JSON.stringify({ name: pkg, version: "1.0.0" }));
    writeFile(join(pkgDir, "module.manifest.json"), JSON.stringify(manifest));
    if (fileRel) writeFile(join(pkgDir, "files", fileRel), "pkg");
  }

  it("resolves and applies a module from an installed @podosoft/podokit-module-* package", () => {
    const project = generate("fullstack");
    const fileRel = "apps/api/src/hello/hello.txt";
    installPackageModule(
      project,
      "@podosoft/podokit-module-hello",
      { manifestVersion: 1, name: "hello", description: "pkg module", targetApp: "api" },
      fileRel,
    );
    // listed alongside the bundled modules
    expect(listModules(MODULES, project).map((m) => m.name)).toContain("hello");
    // applied exactly like a bundled module
    const result = addModule({ projectRoot: project, module: "hello", modulesDir: MODULES });
    expect(result.module).toBe("hello");
    expect(existsSync(join(project, fileRel))).toBe(true);
  });

  it("rejects a module manifest from a newer CLI", () => {
    const project = generate("fullstack");
    installPackageModule(project, "@podosoft/podokit-module-future", {
      manifestVersion: 99,
      name: "future",
      description: "x",
      targetApp: "api",
    });
    expect(() => addModule({ projectRoot: project, module: "future", modulesDir: MODULES })).toThrow(
      /newer PodoKit/,
    );
  });
});

describe("mailer extraction", () => {
  it("auth pulls in the mailer module, which ships a decoupled mail library", () => {
    const project = generate("fullstack");
    const result = addModule({ projectRoot: project, module: "auth", modulesDir: MODULES });
    // auth requires mailer -> auto-added
    expect(result.added).toContain("mailer");
    // mailer ships the mail library without owning a database connection
    expect(existsSync(join(project, "apps/api/src/mail/mailer.ts"))).toBe(true);
    expect(existsSync(join(project, "apps/api/src/mail/db.ts"))).toBe(false);
    expect(readFileSync(join(project, "apps/api/src/mail/mailer.ts"), "utf8")).toContain("setMailConfigStore");
    // auth's email flows go through the mailer module's file
    expect(readFileSync(join(project, "apps/api/src/auth/auth.ts"), "utf8")).toContain('from "../mail/mailer"');
    // nodemailer ships via the mailer module (merged into the api workspace)
    const apiPkg = JSON.parse(readFileSync(join(project, "apps/api/package.json"), "utf8")) as {
      dependencies: Record<string, string>;
      scripts: Record<string, string>;
    };
    expect(apiPkg.dependencies.nodemailer).toBeDefined();
    const manifest = JSON.parse(readFileSync(join(project, ".podokit/manifest.json"), "utf8")) as {
      modules: { name: string }[];
    };
    expect(manifest.modules.map((m) => m.name)).toContain("mailer");
  });
});

describe("app.extensions service slot", () => {
  it("ships an owned extensions file wired into the Elysia app", () => {
    const project = generate("fullstack");
    expect(existsSync(join(project, "apps/api/src/app.extensions.ts"))).toBe(true);
    const app = readFileSync(join(project, "apps/api/src/app.ts"), "utf8");
    expect(app).toContain("configureServices(services)");
    expect(app).toContain("...extensionModules");
    const lock = JSON.parse(readFileSync(join(project, ".podokit/files.lock"), "utf8")) as {
      files: Record<string, { tier: string }>;
    };
    expect(lock.files["apps/api/src/app.extensions.ts"].tier).toBe("owned");
  });
});

function writeFile(path: string, content: string): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

describe("addModule (auth / better-auth)", () => {
  it("overlays files, merges deps, appends env, and wires the request guard", () => {
    const project = generate("fullstack");
    const result = addModule({ projectRoot: project, module: "auth", modulesDir: MODULES });

    expect(result.module).toBe("auth");
    // files overlaid
    expect(existsSync(join(project, "apps/api/src/auth/auth.ts"))).toBe(true);
    expect(existsSync(join(project, "apps/api/src/auth/auth.module.ts"))).toBe(true);
    expect(existsSync(join(project, "apps/api/src/auth/account-issuer-migration.ts"))).toBe(true);
    expect(existsSync(join(project, "apps/api/src/auth/account-issuer-migration.spec.ts"))).toBe(true);
    // deps merged into the api workspace
    const apiPkg = JSON.parse(readFileSync(join(project, "apps/api/package.json"), "utf8")) as {
      dependencies: Record<string, string>;
    };
    const clientPkg = JSON.parse(readFileSync(
      resolve(REPO_TEMPLATES, "..", "packages/api-client/package.json"), "utf8",
    )) as { dependencies: Record<string, string> };
    for (const dependency of ["better-auth", "@better-auth/api-key", "@better-auth/passkey"]) {
      expect(apiPkg.dependencies[dependency]).toBe(clientPkg.dependencies[dependency]);
    }
    expect(apiPkg.dependencies["@better-auth/oauth-provider"]).toBe(apiPkg.dependencies["better-auth"]);
    expect(apiPkg.dependencies["@thallesp/nestjs-better-auth"]).toBeUndefined();
    expect(apiPkg.scripts["auth:configure"]).toBe("bun scripts/configure-auth.mjs");
    expect(apiPkg.scripts["migrate:all"]).toBe("bun scripts/run-migrations.mjs");
    expect(existsSync(join(project, "apps/api/scripts/configure-auth.mjs"))).toBe(true);
    expect(
      readFileSync(join(project, "apps/api/scripts/configure-auth.mjs"), "utf8"),
    ).toMatch(/^#!\/usr\/bin\/env bun$/m);
    // The base launcher behind migrate:all prefers this entry when it exists.
    expect(readFileSync(join(project, "apps/api/scripts/run-migrations.mjs"), "utf8"))
      .toContain('entry("migrate") ?? entry("database/migrate")');
    const migrationSource = readFileSync(join(project, "apps/api/src/migrate.ts"), "utf8");
    expect(migrationSource).toContain("migrateLegacyAccountIssuers");
    expect(migrationSource.indexOf("migrateLegacyAccountIssuers(")).toBeLessThan(
      migrationSource.indexOf("getMigrations(auth.options)"),
    );
    // Creating the Better Auth instance runs its startup schema check, which would
    // report the schema these migrations are about to change, and the auth pool
    // would bound migration statements with its query timeout.
    const imports = migrationSource.split("\n").filter((line) => line.startsWith("import "));
    expect(imports[0]).toBe('import "./auth/maintenance-command";');
    expect(imports).toContain('import { auth } from "./auth/auth";');
    expect(
      readFileSync(join(project, "apps/api/src/auth/maintenance-command.ts"), "utf8"),
    ).toContain("\nstartMaintenanceCommand();");
    expect(readFileSync(join(project, "apps/api/src/auth/auth.ts"), "utf8")).toContain(
      "...(isMaintenanceCommand() ? { database: { validateSchema: false } } : {}),",
    );
    expect(readFileSync(join(project, "apps/api/src/auth/db.ts"), "utf8")).toContain(
      "...(isMaintenanceCommand() ? {} : { query_timeout: env.DB_QUERY_TIMEOUT_MS }),",
    );
    const rootLayout = readFileSync(
      join(project, "apps/web/src/routes/+layout.svelte"),
      "utf8",
    );
    expect(rootLayout).toContain('document.documentElement.dataset.hydrated = "true"');
    const app = readFileSync(join(project, "apps/api/src/app.ts"), "utf8");
    expect(app).toContain("authModule,");
    const authModule = readFileSync(join(project, "apps/api/src/auth/auth.module.ts"), "utf8");
    expect(authModule).toContain("REQUEST_GUARDS");
    expect(authModule).toContain('accessPolicy.register("*", "/api/auth/*", "public")');
    // env example appended
    expect(readFileSync(join(project, ".env.example"), "utf8")).toContain("BETTER_AUTH_SECRET");
    // the module is recorded in the manifest for future `podo update`
    const manifest = JSON.parse(readFileSync(join(project, ".podokit/manifest.json"), "utf8")) as {
      modules: { name: string }[];
    };
    expect(manifest.modules.map((m) => m.name)).toContain("auth");
  });

  it("injects module guidance into AGENTS.md, and tolerates its absence", () => {
    const project = generate("fullstack");
    addModule({ projectRoot: project, module: "auth", modulesDir: MODULES });
    const agents = readFileSync(join(project, "AGENTS.md"), "utf8");
    expect(agents).toContain("### auth (Better Auth + Elysia)");
    expect(agents.match(/<!-- podokit:end:agents-modules -->/g)?.length).toBe(1);

    // an app generated with --no-ai has no AGENTS.md; the optional inject must not throw
    const noAi = join(tmp(), "no-ai");
    create({ name: "app", template: "fullstack", templatesDir: REPO_TEMPLATES, targetDir: noAi, ai: false });
    expect(() => addModule({ projectRoot: noAi, module: "auth", modulesDir: MODULES })).not.toThrow();
  });

  it("is idempotent for wiring when applied twice", () => {
    const project = generate("fullstack");
    addModule({ projectRoot: project, module: "auth", modulesDir: MODULES });
    addModule({ projectRoot: project, module: "auth", modulesDir: MODULES });
    const appModule = readFileSync(join(project, "apps/api/src/app.ts"), "utf8");
    // wiring stays singular
    expect(appModule.match(/authModule,/g)?.length).toBe(1);
    // fenced regions stay intact and singular (injection lands inside them)
    expect(appModule.match(/\/\/ podokit:begin:modules/g)?.length).toBe(1);
    expect(appModule.match(/\/\/ podokit:end:modules/g)?.length).toBe(1);
    const region = appModule.slice(
      appModule.indexOf("// podokit:begin:modules"),
      appModule.indexOf("// podokit:end:modules"),
    );
    expect(region).toContain("authModule,");
  });

  it("rejects an unknown module", () => {
    const project = generate("base");
    expect(() => addModule({ projectRoot: project, module: "nope", modulesDir: MODULES })).toThrow(
      /Unknown module/,
    );
  });

  it("adds bullmq with a separate worker entrypoint and scripts", () => {
    const project = generate("fullstack");
    addModule({ projectRoot: project, module: "bullmq", modulesDir: MODULES });

    expect(existsSync(join(project, "apps/api/src/jobs/jobs.module.ts"))).toBe(true);
    expect(existsSync(join(project, "apps/api/src/jobs/worker.module.ts"))).toBe(true);
    expect(existsSync(join(project, "apps/api/src/main-worker.ts"))).toBe(true);
    // deployment reflects the worker
    expect(existsSync(join(project, "infra/k3s/worker-deployment.yaml"))).toBe(true);
    expect(existsSync(join(project, "infra/docker/worker.compose.example.yml"))).toBe(true);
    const apiPkg = JSON.parse(readFileSync(join(project, "apps/api/package.json"), "utf8")) as {
      dependencies: Record<string, string>;
      scripts: Record<string, string>;
    };
    expect(apiPkg.dependencies.bullmq).toBeDefined();
    expect(apiPkg.scripts["dev:worker"]).toContain("main-worker");
    expect(readFileSync(join(project, "infra/k3s/worker-deployment.yaml"), "utf8")).toContain(
      'command: ["bun", "dist/main-worker.js"]',
    );
    expect(readFileSync(join(project, "apps/api/src/app.ts"), "utf8")).toContain("jobsModule,");
    const jobsModule = readFileSync(join(project, "apps/api/src/jobs/jobs.module.ts"), "utf8");
    expect(jobsModule).toContain('register("jobs", () => queue.ready())');
    expect(jobsModule).toContain('services.supervise("jobs", queue)');
    const connections = readFileSync(join(project, "apps/api/src/jobs/queue.ts"), "utf8");
    expect(connections).toContain("enableOfflineQueue: false");
    expect(connections).toContain("maxRetriesPerRequest: null");
  });

  it("renders Bun commands into module scripts and worker manifests", () => {
    const project = generate("fullstack");
    addModule({ projectRoot: project, module: "bullmq", modulesDir: MODULES });

    const apiPkg = JSON.parse(readFileSync(join(project, "apps/api/package.json"), "utf8")) as {
      scripts: Record<string, string>;
    };
    expect(apiPkg.scripts["start:worker"]).toBe("bun dist/main-worker.js");
    expect(apiPkg.scripts["dev:worker"]).toBe("bun --watch src/main-worker.ts");
    for (const path of [
      "infra/k3s/worker-deployment.yaml",
      "infra/docker/worker.compose.example.yml",
    ]) {
      const source = readFileSync(join(project, path), "utf8");
      expect(source).toContain('command: ["bun", "dist/main-worker.js"]');
      expect(source).not.toContain('{{runtimeCommand}}');
    }
  });

  it("adds object-storage-s3 with provider config, env, and a MinIO compose overlay", () => {
    const project = generate("fullstack");
    addModule({ projectRoot: project, module: "object-storage-s3", modulesDir: MODULES });

    expect(existsSync(join(project, "apps/api/src/storage/storage.service.ts"))).toBe(true);
    expect(existsSync(join(project, "apps/api/src/storage/storage.config.ts"))).toBe(true);
    expect(existsSync(join(project, "infra/docker/minio.compose.yml"))).toBe(true);
    const storageCompose = readFileSync(join(project, "infra/docker/minio.compose.yml"), "utf8");
    expect(storageCompose).toContain("pgsty/silo:RELEASE.2026-09-16T00-00-00Z@sha256:635197cb9f36d01bee221d34d1c7d7960f6a95c48b0b6c01d99cd13bdae51a46");
    expect(storageCompose).toContain("pgsty/mc:RELEASE.2026-09-16T00-00-00Z@sha256:cfc83108c3abb371f8fb84d99c1fdc88f8c237e022409b0081fb7c0a3be634dd");
    expect(storageCompose).toContain('/bin/sh -ec "');
    expect(storageCompose).toContain("mc mb --ignore-existing local/${S3_BUCKET:-podokit};");
    expect(storageCompose).not.toContain("exit 0");
    const apiPkg = JSON.parse(readFileSync(join(project, "apps/api/package.json"), "utf8")) as {
      dependencies: Record<string, string>;
    };
    expect(apiPkg.dependencies["@aws-sdk/client-s3"]).toBeUndefined();
    const env = readFileSync(join(project, ".env.example"), "utf8");
    expect(env).toContain("STORAGE_PROVIDER=minio");
    expect(readFileSync(join(project, "apps/api/src/app.ts"), "utf8")).toContain("storageModule,");
  });

  it("auto-adds a required module (file-upload pulls in object-storage-s3)", () => {
    const project = generate("fullstack");
    const result = addModule({ projectRoot: project, module: "file-upload", modulesDir: MODULES });

    expect(result.added).toContain("object-storage-s3");
    // both modules' files are present
    expect(existsSync(join(project, "apps/api/src/files/files.module.ts"))).toBe(true);
    expect(existsSync(join(project, "apps/api/src/storage/storage.service.ts"))).toBe(true);
    const filesModule = readFileSync(join(project, "apps/api/src/files/files.module.ts"), "utf8");
    expect(filesModule).toContain("t.File");
    // both are wired
    const appModule = readFileSync(join(project, "apps/api/src/app.ts"), "utf8");
    expect(appModule).toContain("filesModule,");
    expect(appModule).toContain("storageModule,");
  });

  it("does not re-add an already-present required module", () => {
    const project = generate("fullstack");
    addModule({ projectRoot: project, module: "object-storage-s3", modulesDir: MODULES });
    const appModulePath = join(project, "apps/api/src/app.ts");
    const storageImport = 'import { storageModule } from "./storage/storage.module";';
    writeFileSync(
      appModulePath,
      readFileSync(appModulePath, "utf8").replace(storageImport, "// intentionally customized"),
    );
    const result = addModule({ projectRoot: project, module: "file-upload", modulesDir: MODULES });
    expect(result.added).not.toContain("object-storage-s3");
    // The manifest is authoritative: a missing or customized first injection
    // must not cause a dependency add to re-overlay the installed module.
    const appModule = readFileSync(appModulePath, "utf8");
    expect(appModule).not.toContain(storageImport);
    expect(appModule.match(/storageModule,/g)?.length).toBe(1);
  });

  it("adds sse with an events stream and wires it", () => {
    const project = generate("fullstack");
    addModule({ projectRoot: project, module: "sse", modulesDir: MODULES });
    expect(existsSync(join(project, "apps/api/src/events/events.module.ts"))).toBe(true);
    expect(existsSync(join(project, "apps/api/src/events/events.service.ts"))).toBe(true);
    expect(existsSync(join(project, "apps/api/src/events-provider-redis/redis-event.bus.ts"))).toBe(true);
    expect(readFileSync(join(project, "apps/api/src/app.ts"), "utf8")).toContain("eventsModule,");
    const apiPkg = JSON.parse(readFileSync(join(project, "apps/api/package.json"), "utf8")) as {
      dependencies: Record<string, string>;
    };
    expect(apiPkg.dependencies["ioredis"]).toBeUndefined();
    const envExample = readFileSync(join(project, ".env.example"), "utf8");
    expect(envExample).toContain("EVENTS_REDIS_CHANNEL=podokit:events");
    expect(envExample).toContain("SSE_MAX_EVENT_BYTES=65536");
    const service = readFileSync(
      join(project, "apps/api/src/events/events.service.ts"),
      "utf8",
    );
    expect(service).toContain("publishAsync(event: EventEnvelope)");
    expect(service).toContain("publishLocal(event: EventEnvelope)");
    expect(service).toContain('this.readiness.register("events"');
    expect(existsSync(join(project, "apps/web/src/lib/events.ts"))).toBe(true);
    const providerModule = readFileSync(
      join(project, "apps/api/src/events-provider-redis/events-redis.module.ts"),
      "utf8",
    );
    expect(providerModule).not.toContain('register("events"');
    expect(providerModule).toContain('services.supervise("events", events)');
  });

  it("adds redis with a client and cache endpoints", () => {
    const project = generate("fullstack");
    addModule({ projectRoot: project, module: "redis", modulesDir: MODULES });
    expect(existsSync(join(project, "apps/api/src/redis/redis.service.ts"))).toBe(true);
    const apiPkg = JSON.parse(readFileSync(join(project, "apps/api/package.json"), "utf8")) as {
      dependencies: Record<string, string>;
    };
    expect(apiPkg.dependencies["ioredis"]).toBeUndefined();
    expect(readFileSync(join(project, "apps/api/src/app.ts"), "utf8")).toContain("redisModule,");
    const redisService = readFileSync(
      join(project, "apps/api/src/redis/redis.service.ts"),
      "utf8",
    );
    expect(redisService).toContain("redisConnectionUrl()");
    expect(redisService).toContain("autoReconnect: false");
    expect(redisService).toContain("withReplyTimeout(send(this.client)");
    expect(readFileSync(join(project, ".env.example"), "utf8")).toContain("# REDIS_COMMAND_TIMEOUT_MS=1000");
    const redisModule = readFileSync(join(project, "apps/api/src/redis/redis.module.ts"), "utf8");
    expect(redisModule).toContain('register("redis", () => redis.ping())');
    expect(redisModule).toContain('services.supervise("redis", redis)');
    expect(redisModule).toContain('"CACHE_UNAVAILABLE"');
  });

  it("job-progress composes the selected jobs and events providers", () => {
    const project = generate("fullstack");
    const result = addModule({ projectRoot: project, module: "job-progress", modulesDir: MODULES });

    expect(result.added).toEqual(expect.arrayContaining(["bullmq", "sse", "events-redis"]));
    expect(result.added).not.toContain("redis");
    expect(existsSync(join(project, "apps/api/src/progress/progress.processor.ts"))).toBe(true);
    // API wiring
    expect(readFileSync(join(project, "apps/api/src/app.ts"), "utf8")).toContain("jobProgressModule,");
    const module = readFileSync(
      join(project, "apps/api/src/progress/job-progress.module.ts"),
      "utf8",
    );
    expect(module).toContain("events.publishAsync");
    expect(module).toContain("{ steps: body.steps ?? 5, ownerId }");
    const worker = readFileSync(
      join(project, "apps/api/src/progress/progress.worker.ts"),
      "utf8",
    );
    expect(worker).toContain("this.queue.process(PROGRESS_JOB");
  });

  it("adds structured pino logging with env and wiring", () => {
    const project = generate("fullstack");
    addModule({ projectRoot: project, module: "logging", modulesDir: MODULES });
    expect(existsSync(join(project, "apps/api/src/logging/logging.module.ts"))).toBe(true);
    const apiPkg = JSON.parse(readFileSync(join(project, "apps/api/package.json"), "utf8")) as {
      dependencies: Record<string, string>;
    };
    expect(apiPkg.dependencies.pino).toBeDefined();
    expect(readFileSync(join(project, ".env.example"), "utf8")).toContain("LOG_LEVEL");
    expect(readFileSync(join(project, "apps/api/src/app.ts"), "utf8")).toContain("loggingModule,");
  });

  it("audit-log composes auth and wires the Elysia audit service + migration", () => {
    const project = generate("fullstack");
    const result = addModule({ projectRoot: project, module: "audit-log", modulesDir: MODULES });

    expect(result.added).toContain("auth");
    expect(existsSync(join(project, "apps/api/src/audit/audit.service.ts"))).toBe(true);
    expect(existsSync(join(project, "apps/api/src/migrations/1720300000000-InitAuditLogs.ts"))).toBe(true);
    expect(readFileSync(join(project, "apps/api/src/app.ts"), "utf8")).toContain("auditModule,");
  });

  it("audit-log registers its auth feature so the audit capability needs the module, and remove takes it out", () => {
    const project = generate("fullstack");
    addModule({ projectRoot: project, module: "auth", modulesDir: MODULES });
    const store = join(project, "apps/api/src/auth/auth-config-store.ts");
    expect(readFileSync(store, "utf8")).toContain("// podokit:begin:auth-feature-modules\n  // podokit:end:auth-feature-modules");

    addModule({ projectRoot: project, module: "audit-log", modulesDir: MODULES });
    expect(readFileSync(store, "utf8")).toContain('  "audit-log",\n  // podokit:end:auth-feature-modules');

    removeModule({ projectRoot: project, module: "audit-log", modulesDir: MODULES });
    expect(readFileSync(store, "utf8")).not.toContain('"audit-log",');
  });

  it("audit-log turns auditing on in the example Kubernetes ConfigMap, and remove takes it out", () => {
    const project = generate("fullstack");
    const configMap = join(project, "infra", "k3s", "configmap.yaml");
    expect(readFileSync(configMap, "utf8")).not.toContain("AUDIT_LOG_ENABLED");

    addModule({ projectRoot: project, module: "audit-log", modulesDir: MODULES });
    expect(readFileSync(configMap, "utf8")).toContain(
      '  AUDIT_LOG_ENABLED: "true"\n  # podokit:end:runtime-config\n',
    );

    removeModule({ projectRoot: project, module: "audit-log", modulesDir: MODULES });
    expect(readFileSync(configMap, "utf8")).not.toContain("AUDIT_LOG_ENABLED");
  });

  it("audit-log still installs when the example Kubernetes manifests were deleted", () => {
    const project = generate("fullstack");
    rmSync(join(project, "infra", "k3s"), { recursive: true });
    addModule({ projectRoot: project, module: "audit-log", modulesDir: MODULES });
    expect(readFileSync(join(project, "apps/api/src/app.ts"), "utf8")).toContain("auditModule,");
  });

  it("rate-limit composes identity dependencies and wires a global throttler guard", () => {
    const project = generate("fullstack");
    const result = addModule({ projectRoot: project, module: "rate-limit", modulesDir: MODULES });

    expect(result.added).toContain("redis");
    expect(result.added).toContain("auth");
    expect(result.added).toContain("api-key-auth");
    expect(existsSync(join(project, "apps/api/src/rate-limit/rate-limit.module.ts"))).toBe(true);
    expect(existsSync(join(project, "apps/api/src/rate-limit/rate-limit.identity.ts"))).toBe(true);
    const envExample = readFileSync(join(project, ".env.example"), "utf8");
    expect(envExample).toContain("RATE_LIMIT_MAX");
    expect(envExample).toContain("RATE_LIMIT_KEY_PREFIX=podokit:rate-limit");
    expect(envExample).toContain("RATE_LIMIT_AUTH_MAX");
    expect(envExample).toContain("RATE_LIMIT_RUNTIME_MAX");
    // The API core resolves the client address; the module no longer has proxy settings.
    expect(envExample).not.toContain("RATE_LIMIT_TRUSTED_PROXY_HOPS");
    expect(envExample).toContain("TRUSTED_PROXY_HOPS=1");
    expect(readFileSync(join(project, "apps/api/src/app.ts"), "utf8")).toContain("rateLimitModule,");
    const rateLimitModule = readFileSync(join(project, "apps/api/src/rate-limit/rate-limit.module.ts"), "utf8");
    expect(rateLimitModule).toContain("CacheRateLimitStorage");
    expect(rateLimitModule).toContain('["/health", "/health/ready", "/api-docs"');
    expect(rateLimitModule).toContain("services.register(RATE_LIMIT_ROUTES, limiter.routes)");
    const routes = readFileSync(join(project, "apps/api/src/rate-limit/rate-limit.routes.ts"), "utf8");
    expect(routes).toContain('pathPrefix: "/api/auth",');
    expect(routes).toContain('method: "GET", pathPrefix: "/api/auth/get-session"');
    expect(routes).toContain('method: "GET", pathPrefix: "/site/settings"');
    expect(rateLimitModule).toContain("RATE_LIMIT_EXCEEDED");
    expect(rateLimitModule).toContain("RATE_LIMIT_UNAVAILABLE");
    expect(rateLimitModule).toContain("REQUEST_GUARDS");
    expect(rateLimitModule).toContain("incrementFixedWindow");
    const identity = readFileSync(
      join(project, "apps/api/src/rate-limit/rate-limit.identity.ts"),
      "utf8",
    );
    expect(identity).not.toContain("REQUEST_IDENTITY");
    expect(identity).toContain('request.headers.get("x-api-key")');
    expect(identity).toContain("better-auth.session_token");
    expect(identity).toContain("timingSafeEqual");
    expect(identity).toContain("RateLimitIdentityExtension");
    expect(identity).toContain("RATE_LIMIT_IDENTITY_EXTENSION");
  });

  it("adopts explicitly managed Redis and rate-limit implementations", () => {
    const project = generate("fullstack");
    const redisPath = "apps/api/src/redis/redis.module.ts";
    const identityPath = "apps/api/src/rate-limit/rate-limit.identity.ts";
    writeFile(join(project, redisPath), "export const legacyRedis = true;\n");
    writeFile(join(project, identityPath), "export const legacyIdentity = true;\n");

    expect(() =>
      addModule({ projectRoot: project, module: "rate-limit", modulesDir: MODULES }),
    ).toThrow("already exists outside PodoKit ownership");

    const adoptedProject = generate("fullstack");
    writeFile(join(adoptedProject, redisPath), "export const legacyRedis = true;\n");
    writeFile(join(adoptedProject, identityPath), "export const legacyIdentity = true;\n");
    const result = addModule({
      projectRoot: adoptedProject,
      module: "rate-limit",
      modulesDir: MODULES,
      adopt: true,
    });

    expect(result.adopted).toEqual(
      expect.arrayContaining([redisPath, identityPath]),
    );
    expect(readFileSync(join(adoptedProject, redisPath), "utf8")).toContain(
      "export const redisModule",
    );
    expect(
      readFileSync(join(adoptedProject, identityPath), "utf8"),
    ).toContain("export class RateLimitIdentity");
    expect(readFilesLock(adoptedProject)?.files[redisPath].tier).toBe("managed");
    expect(readFilesLock(adoptedProject)?.files[identityPath].tier).toBe(
      "managed",
    );
  });

  it("api-key-auth composes auth and wires the machine Elysia route", () => {
    const project = generate("fullstack");
    const result = addModule({ projectRoot: project, module: "api-key-auth", modulesDir: MODULES });

    expect(result.added).toContain("auth");
    expect(existsSync(join(project, "apps/api/src/api-key/api-key.module.ts"))).toBe(true);
    expect(existsSync(join(project, "apps/api/src/api-key/api-key-verifier.ts"))).toBe(true);
    expect(readFileSync(join(project, ".env.example"), "utf8")).toContain("API_KEYS");
    expect(readFileSync(join(project, "apps/api/src/app.ts"), "utf8")).toContain("apiKeyModule,");
  });

  it("admin-dashboard composes auth and overlays the dashboard UI + admin plugin", () => {
    const project = generate("fullstack");
    const result = addModule({ projectRoot: project, module: "admin-dashboard", modulesDir: MODULES });

    expect(result.added).toContain("auth");
    const backendProxy = readFileSync(
      join(project, "apps/web/src/lib/server/backend-proxy.ts"),
      "utf8",
    );
    expect(backendProxy).toContain("export function resolveClientIp");
    expect(
      readFileSync(join(project, "apps/web/src/lib/server/api.ts"), "utf8"),
    ).toContain("resolveClientIp(event.getClientAddress)");
    // web overlay
    expect(existsSync(join(project, "apps/web/src/hooks.server.ts"))).toBe(true);
    expect(existsSync(join(project, "apps/web/src/routes/(auth)/login/+page.svelte"))).toBe(true);
    expect(existsSync(join(project, "apps/web/src/routes/(admin)/+layout.svelte"))).toBe(true);
    expect(existsSync(join(project, "apps/web/src/routes/(app)/+layout.server.ts"))).toBe(true);
    expect(existsSync(join(project, "apps/web/src/routes/(app)/+layout.svelte"))).toBe(false);
    expect(existsSync(join(project, "apps/web/src/lib/components/admin-sidebar.svelte"))).toBe(true);
    expect(existsSync(join(project, "apps/web/src/lib/components/app-sidebar.svelte"))).toBe(false);
    expect(existsSync(join(project, "apps/web/src/lib/components/ui/sidebar/index.ts"))).toBe(true);
    // Public routes remain app-owned, while the managed runtime applies global
    // branding and theme settings through the starter layout's stable slot.
    expect(result.preserved).toEqual(expect.arrayContaining(["apps/web/src/routes/+page.svelte"]));
    const landingPage = readFileSync(join(project, "apps/web/src/routes/+page.svelte"), "utf8");
    expect(landingPage).toContain("API health");
    expect(landingPage).toContain('import AccountMenu from "#lib/components/account-menu.svelte";');
    expect(landingPage).toContain('import LanguageSwitch from "#lib/components/language-switch.svelte";');
    expect(landingPage).toContain('import ThemeToggle from "#lib/components/theme-toggle.svelte";');
    expect(landingPage).toContain("<LanguageSwitch />");
    expect(landingPage).toContain("<ThemeToggle />");
    expect(landingPage).toContain("<AccountMenu user={page.data.user ?? null} />");
    const accountMenu = readFileSync(
      join(project, "apps/web/src/lib/components/account-menu.svelte"),
      "utf8",
    );
    expect(accountMenu).toContain('variant?: "avatar" | "identity"');
    expect(accountMenu).toContain('variant === "identity"');
    expect(accountMenu).not.toContain('from "#lib/components/ui/sidebar/index.js"');
    const playwrightConfig = readFileSync(join(project, "tests/playwright.config.ts"), "utf8");
    expect(playwrightConfig).toContain("loadPlaywrightProjects(coreProjects)");
    expect(playwrightConfig).toContain('teardown: "cleanup"');
    const seedSetup = readFileSync(join(project, "tests/seed.setup.ts"), "utf8");
    expect(seedSetup).toContain('name: "locale"');
    expect(seedSetup).toContain('value: "en"');
    expect(seedSetup).toContain("mkdirSync(dirname(adminState), { recursive: true })");
    const disposableUsers = readFileSync(
      join(project, "tests/helpers/disposable-users.ts"),
      "utf8",
    );
    expect(disposableUsers).toContain("async ({ context, playwright }, use, testInfo)");
    expect(disposableUsers).toContain("playwright.request.newContext");
    expect(disposableUsers).toContain('testInfo.project.name.replace(/-exclusive$/, "") === "api"');
    expect(disposableUsers).toContain("ADMIN.email");
    expect(disposableUsers).toContain("headers: origin");
    expect(disposableUsers).toContain("storageState: await context.storageState()");
    expect(disposableUsers).toContain("await request.dispose()");
    expect(disposableUsers).not.toContain("ownsRequest");
    const impersonationBanner = readFileSync(
      join(project, "apps/web/src/lib/components/impersonation-banner.svelte"),
      "utf8",
    );
    expect(impersonationBanner).toContain("api.auth.admin.stopImpersonating()");
    expect(impersonationBanner).toContain('goto("/admin", { invalidateAll: true })');
    expect(impersonationBanner).not.toContain("error.message");
    const usersCrudSpec = readFileSync(
      join(project, "tests/ui/users-crud.ui.spec.ts"),
      "utf8",
    );
    expect(usersCrudSpec).toContain(
      'getByRole("navigation", { name: "pagination" }).first()',
    );
    const seedTeardown = readFileSync(join(project, "tests/seed.teardown.ts"), "utf8");
    expect(seedTeardown).toContain("if (!existsSync(userBaselineState)) return");
    expect(readFileSync(join(project, "apps/web/src/lib/components/site-runtime.svelte"), "utf8")).toContain("applyTheme");
    const hooks = readFileSync(join(project, "apps/web/src/hooks.server.ts"), "utf8");
    expect(hooks).toContain("needsRuntimeContext(event, { building, route })");
    expect(hooks).toContain('import { routes } from "$app/manifest";');
    expect(readFileSync(join(project, "apps/web/src/lib/server/runtime-context.ts"), "utf8")).toContain(
      'import { APP_ASSET_PATHS } from "./asset-paths";',
    );
    expect(readFileSync(join(project, "apps/web/src/lib/server/asset-paths.ts"), "utf8")).toContain(
      "export const APP_ASSET_PATHS: readonly string[] = [];",
    );
    expect(hooks).toContain('/(<html\\b[^>]*?\\slang=)(["\'])[^"\']*\\2/i');
    expect(hooks).toContain("event.locals.authUnavailable = false");
    expect(hooks).toContain("error.status !== 401");
    expect(hooks).toContain("event.locals.siteUnavailable = false");
    expect(hooks).toContain("Promise.allSettled");
    expect(hooks).toContain("isTemporaryServiceFailure(siteResult.reason)");
    expect(hooks).toContain("cause.statusCode === 408 || cause.statusCode === 429 || cause.statusCode >= 500");
    expect(hooks).toContain('error(503, "Service temporarily unavailable")');
    expect(hooks.indexOf('error(503, "Service temporarily unavailable")')).toBeLessThan(
      hooks.lastIndexOf("const response = await appHandle({"),
    );
    for (const seam of [
      "apps/web/src/lib/server/app-hooks.ts",
      "apps/web/src/lib/server/non-indexable-paths.ts",
      "apps/web/src/lib/admin/app-nav.ts",
    ]) {
      expect(readFilesLock(project)?.files[seam]?.tier).toBe("owned");
    }
    const appTypes = readFileSync(join(project, "apps/web/src/app.d.ts"), "utf8");
    expect(appTypes).toContain("authUnavailable: boolean");
    expect(appTypes).toContain("siteUnavailable: boolean");
    expect(appTypes).toContain("capabilities?: Promise<Capabilities>");
    const protectedLayout = readFileSync(join(project, "apps/web/src/lib/server/protected-layout.ts"), "utf8");
    expect(protectedLayout).toContain("await getCapabilities(event)");
    expect(protectedLayout).not.toContain("/api/account/require-2fa");
    const rootLayout = readFileSync(join(project, "apps/web/src/routes/+layout.server.ts"), "utf8");
    expect(rootLayout.indexOf("requireBackendAvailable(locals)")).toBeLessThan(
      rootLayout.indexOf("redirect(303, `/login?redirect="),
    );
    expect(rootLayout).not.toContain("loadMessages");
    const rootUniversalLayout = readFileSync(join(project, "apps/web/src/routes/+layout.ts"), "utf8");
    expect(rootUniversalLayout).toContain("messages: await loadMessages(data.locale, data.site?.locale)");
    const guards = readFileSync(join(project, "apps/web/src/lib/server/guards.ts"), "utf8");
    expect(guards).toContain('error(503, "Service temporarily unavailable")');
    expect(guards).toContain("export function isPublicPath");
    const setupTwoFactorLoader = readFileSync(
      join(project, "apps/web/src/routes/setup-2fa/+page.server.ts"),
      "utf8",
    );
    expect(setupTwoFactorLoader).toContain('redirect(302, "/account")');
    expect(setupTwoFactorLoader).not.toContain('redirect(302, "/admin")');
    const setupTwoFactorPage = readFileSync(
      join(project, "apps/web/src/routes/setup-2fa/+page.svelte"),
      "utf8",
    );
    expect(setupTwoFactorPage).toContain('goto("/account", { invalidateAll: true })');
    expect(setupTwoFactorPage).toContain('!("totpURI" in data)');
    expect(setupTwoFactorPage).toContain("!data.totpURI");
    expect(setupTwoFactorPage).toContain("!Array.isArray(data.backupCodes)");
    const accountLoader = readFileSync(
      join(project, "apps/web/src/routes/account/+page.server.ts"),
      "utf8",
    );
    expect(accountLoader).toContain("await loadProtectedLayout({ locals, fetch })");
    // i18n: message catalog + language switch
    expect(existsSync(join(project, "apps/web/src/lib/i18n/messages.ts"))).toBe(true);
    expect(existsSync(join(project, "apps/web/src/lib/components/language-switch.svelte"))).toBe(true);
    // admin plugin + bootstrap injected into auth.ts
    const authTs = readFileSync(join(project, "apps/api/src/auth/auth.ts"), "utf8");
    expect(authTs).toContain("plugins.push(admin(");
    expect(authTs).toContain("sendResetPassword");
    expect(authTs).toContain("databaseHooks");
    expect(authTs).toContain("trustedOrigins");
    // env
    expect(readFileSync(join(project, ".env.example"), "utf8")).toContain("ADMIN_EMAILS");
    const apiPkg = JSON.parse(readFileSync(join(project, "apps/api/package.json"), "utf8")) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
      scripts: Record<string, string>;
    };
    expect(apiPkg.dependencies["probe-image-size"]).toBe("^7.4.0");
    expect(apiPkg.devDependencies["@types/multer"]).toBeUndefined();
    expect(apiPkg.devDependencies["@types/probe-image-size"]).toBe("^7.2.5");
    expect(apiPkg.scripts["admin:bootstrap"]).toBe("bun scripts/bootstrap-admin.mjs");
    expect(existsSync(join(project, "apps/api/src/admin.module.ts"))).toBe(true);
    expect(readFileSync(join(project, "apps/api/src/app.ts"), "utf8")).toContain("adminModule,");
    expect(existsSync(join(project, "apps/api/scripts/bootstrap-admin.mjs"))).toBe(true);
    expect(
      readFileSync(join(project, "apps/api/scripts/bootstrap-admin.mjs"), "utf8"),
    ).toMatch(/^#!\/usr\/bin\/env bun$/m);
    const accountPage = readFileSync(
      join(project, "apps/web/src/lib/components/account-page.svelte"),
      "utf8",
    );
    expect(accountPage).toContain("unlinkAccount({ accountId: account.id })");
    expect(accountPage).not.toContain("unlinkAccount({ accountId: account.accountId })");
    expect(accountPage).not.toContain("unlinkAccount({ providerId:");
    expect(accountPage).toContain('!("totpURI" in res)');
    expect(accountPage).toContain("!res.totpURI");
    expect(accountPage).toContain("!Array.isArray(res.backupCodes)");
    expect(readManifest(project)?.managedOverrides).toContain(
      ".claude/skills/podokit-configure-auth/**",
    );
    expect(readManifest(project)?.managedOverrides).toContain(
      "apps/web/src/routes/(admin)/admin/users/+page.server.ts",
    );
    expect(readManifest(project)?.managedOverrides).toContain(
      "apps/web/src/lib/components/ui/input/input.svelte",
    );
    expect(
      readFilesLock(project)?.files[
        ".claude/skills/podokit-configure-auth/SKILL.md"
      ]?.tier,
    ).toBe("managed");
    expect(
      readFilesLock(project)?.files[
        "apps/web/src/routes/(admin)/admin/users/+page.server.ts"
      ]?.tier,
    ).toBe("managed");
    expect(
      readFilesLock(project)?.files[
        "apps/web/src/lib/components/ui/input/input.svelte"
      ]?.tier,
    ).toBe("managed");
    expect(readFilesLock(project)?.files["apps/web/src/routes/+layout.server.ts"]?.tier).toBe(
      "owned",
    );
    expect(
      readManifest(project)?.modules.find((module) => module.name === "admin-dashboard")
        ?.appliedMigrations,
    ).toContain("admin-route-group");
    expect(readFileSync(join(project, "AGENTS.md"), "utf8")).toContain(
      "The `(admin)` route group and `admin-sidebar.svelte` are the admin-console shell",
    );
  });

  it("rejects a project without the target app", () => {
    const empty = tmp(); // no apps/api/package.json
    expect(() => addModule({ projectRoot: empty, module: "auth", modulesDir: MODULES })).toThrow(
      /does not look like a PodoKit project/,
    );
  });
});

describe("provider ordering", () => {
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
      readFileSync(join(MODULES, name, "module.manifest.json"), "utf8"),
    ) as { inject: { marker: string; text: string }[] };
    return manifest.inject.find((entry) => entry.marker === "// podokit:end:modules")!.text;
  }

  function recordedModules(project: string): string[] {
    return [...(readManifest(project)?.modules ?? [])]
      .sort((a, b) => a.order - b.order)
      .map((module) => module.name);
  }

  function expectBefore(project: string, first: string, second: string): void {
    const order = recordedModules(project);
    expect(order.indexOf(first)).toBeGreaterThan(-1);
    expect(order.indexOf(first)).toBeLessThan(order.indexOf(second));
    const app = readFileSync(join(project, "apps/api/src/app.ts"), "utf8");
    expect(app.indexOf(moduleLine(first))).toBeGreaterThan(-1);
    expect(app.indexOf(moduleLine(first))).toBeLessThan(app.indexOf(moduleLine(second)));
  }

  it.each([
    { module: "sse", providers: ["events-redis"] },
    { module: "file-upload", providers: ["object-storage-s3"] },
    { module: "rate-limit", providers: ["redis"] },
    { module: "job-progress", providers: ["bullmq", "events-redis"] },
  ])("adds $providers.0 ahead of an installed $module that requires it", ({ module, providers }) => {
    const oldTemplates = templatesWithoutCapabilityRequirements();
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: project });
    addModule({ projectRoot: project, module, modulesDir: join(oldTemplates, "modules") });

    for (const provider of providers) {
      addModule({ projectRoot: project, module: provider, modulesDir: MODULES });
      expectBefore(project, provider, module);
    }
    expect(readManifest(project)?.modules.map((entry) => entry.order).sort((a, b) => a - b))
      .toEqual(recordedModules(project).map((_, index) => index));
    // The written wiring matches what update assembles for the same module order.
    const plan = planUpdate(project, REPO_TEMPLATES);
    expect(plan.changes.find((change) => change.path === "apps/api/src/app.ts")?.action).toBe("up-to-date");
    expect(templateDiff(project, REPO_TEMPLATES, [".env.example"]).files[0]?.status).toBe("same");
  });

  it("adds the missing provider first when a dependent module is added again", () => {
    const oldTemplates = templatesWithoutCapabilityRequirements();
    const project = join(tmp(), "app");
    create({ name: "app", template: "fullstack", templatesDir: oldTemplates, targetDir: project });
    addModule({ projectRoot: project, module: "sse", modulesDir: join(oldTemplates, "modules") });

    const result = addModule({ projectRoot: project, module: "sse", modulesDir: MODULES });

    expect(result.added).toEqual(["events-redis"]);
    expect(recordedModules(project)).toEqual(["events-redis", "sse"]);
    expectBefore(project, "events-redis", "sse");
  });

  it("orders a switched provider ahead of the modules that use it", () => {
    const project = generate("fullstack");
    addModule({ projectRoot: project, module: "sse", modulesDir: MODULES });
    addModule({ projectRoot: project, module: "logging", modulesDir: MODULES });

    applyProviderChange(project, "events", "memory", { modulesDir: MODULES });

    expect(recordedModules(project)).toEqual(["events-redis", "events-memory", "sse", "logging"]);
    expectBefore(project, "events-memory", "sse");
  });

  it("records nested requirements in the order they were applied", () => {
    const project = generate("fullstack");
    const result = addModule({ projectRoot: project, module: "rate-limit", modulesDir: MODULES });
    expect(result.added).toEqual(["mailer", "auth", "api-key-auth", "redis"]);
    expect(recordedModules(project)).toEqual([
      "mailer",
      "auth",
      "api-key-auth",
      "redis",
      "rate-limit",
    ]);
  });
});

describe("admin bootstrap command", () => {
  it.each(["postgres", "sqlite"] as const)(
    "builds every runtime entry the script loads on %s",
    (database) => {
      const project = join(tmp(), "app");
      create({ name: "app", template: "fullstack", templatesDir: REPO_TEMPLATES, targetDir: project, database });
      addModule({ projectRoot: project, module: "admin-dashboard", modulesDir: MODULES });
      const api = join(project, "apps/api");
      const script = readFileSync(join(api, "scripts/bootstrap-admin.mjs"), "utf8");
      const build = readFileSync(join(api, "scripts/build.mjs"), "utf8");

      // Bun bundles only the build targets, so every compiled module the script
      // imports must be a top-level target whose source the module ships.
      const compiled = [...script.matchAll(/["']\.\.\/dist\/([^"']+)\.js["']/g)].map((match) => match[1]!);
      expect(compiled.length).toBeGreaterThan(0);
      for (const entry of compiled) {
        const outdir = dirname(`dist/${entry}`);
        expect(build).toContain(`{ entrypoint: "src/${entry}.ts", outdir: "${outdir}" }`);
        expect(existsSync(join(api, `src/${entry}.ts`))).toBe(true);
      }
      for (const [, source] of script.matchAll(/["']\.\.\/(src\/[^"']+\.ts)["']/g)) {
        expect(existsSync(join(api, source!))).toBe(true);
      }

      const used = /const \{([^}]+)\} = runtime;/.exec(script)?.[1]
        ?.split(",")
        .map((name) => name.trim())
        .filter(Boolean) ?? [];
      expect(used.length).toBeGreaterThan(0);
      const runtimeSource = readFileSync(join(api, `src/${compiled[0]}.ts`), "utf8");
      for (const name of used) {
        expect(runtimeSource).toMatch(
          new RegExp(`export (?:async function|function|const) ${name}\\b|export \\{[^}]*\\b${name}\\b[^}]*\\}`),
        );
      }
    },
  );
});

describe("app-owned public paths", () => {
  it("seeds an owned public path list that the managed guards read", () => {
    const project = generate("fullstack");
    addModule({ projectRoot: project, module: "admin-dashboard", modulesDir: MODULES });
    const seed = "apps/web/src/lib/server/public-paths.ts";
    expect(readFileSync(join(project, seed), "utf8")).toContain(
      "export const APP_PUBLIC_PATHS: readonly string[] = [];",
    );
    expect(readFilesLock(project)?.files[seed]?.tier).toBe("owned");
    expect(readFileSync(join(project, "apps/web/src/lib/server/guards.ts"), "utf8")).toContain(
      '  "/maintenance",\n  ...APP_PUBLIC_PATHS,\n',
    );
  });
});
