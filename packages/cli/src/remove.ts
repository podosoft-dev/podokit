import { existsSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  renderTemplate,
  removeAtMarker,
  hashContent,
  type JsonObject,
  type TemplateVars,
  type VfsFile,
  type VfsTree,
} from "@podosoft/podokit-template-engine";
import {
  modulePackageOverlays,
  readModuleManifest,
  resolveModuleDir,
  unresolvedModuleMessage,
  type ModuleManifest,
} from "./add";
import {
  DEFAULT_OWNED_GLOBS,
  FILES_LOCK_SCHEMA_VERSION,
  manifestTemplateVars,
  matchGlob,
  nextFilesLock,
  readManifest,
  snapshotLock,
  writeFilesLock,
  writeManifest,
  type LockSnapshot,
} from "./lockfile";
import { renderProjectTemplate } from "./assemble";
import { removeApiPaths, type ApiPathResult } from "./module-api-paths";

export interface RemoveOptions {
  projectRoot: string;
  module: string;
  modulesDir: string;
  /** PodoKit version stamped into the lockfile. Defaults to the CLI version. */
  podokitVersion?: string;
}

export interface RemoveResult {
  module: string;
  /** Module overlay files deleted from the project. */
  removed: string[];
  /** Module files kept because the user edited them (delete manually if desired). */
  keptEdited: string[];
  /** Module files kept because another installed module also ships them. */
  keptShared: string[];
  /** Injection targets whose wiring was removed. */
  unwired: string[];
  /** Direct API paths removed from `.podokit/dev.json` and deployment profiles. */
  apiPaths: ApiPathResult;
}

function readJson(path: string): JsonObject {
  return JSON.parse(readFileSync(path, "utf8")) as JsonObject;
}

function projectName(projectRoot: string): string {
  const pkg = readJson(join(projectRoot, "package.json"));
  return typeof pkg.name === "string" ? pkg.name : "app";
}

/** The files a module writes into a project (dot- convention applied). */
function moduleFiles(moduleDir: string, vars: TemplateVars): VfsTree {
  const filesDir = join(moduleDir, "files");
  return existsSync(filesDir) ? renderTemplate(filesDir, vars) : new Map();
}

/** Whether a file of the project holds what the module ships. */
function isOnDisk(projectRoot: string, path: string, file: VfsFile): boolean {
  return hashContent(readFileSync(join(projectRoot, path))) === hashContent(file.content);
}

/**
 * A lock of PodoKit 1.16.1 or earlier can name an edited file as generated, and
 * this command would delete it. Such a file differs from the module's own, but
 * so does an unedited one of another version, so stop and let `podo update` tell.
 */
function assertEditsKnown(module: string, files: VfsTree, snapshot: LockSnapshot, projectRoot: string): void {
  if (snapshot.previous.schemaVersion >= FILES_LOCK_SCHEMA_VERSION) return;
  const doubtful = [...files].filter(([path, file]) =>
    snapshot.clean.has(path)
    && snapshot.previous.files[path]?.tier !== "owned"
    && !isOnDisk(projectRoot, path, file)
  );
  if (!doubtful.length) return;
  throw new Error(
    `Cannot tell whether you edited these files of "${module}", because PodoKit 1.16.1 or earlier wrote the lock:\n` +
      `${doubtful.map(([path]) => `  - ${path}`).join("\n")}\n` +
      "Nothing was removed. Run podo update --apply first: it finds the files you edited.",
  );
}

/**
 * Remove a previously-added module from a generated project: the inverse of
 * `podo add`. Un-wires the module's marker injections, deletes its overlay files
 * (keeping any the user edited or another installed module also ships), prunes
 * the package.json deps/scripts and .env.example lines it introduced that neither
 * the project's template nor another installed module still needs, then drops it
 * from the manifest and recomputes the lock. Does not cascade: a module still
 * required by another installed module is refused rather than force-removed.
 */
