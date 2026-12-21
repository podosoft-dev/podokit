import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { TemplateVars, VfsTree } from "@podosoft/podokit-template-engine";
import {
  listModules,
  modulePackageOverlays,
  readModuleManifest,
  resolveModule,
  unresolvedModuleMessage,
} from "./add";
import { assembleProject, modulePaths } from "./assemble";
import { hashFile } from "./file-content";
import {
  FILES_LOCK_SCHEMA_VERSION,
  manifestTemplateVars,
  podokitVersion,
  providerTemplateVars,
  type FilesLock,
  type ManifestModule,
  type PodokitManifest,
} from "./lockfile";
import { installAdvice, installPackage, PackageUnavailableError, type InstalledPackage } from "./registry";
import { compareVersions, isExactVersion } from "./versions";

/**
 * A project as the versions that the manifest records generated it: the base of
 * every 3-way merge, and the proof for a lock of an earlier version.
 */

const CLI_PACKAGE = "@podosoft/podokit";

/** A template set to merge against, and how to dispose of it. */
export interface PreviousTemplates {
  dir: string;
  cleanup(): void;
}

/** Where the earlier versions come from. */
export interface PreviousSources {
  /**
   * Templates for the version the project is currently on, for 3-way merges.
   * Without it, the update uses the installed templates when the project is on
   * the installed version and otherwise fetches that version's.
   */
  oldTemplatesDir?: string;
  /** Fetches the templates a published PodoKit version ships. Defaults to npm. */
  fetchTemplates?: (version: string) => PreviousTemplates;
  /** Preinstalled previous external modules. Primarily useful for offline updates. */
  oldExternalModulesRoot?: string;
  /** Fetches one release of an external module. Defaults to npm. */
  fetchModule?: (packageName: string, version: string) => InstalledPackage;
}

export interface RecordedProject {
  tree: VfsTree;
  /**
   * Why nobody can tell what was generated for a path: it belongs to a module
   * whose recorded version cannot be had, and the installed version, which
   * stands in for it in `tree`, does not generate what the lock records.
   */
  doubt(path: string, recordedHash: string | undefined): string | null;
  /** The modules that the installed version stands in for, each with the reason. */
  unavailable: ReadonlyMap<string, string>;
}

/** The first line of an error, without the advice that follows it. */
export function firstLine(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return message.split("\n")[0] ?? message;
}

/** Install a published PodoKit CLI into a temporary directory and return its templates. */
export function publishedTemplates(version: string): PreviousTemplates {
  if (!isExactVersion(version)) {
    throw new Error(`"${version}" is not a published ${CLI_PACKAGE} version.`);
  }
  const { root, cleanup } = installPackage(CLI_PACKAGE, version);
  const dir = join(root, "node_modules", ...CLI_PACKAGE.split("/"), "dist", "templates");
  if (existsSync(dir)) return { dir, cleanup };
  cleanup();
  throw new PackageUnavailableError(`${CLI_PACKAGE}@${version} ships no templates`);
}

function givenTemplates(dir: string): PreviousTemplates {
  return { dir, cleanup: () => {} };
}

/**
 * The templates the project's edited managed files were generated from, which
 * a 3-way merge needs as its base: `--from` when given, the installed ones when
 * the project is on the installed version, and the recorded version's otherwise.
 */
function mergeBaseTemplates(
  recordedVersion: string,
  templatesDir: string,
  options: PreviousSources,
  paths: string[],
): PreviousTemplates {
  if (options.oldTemplatesDir) return givenTemplates(options.oldTemplatesDir);
  if (recordedVersion === podokitVersion()) return givenTemplates(templatesDir);
  try {
    return (options.fetchTemplates ?? publishedTemplates)(recordedVersion);
  } catch (error) {
    throw new Error(
      `${error instanceof Error ? error.message : String(error)}\n` +
        `The 3-way merge of these edited files needs the templates of ${recordedVersion}, ` +
        `the version this project was last generated or updated with:\n${paths
          .map((path) => `  - ${path}`)
          .join("\n")}\n` +
        `Nothing was written. ${installAdvice(error)}, or pass that version's templates with --from <dir>.`,
    );
  }
}

/**
 * The templates to check a lock of an earlier version against. The installed
 * ones are no proof between equal version numbers, because another build may have
 * generated the project; they serve when that version cannot be fetched.
 */