export function removeModule(options: RemoveOptions): RemoveResult {
  const { projectRoot, module, modulesDir } = options;
  const manifest = readManifest(projectRoot);
  if (!manifest) {
    throw new Error("Not a PodoKit project: .podokit/manifest.json not found.");
  }
  if (!manifest.modules.some((m) => m.name === module)) {
    const installed = manifest.modules.map((m) => m.name).join(", ") || "(none)";
    throw new Error(`Module "${module}" is not installed. Installed: ${installed}.`);
  }

  const installedModule = manifest.modules.find((entry) => entry.name === module);
  const moduleDir = resolveModuleDir(installedModule?.packageName ?? module, modulesDir, projectRoot);
  if (!moduleDir) {
    throw new Error(unresolvedModuleMessage(installedModule ?? { name: module }, projectRoot));
  }
  const vars: TemplateVars = {
    projectName: projectName(projectRoot),
    ...manifestTemplateVars(manifest),
  };
  const targetManifest = readModuleManifest(moduleDir, vars);

  // Resolve the manifests of the OTHER installed modules once — used for the
  // requires guard and to decide which files/deps/env are shared.
  const others = manifest.modules
    .filter((m) => m.name !== module)
    .map((m) => {
      const dir = resolveModuleDir(m.packageName ?? m.name, modulesDir, projectRoot);
      return dir ? { name: m.name, dir, manifest: readModuleManifest(dir, vars), record: m } : null;
    })
    .filter((m): m is NonNullable<typeof m> => m !== null);

  // Guard: refuse if another installed module requires this one.
  const selectedCapabilities = Object.entries(targetManifest.provides ?? {})
    .filter(([capability, provider]) =>
      manifest.providers[capability as keyof typeof manifest.providers] === provider
    )
    .map(([capability]) => capability);
  const dependents = others.filter((other) =>
    (other.manifest.requires ?? []).includes(module)
    || (other.manifest.requiresCapabilities ?? []).some((capability) =>
      selectedCapabilities.includes(capability)
    )
  ).map((other) => other.name);
  if (dependents.length) {
    throw new Error(
      `Cannot remove "${module}": required by ${dependents.join(", ")}. Remove ${dependents.length > 1 ? "those" : "that"} first.`,
    );
  }

  const sharedFiles = new Set(others.flatMap((o) => [...moduleFiles(o.dir, vars).keys()]));
  const ownFiles = new Map([...moduleFiles(moduleDir, vars)].filter(([path]) => !sharedFiles.has(path)));
  const lockSnapshot = snapshotLock(projectRoot);
  assertEditsKnown(module, ownFiles, lockSnapshot, projectRoot);

  // 1) un-wire marker injections (idempotent; skips optional/absent).
  const unwired: string[] = [];
  for (const injection of targetManifest.inject ?? []) {
    const target = join(projectRoot, injection.file);
    if (!existsSync(target)) continue;
    const content = readFileSync(target, "utf8");
    const next = removeAtMarker(content, injection.text);
    if (next !== content) {
      writeFileSync(target, next);
      unwired.push(injection.file);
    }
  }

  // 2) delete overlay files, preserving edited and shared ones.
  const removed: string[] = [];
  const keptEdited: string[] = [];
  const keptShared: string[] = [];
  for (const [rel, file] of moduleFiles(moduleDir, vars)) {
    const abs = join(projectRoot, rel);
    if (!existsSync(abs)) continue;
    if (sharedFiles.has(rel)) {
      keptShared.push(rel);
      continue;
    }
    if (!lockSnapshot.clean.has(rel) && !isOnDisk(projectRoot, rel, file)) {
      keptEdited.push(rel);
      continue;
    }
    rmSync(abs);
    pruneEmptyDirs(projectRoot, dirname(rel));
    removed.push(rel);
  }

  // 3) prune package.json deps/scripts this module added that nothing else needs.
  const packages = pruneAppPackage(projectRoot, targetManifest, others, templatePackages(dirname(modulesDir), manifest.template, vars));

  // 4) prune .env.example lines this module added that no other needs.
  pruneEnvExample(projectRoot, targetManifest, others);

  // 5) remove the direct API paths this module contributed that no other declares.
  const sharedApiPaths = new Set(
    others.flatMap((other) => [
      ...(other.manifest.apiPaths ?? []),
      ...(other.record.appliedApiPaths ?? []),
    ]),
  );
  const apiPaths = removeApiPaths(
    projectRoot,
    [...new Set([...(installedModule?.appliedApiPaths ?? []), ...(targetManifest.apiPaths ?? [])])]
      .filter((path) => !sharedApiPaths.has(path))
      .map((path) => ({ module, path })),
  );

  // 6) drop from the manifest (re-number order) and record what was written.
  manifest.modules = manifest.modules
    .filter((m) => m.name !== module)
    .map((m, i) => ({ ...m, order: i }));
  const sharedManagedOverrides = new Set(
    others.flatMap((other) => other.manifest.managedOverrides ?? []),
  );
  const targetManagedOverrides = new Set(targetManifest.managedOverrides ?? []);
  manifest.managedOverrides = (manifest.managedOverrides ?? []).filter(
    (glob) => !targetManagedOverrides.has(glob) || sharedManagedOverrides.has(glob),
  );
  const defaultOwnedGlobs = new Set(DEFAULT_OWNED_GLOBS);
  const sharedOwnedGlobs = new Set(others.flatMap((other) => other.manifest.ownedGlobs ?? []));
  const targetOwnedGlobs = new Set(targetManifest.ownedGlobs ?? []);
  manifest.ownedGlobs = manifest.ownedGlobs.filter(
    (glob) =>
      !targetOwnedGlobs.has(glob) ||
      defaultOwnedGlobs.has(glob) ||
      sharedOwnedGlobs.has(glob) ||
      keptEdited.some((path) => matchGlob(path, glob)),
  );
  writeManifest(projectRoot, manifest);
  writeFilesLock(
    projectRoot,
    nextFilesLock(projectRoot, manifest, lockSnapshot, {
      touched: [...unwired, ...packages, ".env.example"],
      dropped: [...ownFiles.keys()].filter((path) => !existsSync(join(projectRoot, path))),
    }),
  );

  return { module, removed, keptEdited, keptShared, unwired, apiPaths };
}