function recordedTemplates(
  recordedVersion: string,
  templatesDir: string,
  options: PreviousSources,
): PreviousTemplates {
  if (options.oldTemplatesDir) return givenTemplates(options.oldTemplatesDir);
  try {
    return (options.fetchTemplates ?? publishedTemplates)(recordedVersion);
  } catch (error) {
    if (recordedVersion === podokitVersion()) return givenTemplates(templatesDir);
    throw new Error(
      `${error instanceof Error ? error.message : String(error)}\n` +
        `PodoKit 1.16.1 or earlier wrote this project's lock. Its podo provider set and podo remove recorded files ` +
        `you edited, and files of your own, as generated, so this update needs the templates of ${recordedVersion} ` +
        "to tell which ones it may write.\n" +
        `Nothing was written. ${installAdvice(error)}, or pass that version's templates with --from <dir>.`,
    );
  }
}

/** Fetches what the project records and assembles it. `paths` are the files to merge, for the error message. */
export function recordedProject(
  projectRoot: string,
  templatesDir: string,
  { manifest, lock }: { manifest: PodokitManifest; lock: FilesLock },
  options: PreviousSources,
  paths: string[] = [],
): RecordedProject {
  const trusted = lock.schemaVersion >= FILES_LOCK_SCHEMA_VERSION;
  const base = trusted
    ? mergeBaseTemplates(manifest.podokitVersion, templatesDir, options, paths)
    : recordedTemplates(manifest.podokitVersion, templatesDir, options);
  const modules = recordedModules(projectRoot, templatesDir, manifest, base.dir, trusted, options);
  try {
    if (options.oldTemplatesDir && !existsSync(join(base.dir, manifest.template))) {
      throw new Error(
        `${options.oldTemplatesDir} has no "${manifest.template}" template. Pass the directory that holds it, ` +
          `such as dist/templates of ${CLI_PACKAGE}@${manifest.podokitVersion}.`,
      );
    }
    const tree = assembleProject({
      templatesDir: base.dir,
      template: manifest.template,
      answers: recordedTemplateVars(manifest),
      modules: manifest.modules,
      projectRoot,
      moduleDir: modules.dir,
    });
    if (!trusted) forgetRemovedPackages(projectRoot, lock, manifest.modules, base.dir, tree);
    return {
      tree,
      unavailable: modules.unavailable,
      doubt: (path, recordedHash) => {
        const generated = tree.get(path);
        if (recordedHash && generated && hashFile(generated.content) === recordedHash) return null;
        return modules.uncertain.get(path) ?? null;
      },
    };
  } finally {
    modules.cleanup();
    base.cleanup();
  }
}

/**
 * The values that the project's version rendered its templates with. The manifest
 * has them, the toolchain's included: this version's own name another Bun release.
 */
function recordedTemplateVars(manifest: PodokitManifest): TemplateVars {
  return { ...manifestTemplateVars(manifest), ...manifest.answers, ...providerTemplateVars(manifest.providers) };
}

interface RecordedModules {
  /** The directory of a module at the version the project has its files of. */
  dir(module: ManifestModule): string;
  unavailable: Map<string, string>;
  /** The paths of those modules, each with the reason. */
  uncertain: Map<string, string>;
  cleanup(): void;
}

/**
 * The PodoKit version whose files of a bundled module the project has. An update
 * brings every module to its own version and records that one; a module that a
 * newer CLI added since has the files of that CLI.
 */
function bundledVersion(manifest: PodokitManifest, { addedWith }: ManifestModule): string {
  return addedWith && compareVersions(addedWith, manifest.podokitVersion) > 0 ? addedWith : manifest.podokitVersion;
}