/** Remove now-empty directories left behind by a deleted file, up to the root. */
function pruneEmptyDirs(projectRoot: string, relDir: string): void {
  let dir = relDir;
  while (dir && dir !== "." && dir !== "/") {
    const abs = join(projectRoot, dir);
    try {
      rmdirSync(abs); // removes only an empty directory; throws otherwise
    } catch {
      return; // not empty (or gone) — stop climbing
    }
    dir = dirname(dir);
  }
}

type PackageSection = "dependencies" | "devDependencies" | "scripts";

/** Reads what the project's template puts into the package.json of an app, such as a dependency a module declares too. */
function templatePackages(
  templatesDir: string,
  template: string,
  vars: TemplateVars,
): (app: string, section: PackageSection) => string[] {
  if (!existsSync(join(templatesDir, template))) return () => [];
  const tree = renderProjectTemplate(templatesDir, template, vars);
  return (app, section) => {
    const file = tree.get(join("apps", app, "package.json"));
    if (!file) return [];
    const pkg = JSON.parse(file.content.toString()) as Partial<Record<PackageSection, Record<string, string>>>;
    return Object.keys(pkg[section] ?? {});
  };
}

function pruneAppPackage(
  projectRoot: string,
  target: ModuleManifest,
  others: { manifest: ModuleManifest }[],
  ofTemplate: (app: string, section: PackageSection) => string[],
): string[] {
  const written: string[] = [];
  for (const [app, declaration] of modulePackageOverlays(target)) {
    const appPkgPath = join(projectRoot, "apps", app, "package.json");
    if (!existsSync(appPkgPath)) continue;
    const keep = (section: PackageSection): Set<string> =>
      new Set([
        ...ofTemplate(app, section),
        ...others.flatMap((other) =>
          Object.keys(modulePackageOverlays(other.manifest).get(app)?.[section] ?? {}),
        ),
      ]);
    const pkg = readJson(appPkgPath);
    let changed = false;
    for (const section of ["dependencies", "devDependencies", "scripts"] as const) {
      const declared = declaration[section];
      const current = pkg[section] as Record<string, string> | undefined;
      if (!declared || !current) continue;
      const shared = keep(section);
      for (const name of Object.keys(declared)) {
        if (shared.has(name)) continue;
        if (name in current) {
          delete current[name];
          changed = true;
        }
      }
      if (current && Object.keys(current).length === 0) delete pkg[section];
    }
    if (!changed) continue;
    writeFileSync(appPkgPath, `${JSON.stringify(pkg, null, 2)}\n`);
    written.push(`apps/${app}/package.json`);
  }
  return written;
}

function pruneEnvExample(
  projectRoot: string,
  target: ModuleManifest,
  others: { manifest: ModuleManifest }[],
): void {
  if (!target.env?.length) return;
  const file = join(projectRoot, ".env.example");
  if (!existsSync(file)) return;
  const shared = new Set(others.flatMap((o) => o.manifest.env ?? []));
  const drop = new Set(target.env.filter((line) => !shared.has(line)));
  if (!drop.size) return;
  const kept = readFileSync(file, "utf8")
    .split("\n")
    .filter((line) => !drop.has(line));
  writeFileSync(file, kept.join("\n"));
}