function recordedModules(
  projectRoot: string,
  templatesDir: string,
  manifest: PodokitManifest,
  baseDir: string,
  trusted: boolean,
  options: PreviousSources,
): RecordedModules {
  const fetched = new Map<string, PreviousTemplates | Error>();
  const open: { cleanup(): void }[] = [];
  const unavailable = new Map<string, string>();
  const uncertain = new Map<string, string>();

  const templatesOf = (version: string): string => {
    if (version === manifest.podokitVersion) return baseDir;
    if (trusted && version === podokitVersion()) return templatesDir;
    let templates = fetched.get(version);
    if (!templates) {
      try {
        templates = (options.fetchTemplates ?? publishedTemplates)(version);
        open.push(templates);
      } catch (error) {
        templates = error instanceof Error ? error : new Error(String(error));
      }
      fetched.set(version, templates);
    }
    if (!(templates instanceof Error)) return templates.dir;
    if (version === podokitVersion()) return templatesDir;
    throw templates;
  };

  const externalDir = (packageName: string, version: string, installed: ReturnType<typeof resolveModule>): string => {
    if (options.oldExternalModulesRoot) {
      const given = resolveModule(packageName, join(baseDir, "modules"), options.oldExternalModulesRoot);
      if (given?.moduleVersion === version) return given.dir;
      throw new Error(`The given previous external modules have ${packageName} at ${given?.moduleVersion ?? "no version"}`);
    }
    if (installed?.moduleVersion === version) return installed.dir;
    const release = (options.fetchModule ?? installPackage)(packageName, version);
    open.push(release);
    const resolved = resolveModule(packageName, join(baseDir, "modules"), release.root);
    if (resolved?.moduleVersion === version) return resolved.dir;
    throw new Error(`${packageName}@${version} is not a PodoKit module`);
  };

  return {
    unavailable,
    uncertain,
    cleanup: () => {
      for (const source of open) source.cleanup();
    },
    dir: (module) => {
      const installed = resolveModule(module.packageName ?? module.name, join(templatesDir, "modules"), projectRoot);
      try {
        if (module.packageName && module.moduleVersion) {
          return externalDir(module.packageName, module.moduleVersion, installed);
        }
        const version = bundledVersion(manifest, module);
        const resolved = resolveModule(module.name, join(templatesOf(version), "modules"), projectRoot);
        if (resolved) return resolved.dir;
        throw new Error(`The templates of ${CLI_PACKAGE}@${version} do not have the module "${module.name}"`);
      } catch (error) {
        if (!installed) throw new Error(unresolvedModuleMessage(module, projectRoot));
        const reason = firstLine(error);
        unavailable.set(module.name, reason);
        for (const path of modulePaths(installed.dir, manifestTemplateVars(manifest))) uncertain.set(path, reason);
        return installed.dir;
      }
    },
  };
}

/**
 * Up to 1.16.1 `podo remove` also took out packages that the template declares
 * itself, such as pino with the logging module, and recorded the result. Takes
 * those out of the old tree too, so that the update puts them back instead of
 * taking their absence for an edit.
 */
function forgetRemovedPackages(
  projectRoot: string,
  { files }: FilesLock,
  installed: ManifestModule[],
  oldTemplatesDir: string,
  oldTree: VfsTree,
): void {
  const removed = new Map<string, Set<string>>();
  const modulesDir = join(oldTemplatesDir, "modules");
  for (const { name } of listModules(modulesDir)) {
    if (installed.some((module) => module.name === name)) continue;
    for (const [app, overlay] of modulePackageOverlays(readModuleManifest(join(modulesDir, name)))) {
      const path = `apps/${app}/package.json`;
      const packages = Object.keys({ ...overlay.dependencies, ...overlay.devDependencies });
      removed.set(path, new Set([...(removed.get(path) ?? []), ...packages]));
    }
  }
  for (const [path, packages] of removed) {
    const generated = oldTree.get(path)?.content.toString();
    const current = packageNames(join(projectRoot, path));
    if (generated === undefined || !current || files[path]?.outHash === hashFile(generated)) continue;
    const base = JSON.parse(generated) as PackageDependencies;
    for (const declared of [base.dependencies, base.devDependencies]) {
      for (const name of Object.keys(declared ?? {})) {
        if (packages.has(name) && !current.has(name)) delete declared?.[name];
      }
    }
    oldTree.set(path, { content: `${JSON.stringify(base, null, 2)}\n`, text: true });
  }
}

interface PackageDependencies {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
}

/** The packages a package.json names, or null when there is none that can be read. */
function packageNames(file: string): Set<string> | null {
  if (!existsSync(file)) return null;
  try {
    const { dependencies, devDependencies } = JSON.parse(readFileSync(file, "utf8")) as PackageDependencies;
    return new Set(Object.keys({ ...dependencies, ...devDependencies }));
  } catch {
    return null;
  }
}
