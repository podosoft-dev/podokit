import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
import {
  insertAtMarker,
  mergePackageJson,
  renderTemplate,
  renderTokens,
  type JsonObject,
  type TemplateVars,
} from "@podosoft/podokit-template-engine";
import {
  isProviderCapability,
  isProviderName,
  PROVIDER_CAPABILITIES,
  type ProviderCapability,
  type ProviderSelections,
} from "@podosoft/podokit-runtime";
import {
  manifestTemplateVars,
  matchGlob,
  readFilesLock,
  readManifest as readProjectManifest,
  recordModules,
  snapshotLock,
  writeManifest,
  type ManifestModuleInput,
} from "./lockfile";
import { parseApiPaths } from "./api-paths";
import { hashFile, withLineFeeds } from "./file-content";
import { addApiPaths, type ApiPathResult } from "./module-api-paths";
import { withEntries } from "./json-merge";
import { ownersEntries } from "./module-entries";
import { asOneChange, isChangedSinceKill, parseProjectJson, readProjectJson, type Notify } from "./project-files";
import {
  editsDoNotMerge,
  generatedFiles,
  stageProject,
  type EditOptions,
  type GeneratedFiles,
  type StagedProject,
} from "./owner-edits";

interface Injection {
  file: string;
  marker: string;
  text: string;
  /** Skip (instead of failing) if the target file or marker is absent. */
  optional?: boolean;
}

/** Highest `module.manifest.json` schema version this CLI understands. A package
 *  module declaring a higher version is rejected rather than mis-applied. */
export const SUPPORTED_MANIFEST_VERSION = 4;

export interface ModuleRuntimeConstraints {
  /** Maximum safe API replicas for process-local providers. */
  maxApiReplicas?: number;
  /** Whether jobs must execute inside the API process. */
  embeddedWorker?: boolean;
}

export interface ModulePathMove {
  /** Project-relative file or directory path from an older module layout. */
  from: string;
  /** Project-relative destination. Existing files are never overwritten. */
  to: string;
}

export interface ModuleTextReplacement {
  /** Destination path after all migration moves have been applied. */
  path: string;
  /** Exact text expected in the existing generated file. */
  from: string;
  /** Replacement text written while preserving every other local edit. */
  to: string;
  /** Required number of matches. A mismatch aborts the migration atomically. */
  expected: number;
}

export interface ModuleMigration {
  /** Stable module-local identifier recorded after a successful apply. */
  id: string;
  /** File or directory moves performed as one atomic migration. */
  moves: ModulePathMove[];
  /** Optional exact rewrites needed after a move, such as renamed imports. */
  replacements?: ModuleTextReplacement[];
}

export interface ModuleManifest {
  /** Manifest schema version. Absent (bundled modules) means "same as the CLI". */
  manifestVersion?: number;
  name: string;
  description: string;
  requires?: string[];
  /** Runtime capabilities that must have an implementation module installed. */
  requiresCapabilities?: ProviderCapability[];
  /** Provider implementations supplied by this module. */
  provides?: Partial<Record<ProviderCapability, string>>;
  /**
   * The only providers this module works with, per capability, such as
   * `{ "database": ["postgres"] }`. A capability left out takes any provider.
   */
  supportedProviders?: Partial<Record<ProviderCapability, string[]>>;
  /** Deployment restrictions introduced by this implementation. */
  runtimeConstraints?: ModuleRuntimeConstraints;
  targetApp: string;
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
  /** Extra package.json overlays keyed by app name. Use when a module's files
   *  span more than its primary targetApp. */
  packageOverlays?: Record<string, PackageOverlay>;
  env?: string[];
  inject?: Injection[];
  instructions?: string[];
  /** App-relative globs this module's files should own (durably user-editable,
   *  never touched by `podo update`). Merged into the project's ownedGlobs so
   *  they survive lock recompute. Use for public presentation pages a consumer
   *  restyles, while keeping the module's `#lib` logic managed. */
  ownedGlobs?: string[];
  /** Paths that an existing app may explicitly hand back to this module with
   *  `podo add --adopt`. Broad app-owned route globs are never removed. */
  managedGlobs?: string[];
  /** Module files that remain update-managed even when a broad default glob
   *  (for example `.claude/**`) would otherwise classify them as owned. */
  managedOverrides?: string[];
  /** Idempotent path migrations applied by `podo update --apply`. */
  migrations?: ModuleMigration[];
  /** Baseline files that must already exist before this module can be applied. */
  requiredProjectFiles?: string[];
  /** Stable source contracts that must be present in generated baseline files. */
  requiredProjectContents?: Record<string, string[]>;
  /**
   * Path prefixes under /api/ that the gateway must send straight to the API,
   * such as routes taking bodies above the web server's BODY_SIZE_LIMIT. Merged
   * into `.podokit/dev.json` and every deployment profile.
   */
  apiPaths?: string[];
}

export interface PackageOverlay {
  dependencies?: Record<string, string>;
  devDependencies?: Record<string, string>;
  scripts?: Record<string, string>;
}

/** Return the legacy targetApp package fields plus any additional app overlays. */
export function modulePackageOverlays(manifest: ModuleManifest): Map<string, PackageOverlay> {
  const overlays = new Map<string, PackageOverlay>();
  const merge = (app: string, overlay: PackageOverlay): void => {
    const current = overlays.get(app) ?? {};
    overlays.set(app, {
      ...(current.dependencies || overlay.dependencies
        ? { dependencies: { ...current.dependencies, ...overlay.dependencies } }
        : {}),
      ...(current.devDependencies || overlay.devDependencies
        ? { devDependencies: { ...current.devDependencies, ...overlay.devDependencies } }
        : {}),
      ...(current.scripts || overlay.scripts
        ? { scripts: { ...current.scripts, ...overlay.scripts } }
        : {}),
    });
  };

  if (manifest.dependencies || manifest.devDependencies || manifest.scripts) {
    merge(manifest.targetApp, {
      dependencies: manifest.dependencies,
      devDependencies: manifest.devDependencies,
      scripts: manifest.scripts,
    });
  }
  for (const [app, overlay] of Object.entries(manifest.packageOverlays ?? {})) merge(app, overlay);
  return overlays;
}

export interface AddOptions extends EditOptions {
  projectRoot: string;
  module: string;
  modulesDir: string;
  /** PodoKit version stamped into the lockfile. Defaults to the CLI version. */
  podokitVersion?: string;
  /** Adopt colliding files covered by the module's managedGlobs. */
  adopt?: boolean;
  /** Check everything and return the result without writing. */
  dryRun?: boolean;
  /** Receives what there is to say about a command that was killed before. Goes to stderr without it. */
  notify?: Notify;
}

export interface AddResult {
  module: string;
  instructions: string[];
  /** Required modules that were auto-added because they were missing. */
  added: string[];
  /** ownedGlobs declared by this module and every module it pulled in. */
  ownedGlobs: string[];
  /** Managed exceptions declared by this module and its requirements. */
  managedOverrides: string[];
  /** Existing owned presentation files intentionally left untouched. */
  preserved: string[];
  /** Paths explicitly adopted as module-managed files. */
  adopted: string[];
  /** Files shipped, merged, or injected while applying the module. */
  touched: string[];
  /** The touched files whose whole content is the module's. */
  replaced: string[];
  /** Files the module ships that the owner had edited; they hold the module's content with the edits. */
  merged: string[];
  /** package.json values the owner had changed and the module asks for too; they stay as they are. */
  keptValues: string[];
  /** Direct API paths merged into `.podokit/dev.json` and deployment profiles. */
  apiPaths: ApiPathResult;
}

type AppliedModule = Omit<AddResult, "apiPaths" | "merged" | "keptValues">;

/** The owner's work that the modules being added meet. */
interface Encounters {
  generated: GeneratedFiles;
  /** Edited files that keep their edits, with what the template and the modules generate there. */
  merged: Map<string, string | Buffer>;
  /** Edited files whose edits do not merge. */
  unmerged: string[];
  /** Files of the application at a path of a module. */
  foreign: string[];
  keptValues: string[];
  /** package.json values that the owner and a module set differently. */
  unmergedValues: string[];
}

export interface ResolvedModule {
  dir: string;
  name: string;
  packageName?: string;
  moduleVersion?: string;
}

const PACKAGE_PREFIX = "@podosoft/podokit-module-";

/**
 * Resolve a module's directory by name: first the bundled `modulesDir`, then a
 * node-resolvable npm package `@podosoft/podokit-module-<name>` installed in the
 * project (or a fully-qualified `@scope/pkg` name). Returns null if not found.
 */
export function resolveModuleDir(name: string, modulesDir: string, projectRoot: string): string | null {
  const bundled = join(modulesDir, name);
  if (existsSync(join(bundled, "module.manifest.json"))) return bundled;
  const pkg = name.includes("/") ? name : `${PACKAGE_PREFIX}${name}`;
  try {
    const req = createRequire(join(projectRoot, "package.json"));
    // require.resolve caches paths per process, so a package removed since an
    // earlier resolution still resolves; a long-running caller such as the MCP
    // server would then fail reading its manifest.
    const manifest = req.resolve(`${pkg}/module.manifest.json`);
    return existsSync(manifest) ? dirname(manifest) : null;
  } catch {
    return null;
  }
}

/**
 * Why a module the project records cannot be resolved, with what to do. An
 * external module resolves from node_modules, which a fresh clone or git
 * worktree does not have until its packages are installed.
 */
export function unresolvedModuleMessage(
  module: { name: string; packageName?: string },
  projectRoot: string,
): string {
  const rerun = "Run bun install, then run this podo command again.";
  const installed = existsSync(join(projectRoot, "node_modules"));
  if (module.packageName) {
    return installed
      ? `Module "${module.name}" comes from ${module.packageName}, which is not installed. ${rerun}`
      : `Module "${module.name}" comes from ${module.packageName}, but this project has no node_modules, ` +
          `as in a fresh clone or git worktree. ${rerun}`;
  }
  return installed
    ? `Cannot resolve module "${module.name}": this PodoKit version does not bundle it, and no installed package provides it.`
    : `Cannot resolve module "${module.name}": this PodoKit version does not bundle it, and this project has no ` +
        `node_modules to find its package in. ${rerun}`;
}

/** Resolve a module and capture the package identity needed to replay external
 * modules during `podo update`. */
export function resolveModule(name: string, modulesDir: string, projectRoot: string): ResolvedModule | null {
  const dir = resolveModuleDir(name, modulesDir, projectRoot);
  if (!dir) return null;
  const manifest = readModuleManifest(dir);
  const bundled = join(modulesDir, manifest.name);
  if (dir === bundled) return { dir, name: manifest.name };
  const packageFile = join(dir, "package.json");
  if (!existsSync(packageFile)) return { dir, name: manifest.name };
  const pkg = readJson(packageFile);
  return {
    dir,
    name: manifest.name,
    packageName: typeof pkg.name === "string" ? pkg.name : undefined,
    moduleVersion: typeof pkg.version === "string" ? pkg.version : undefined,
  };
}

function assertManifestVersion(name: string, manifest: ModuleManifest): void {
  if ((manifest.manifestVersion ?? SUPPORTED_MANIFEST_VERSION) > SUPPORTED_MANIFEST_VERSION) {
    throw new Error(
      `Module "${name}" needs a newer PodoKit (manifest v${manifest.manifestVersion}, this CLI supports v${SUPPORTED_MANIFEST_VERSION}). Update @podosoft/podokit.`,
    );
  }
  for (const capability of manifest.requiresCapabilities ?? []) {
    if (!isProviderCapability(capability)) {
      throw new Error(`Module "${name}" requires unknown capability "${capability}".`);
    }
  }
  for (const [capability, provider] of Object.entries(manifest.provides ?? {})) {
    if (
      !isProviderCapability(capability)
      || typeof provider !== "string"
      || !isProviderName(capability, provider)
    ) {
      throw new Error(`Module "${name}" declares invalid provider ${capability}=${String(provider)}.`);
    }
  }
  for (const [capability, names] of Object.entries(manifest.supportedProviders ?? {})) {
    if (
      !isProviderCapability(capability)
      || !Array.isArray(names)
      || names.length === 0
      || names.some((provider) => typeof provider !== "string" || !isProviderName(capability, provider))
    ) {
      throw new Error(`Module "${name}" declares invalid supportedProviders for ${capability}.`);
    }
  }
  try {
    parseApiPaths(manifest.apiPaths ?? [], "apiPaths", []);
  } catch (error) {
    throw new Error(`Module "${name}" declares invalid apiPaths. ${(error as Error).message}`);
  }
  const maxApiReplicas = manifest.runtimeConstraints?.maxApiReplicas;
  if (
    maxApiReplicas !== undefined
    && (!Number.isSafeInteger(maxApiReplicas) || maxApiReplicas < 1)
  ) {
    throw new Error(`Module "${name}" declares an invalid maxApiReplicas constraint.`);
  }
}

/** Name of the module that implements the selected provider for a capability. */
export function selectedProviderModule(
  modulesDir: string,
  projectRoot: string,
  providers: ProviderSelections,
  capability: ProviderCapability,
): string {
  const selected = providers[capability];
  for (const available of listModules(modulesDir, projectRoot)) {
    const resolved = resolveModule(available.name, modulesDir, projectRoot);
    if (!resolved) continue;
    const provides = readModuleManifest(resolved.dir).provides;
    if (provides?.[capability] === selected) return available.name;
  }
  throw new Error(
    `No module provides the selected ${capability} provider "${selected}". ` +
      `Choose another provider with podo provider set ${capability} <provider> --apply.`,
  );
}

function providerModuleName(
  projectRoot: string,
  modulesDir: string,
  capability: ProviderCapability,
): string {
  const project = readProjectManifest(projectRoot);
  if (!project) throw new Error("Provider capabilities require a PodoKit project manifest.");
  return selectedProviderModule(modulesDir, projectRoot, project.providers, capability);
}

function requiredModules(
  projectRoot: string,
  modulesDir: string,
  manifest: ModuleManifest,
): string[] {
  const capabilities = (manifest.requiresCapabilities ?? []).map((capability) =>
    providerModuleName(projectRoot, modulesDir, capability)
  );
  return [...new Set([...(manifest.requires ?? []), ...capabilities])];
}

/** The providers a module works with when the selected one is not among them. */
export function unsupportedProvider(
  manifest: ModuleManifest,
  capability: ProviderCapability,
  selected: string,
): string[] | undefined {
  const supported = manifest.supportedProviders?.[capability];
  return supported && !supported.includes(selected) ? supported : undefined;
}

function assertSupportedProviders(projectRoot: string, name: string, manifest: ModuleManifest): void {
  const selected = readProjectManifest(projectRoot)?.providers;
  if (!selected) return;
  for (const capability of PROVIDER_CAPABILITIES) {
    const supported = unsupportedProvider(manifest, capability, selected[capability]);
    if (!supported) continue;
    throw new Error(
      `Module "${name}" does not work with this project's ${capability} provider "${selected[capability]}"; ` +
        `it supports ${supported.join(" or ")} only. Nothing was added. ` +
        `podo provider set ${capability} ${supported[0]} --apply switches the project without moving its data.`,
    );
  }
}

function assertRequiredProjectFiles(
  projectRoot: string,
  name: string,
  manifest: ModuleManifest,
): void {
  const contents = manifest.requiredProjectContents ?? {};
  const required = [
    ...(manifest.requiredProjectFiles ?? []),
    ...Object.keys(contents),
  ];
  const invalid = required.find(
    (path) =>
      path.startsWith("/") ||
      path.split("/").includes("..") ||
      path.trim() === "",
  );
  if (invalid) {
    throw new Error(
      `Module "${name}" declares an invalid required project file: ${invalid}.`,
    );
  }
  const missing = required.filter((path) => !existsSync(join(projectRoot, path)));
  if (missing.length) {
    throw new Error(
      `Module "${name}" requires a newer PodoKit project baseline. Run podo update --apply, then retry. Missing: ${missing.join(", ")}.`,
    );
  }
  const invalidContract = Object.entries(contents).find(
    ([, snippets]) =>
      !Array.isArray(snippets) ||
      snippets.length === 0 ||
      snippets.some(
        (snippet) => typeof snippet !== "string" || snippet.length === 0,
      ),
  );
  if (invalidContract) {
    throw new Error(
      `Module "${name}" declares an invalid required project content contract: ${invalidContract[0]}.`,
    );
  }
  const incompatible = Object.entries(contents)
    .filter(([path, snippets]) => {
      const source = withLineFeeds(readFileSync(join(projectRoot, path), "utf8"));
      return snippets.some((snippet) => !source.includes(snippet));
    })
    .map(([path]) => path);
  if (incompatible.length) {
    throw new Error(
      `Module "${name}" requires a newer PodoKit project baseline. Run podo update --apply, then retry. Incompatible: ${incompatible.join(", ")}.`,
    );
  }
}

function assertModuleGraphPrerequisites(
  projectRoot: string,
  module: string,
  modulesDir: string,
  visited = new Set<string>(),
  requiredBy?: string,
): void {
  if (visited.has(module)) return;
  visited.add(module);
  const resolved = resolveModule(module, modulesDir, projectRoot);
  if (!resolved) {
    if (requiredBy) {
      throw new Error(
        `Module "${requiredBy}" requires unknown module "${module}".`,
      );
    }
    const available = listModules(modulesDir, projectRoot).map((entry) => entry.name);
    throw new Error(
      `Unknown module "${module}".${available.length ? ` Available: ${available.join(", ")}.` : ""}`,
    );
  }
  const manifest = readModuleManifest(resolved.dir);
  assertManifestVersion(module, manifest);
  assertSupportedProviders(projectRoot, module, manifest);
  assertRequiredProjectFiles(projectRoot, module, manifest);
  for (const required of requiredModules(projectRoot, modulesDir, manifest)) {
    assertModuleGraphPrerequisites(
      projectRoot,
      required,
      modulesDir,
      visited,
      module,
    );
  }
}

/** List modules available to a project: the bundled ones under `modulesDir` plus,
 *  when `projectRoot` is given, any `@podosoft/podokit-module-*` packages installed
 *  in it. Bundled names take precedence on a clash. */
export function listModules(
  modulesDir: string,
  projectRoot?: string,
): { name: string; description: string }[] {
  const out = new Map<string, string>();
  if (existsSync(modulesDir)) {
    for (const name of readdirSync(modulesDir)) {
      if (existsSync(join(modulesDir, name, "module.manifest.json"))) {
        out.set(name, readModuleManifest(join(modulesDir, name)).description);
      }
    }
  }
  if (projectRoot) {
    const scope = join(projectRoot, "node_modules", "@podosoft");
    if (existsSync(scope)) {
      for (const dir of readdirSync(scope)) {
        if (!dir.startsWith("podokit-module-")) continue;
        const manifestPath = join(scope, dir, "module.manifest.json");
        if (!existsSync(manifestPath)) continue;
        const manifest = readModuleManifest(join(scope, dir));
        if (!out.has(manifest.name)) out.set(manifest.name, manifest.description);
      }
    }
  }
  return [...out].map(([name, description]) => ({ name, description }));
}

export function readModuleManifest(moduleDir: string, vars?: TemplateVars): ModuleManifest {
  const source = readFileSync(join(moduleDir, "module.manifest.json"), "utf8");
  const manifest = JSON.parse(vars ? renderTokens(source, vars) : source) as ModuleManifest;
  const supported = Object.entries(manifest.supportedProviders ?? {});
  if (!supported.length) return manifest;
  return { ...manifest, inject: [...(manifest.inject ?? []), supportedProvidersInjection(manifest.name, supported)] };
}

/**
 * The line that tells the app itself which providers a module supports, because
 * an environment variable can select another one after `podo add` checked them.
 * A project from before that file has nowhere to put it until `podo update`.
 */
function supportedProvidersInjection(module: string, supported: [string, unknown][]): Injection {
  const providers = supported.map(([capability, names]) => `${JSON.stringify(capability)}: ${JSON.stringify(names)}`);
  return {
    file: "apps/api/src/config/module-providers.ts",
    marker: "// podokit:end:module-providers",
    text: `${JSON.stringify(module)}: { ${providers.join(", ")} },`,
    optional: true,
  };
}

function readJson(path: string): JsonObject {
  return JSON.parse(readFileSync(path, "utf8")) as JsonObject;
}

function projectName(projectRoot: string): string {
  const pkg = readProjectJson<JsonObject>(projectRoot, "package.json");
  return typeof pkg.name === "string" ? pkg.name : "app";
}

function appendEnv(project: StagedProject, lines: string[], anchors: string[] = []): void {
  const file = ".env.example";
  if (!project.exists(file)) return;
  const current = project.text(file);
  const existing = current.split("\n");
  const missing = lines.filter((line) => !existing.includes(line));
  if (missing.length === 0) return;
  // Each module appends its own blank-line separated block. Keep that shape
  // when the block belongs in front of a displaced module's block.
  const wanted = new Set(anchors);
  const index = existing.findIndex(
    (line, position) => position > 0 && existing[position - 1] === "" && wanted.has(line),
  );
  if (index !== -1) {
    existing.splice(index, 0, ...missing, "");
    project.write(file, existing.join("\n"));
    return;
  }
  // A file without a final newline stays one, so that `podo remove` can give it back.
  const [separator, end] = current.endsWith("\n") ? ["\n", "\n"] : ["\n\n", ""];
  project.write(file, `${current}${separator}${missing.join("\n")}${end}`);
}

/** Prefer the generation manifest as the authoritative installed-module list.
 * Fall back to the legacy wiring heuristic only for projects without one. */
function isApplied(projectRoot: string, modulesDir: string, module: string): boolean {
  const projectManifest = readProjectManifest(projectRoot);
  if (projectManifest) {
    return projectManifest.modules.some((entry) => entry.name === module);
  }
  const moduleDir = resolveModuleDir(module, modulesDir, projectRoot);
  if (!moduleDir) return false;
  const manifest = readModuleManifest(moduleDir);
  const firstInject = manifest.inject?.[0];
  if (firstInject) {
    const target = join(projectRoot, firstInject.file);
    return existsSync(target) && withLineFeeds(readFileSync(target, "utf8")).includes(firstInject.text);
  }
  return false;
}

/**
 * Where a module being added lands relative to modules already installed.
 * Modules configure in manifest order, so a provider must come before every
 * installed module that requires it (or its capability). The anchors are the
 * wiring lines of the installed modules from that point on, so new wiring is
 * written exactly where `podo update` would assemble it.
 */
interface ModulePlacement {
  /** Installed module the new modules are recorded in front of. */
  before: string;
  /** Wiring text of the displaced modules, keyed by file and marker. */
  injections: Map<string, string[]>;
  /** .env.example lines of the displaced modules. */
  env: string[];
}

function injectionKey(file: string, marker: string): string {
  return `${file}\n${marker}`;
}

/** Modules `applyModule` would newly apply, in application order. */
function plannedModules(
  projectRoot: string,
  module: string,
  modulesDir: string,
  planned: Set<string> = new Set(),
  order: string[] = [],
): string[] {
  planned.add(module);
  const resolved = resolveModule(module, modulesDir, projectRoot);
  if (!resolved) return order;
  for (const required of requiredModules(projectRoot, modulesDir, readModuleManifest(resolved.dir))) {
    if (planned.has(required) || isApplied(projectRoot, modulesDir, required)) continue;
    plannedModules(projectRoot, required, modulesDir, planned, order);
  }
  order.push(module);
  return order;
}

function modulePlacement(
  projectRoot: string,
  module: string,
  modulesDir: string,
): ModulePlacement | undefined {
  const project = readProjectManifest(projectRoot);
  if (!project) return undefined;
  const installed = [...project.modules].sort((a, b) => a.order - b.order);
  const installedNames = new Set(installed.map((entry) => entry.name));
  const fresh = new Set(
    plannedModules(projectRoot, module, modulesDir).filter((name) => !installedNames.has(name)),
  );
  if (!fresh.size) return undefined;

  const provided = new Set<string>();
  for (const name of fresh) {
    const resolved = resolveModule(name, modulesDir, projectRoot);
    if (!resolved) continue;
    for (const capability of Object.keys(readModuleManifest(resolved.dir).provides ?? {})) {
      provided.add(capability);
    }
  }
  const vars: TemplateVars = {
    projectName: projectName(projectRoot),
    ...manifestTemplateVars(project),
  };
  const manifests = installed.map((entry) => {
    const resolved = resolveModule(entry.packageName ?? entry.name, modulesDir, projectRoot);
    return resolved ? readModuleManifest(resolved.dir, vars) : undefined;
  });
  const first = manifests.findIndex((manifest) =>
    manifest !== undefined && (
      (manifest.requires ?? []).some((name) => fresh.has(name))
      || (manifest.requiresCapabilities ?? []).some((capability) => provided.has(capability))
    )
  );
  if (first === -1) return undefined;

  const injections = new Map<string, string[]>();
  const env: string[] = [];
  for (const manifest of manifests.slice(first)) {
    if (!manifest) continue;
    for (const injection of manifest.inject ?? []) {
      const key = injectionKey(injection.file, injection.marker);
      injections.set(key, [...(injections.get(key) ?? []), injection.text]);
    }
    env.push(...(manifest.env ?? []));
  }
  return { before: installed[first]!.name, injections, env };
}

/** Insert wiring at its marker, or in front of the first displaced module's wiring. */
function injectAt(content: string, injection: Injection, anchors: string[] = []): string {
  if (!anchors.length || content.includes(injection.text)) {
    return insertAtMarker(content, injection.marker, injection.text);
  }
  const lines = content.split("\n");
  const end = lines.findIndex((line) => line.includes(injection.marker));
  if (end === -1) throw new Error(`Marker not found: ${injection.marker}`);
  const beginMarker = injection.marker.replace("podokit:end:", "podokit:begin:");
  const begin = beginMarker === injection.marker
    ? -1
    : lines.slice(0, end).findIndex((line) => line.includes(beginMarker));
  const wanted = new Set(anchors.map((text) => text.split("\n")[0]!.trim()));
  let index = end;
  for (let line = begin + 1; line < end; line += 1) {
    if (wanted.has(lines[line]!.trim())) {
      index = line;
      break;
    }
  }
  const indent = lines[end]!.match(/^\s*/)?.[0] ?? "";
  lines.splice(index, 0, `${indent}${injection.text}`);
  return lines.join("\n");
}

/**
 * Apply a module to an existing generated project: overlay files, merge the
 * target app's package.json dependencies and scripts, append env example lines,
 * and inject wiring at markers. Missing required modules are added first.
 *
 * A managed file that the owner edited and a module ships too, such as the web
 * hooks with admin-dashboard, gets the edit merged in, as in `podo update`.
 * Nothing is written when that or anything else fails.
 */
export function addModule(options: AddOptions): AddResult {
  if (options.dryRun) return planOrAdd(options);
  const command = `podo add ${options.module}${options.adopt ? " --adopt" : ""}`;
  return asOneChange(options.projectRoot, command, () => planOrAdd(options), options.notify);
}

function planOrAdd(options: AddOptions): AddResult {
  assertModuleGraphPrerequisites(
    options.projectRoot,
    options.module,
    options.modulesDir,
  );
  const lockSnapshot = snapshotLock(options.projectRoot);
  const placement = modulePlacement(options.projectRoot, options.module, options.modulesDir);
  const project = stageProject(options.projectRoot);
  const met: Encounters = {
    generated: generatedFiles(options.projectRoot, dirname(options.modulesDir), options),
    merged: new Map(),
    unmerged: [],
    foreign: [],
    keptValues: [],
    unmergedValues: [],
  };
  const applied = applyModule(
    project,
    options.module,
    options.modulesDir,
    new Set(),
    options.adopt ?? false,
    met,
    placement,
  );
  assertNothingLost(options.module, met);
  const records = [...applied.added, applied.module]
    .map((name) => resolveModule(name, options.modulesDir, options.projectRoot))
    .filter((module): module is ResolvedModule => module !== null)
    .map((module) => moduleRecord(module, options));
  if (!options.dryRun) project.commit();
  if (!options.dryRun && options.adopt && applied.adopted.length) {
    releaseOwnedPaths(options.projectRoot, applied.adopted);
  }
  // Record the module (and any auto-added requirements), fold in the modules'
  // declared ownedGlobs, and refresh the lock.
  const result: AddResult = {
    ...applied,
    merged: [...met.merged.keys()],
    keptValues: met.keptValues,
    apiPaths: addApiPaths(
      options.projectRoot,
      records.flatMap((record) =>
        (record.appliedApiPaths ?? []).map((path) => ({ module: record.name, path })),
      ),
      { dryRun: options.dryRun },
    ),
  };
  if (options.dryRun) return result;
  recordModules(
    options.projectRoot,
    records,
    options.podokitVersion,
    result.ownedGlobs,
    lockSnapshot,
    {
      touched: result.touched,
      replaced: result.replaced,
      merged: [...met.merged].map(([path, content]) => [path, hashFile(content)] as const),
    },
    result.managedOverrides,
    placement?.before,
  );
  return result;
}

/** Refuses, before anything is written, what would replace the owner's work. */
function assertNothingLost(module: string, met: Encounters): void {
  const list = (lines: string[]): string => lines.map((line) => `  - ${line}`).join("\n");
  const reasons: string[] = [];
  if (met.foreign.length) {
    reasons.push(
      `These files already exist outside PodoKit ownership:\n${list(met.foreign)}\n` +
        "Move them, or re-run with --adopt when the module declares the path managed.\n",
    );
  }
  if (met.unmerged.length) reasons.push(editsDoNotMerge(met.unmerged, `podo add ${module}`));
  if (met.unmergedValues.length) {
    reasons.push(
      `The module needs other values than the ones you set:\n${list(met.unmergedValues)}\n` +
        "Set them to the module's, add it, and change them again if you need yours.\n",
    );
  }
  if (reasons.length) throw new Error(`Cannot add module "${module}". Nothing was written.\n${reasons.join("")}`.trimEnd());
}

function applyModule(
  project: StagedProject,
  module: string,
  modulesDir: string,
  applied: Set<string>,
  adopt: boolean,
  met: Encounters,
  placement?: ModulePlacement,
): AppliedModule {
  const projectRoot = project.root;
  const resolved = resolveModule(module, modulesDir, projectRoot);
  if (!resolved) {
    const available = listModules(modulesDir, projectRoot).map((m) => m.name);
    throw new Error(
      `Unknown module "${module}".${available.length ? ` Available: ${available.join(", ")}.` : ""}`,
    );
  }
  const moduleDir = resolved.dir;
  const rawManifest = readModuleManifest(moduleDir);
  assertManifestVersion(module, rawManifest);
  assertRequiredProjectFiles(projectRoot, module, rawManifest);

  const requiredApps = new Set([
    rawManifest.targetApp,
    ...Object.keys(rawManifest.packageOverlays ?? {}),
  ]);
  const missingApp = [...requiredApps].find(
    (app) => !existsSync(join(projectRoot, "apps", app, "package.json")),
  );
  if (missingApp) {
    throw new Error(
      `This does not look like a PodoKit project: ${join("apps", missingApp, "package.json")} not found. Run inside a generated project.`,
    );
  }

  const appName = projectName(projectRoot);
  const projectManifest = readProjectManifest(projectRoot);
  const vars: TemplateVars = {
    projectName: appName,
    ...(projectManifest ? manifestTemplateVars(projectManifest) : {}),
  };
  const manifest = readModuleManifest(moduleDir, vars);

  applied.add(module);

  // 0) apply required modules first (auto-add if missing)
  const added: string[] = [];
  const ownedGlobs: string[] = [...(manifest.ownedGlobs ?? [])];
  const managedOverrides: string[] = [...(manifest.managedOverrides ?? [])];
  const preserved: string[] = [];
  const adopted: string[] = [];
  const touched: string[] = [];
  const replaced: string[] = [];
  for (const required of requiredModules(projectRoot, modulesDir, manifest)) {
    if (applied.has(required) || isApplied(projectRoot, modulesDir, required)) continue;
    const result = applyModule(project, required, modulesDir, applied, adopt, met, placement);
    added.push(...result.added, required);
    ownedGlobs.push(...result.ownedGlobs);
    managedOverrides.push(...result.managedOverrides);
    preserved.push(...result.preserved);
    adopted.push(...result.adopted);
    touched.push(...result.touched);
    replaced.push(...result.replaced);
  }

  // 1) overlay files
  const filesDir = join(moduleDir, "files");
  if (existsSync(filesDir)) {
    const copied = copyModuleFiles({
      filesDir,
      project,
      vars,
      managedGlobs: manifest.managedGlobs ?? [],
      adopt,
      met,
    });
    preserved.push(...copied.preserved);
    adopted.push(...copied.adopted);
    touched.push(...copied.touched);
    replaced.push(...copied.replaced);
  }

  // 2) merge dependencies and scripts into every declared app package
  for (const [app, declaration] of modulePackageOverlays(manifest)) {
    const appPkgPath = `apps/${app}/package.json`;
    const text = project.text(appPkgPath);
    const current = parseProjectJson<JsonObject>(appPkgPath, text);
    const merged = mergePackageJson(current, withoutOwnersValues(projectRoot, appPkgPath, declaration, met));
    project.write(appPkgPath, withEntries(text, merged));
    touched.push(appPkgPath);
  }

  // 3) append env example lines
  if (manifest.env?.length) {
    appendEnv(project, manifest.env, placement?.env);
    touched.push(".env.example");
  }

  // 4) inject wiring at markers
  for (const injection of manifest.inject ?? []) {
    if (!project.exists(injection.file)) {
      if (injection.optional) continue;
      throw new Error(`Cannot wire module "${module}": ${injection.file} not found. Nothing was written.`);
    }
    const content = project.text(injection.file);
    if (!content.includes(injection.marker) && (injection.optional || !content.includes(injection.text))) {
      if (injection.optional) continue;
      throw new Error(
        `Cannot wire module "${module}": ${injection.file} has no line "${injection.marker}". Nothing was written. ` +
          `Put the line back where podo diff ${injection.file} shows it, then add the module again.`,
      );
    }
    const anchors = placement?.injections.get(injectionKey(injection.file, injection.marker));
    project.write(injection.file, injectAt(content, injection, anchors));
    const generated = met.merged.get(injection.file);
    if (generated) met.merged.set(injection.file, injectAt(generated.toString(), injection, anchors));
    touched.push(injection.file);
  }

  const instructions = (manifest.instructions ?? []).map((line) => line.replace(/<app>/g, appName));
  return {
    module: manifest.name,
    instructions,
    added,
    ownedGlobs,
    managedOverrides,
    preserved,
    adopted,
    touched,
    replaced,
  };
}

/** What the project records about a module. Read it before the module is written. */
function moduleRecord(module: ResolvedModule, { projectRoot, modulesDir }: AddOptions): ManifestModuleInput {
  const project = readProjectManifest(projectRoot);
  const vars: TemplateVars = {
    projectName: projectName(projectRoot),
    ...(project ? manifestTemplateVars(project) : {}),
  };
  const manifest = readModuleManifest(module.dir, vars);
  return {
    name: module.name,
    packageName: module.packageName,
    moduleVersion: module.moduleVersion,
    appliedMigrations: (manifest.migrations ?? []).map((migration) => migration.id),
    ...(manifest.apiPaths?.length ? { appliedApiPaths: manifest.apiPaths } : {}),
    ...(project
      ? {
          ownersBefore: ownersEntries(projectRoot, {
            templatesDir: dirname(modulesDir),
            template: project.template,
            vars,
            modules: project.modules
              .map((entry) => resolveModuleDir(entry.packageName ?? entry.name, modulesDir, projectRoot))
              .filter((dir) => dir !== null)
              .map((dir) => readModuleManifest(dir, vars)),
          }, manifest),
        }
      : {}),
  };
}

/**
 * What a module declares for the package.json of an app, without the values that
 * the owner changed and the module does not: they stay, as in a 3-way merge.
 */
function withoutOwnersValues(
  projectRoot: string,
  path: string,
  declaration: PackageOverlay,
  met: Encounters,
): JsonObject {
  const before = readProjectJson<PackageOverlay>(projectRoot, path);
  const generated = (): PackageOverlay => JSON.parse(met.generated.content(path) ?? "{}") as PackageOverlay;
  const overlay: JsonObject = {};
  for (const section of ["dependencies", "devDependencies", "scripts"] as const) {
    if (!declaration[section]) continue;
    const wanted = { ...declaration[section] };
    for (const [name, value] of Object.entries(wanted)) {
      const own = before[section]?.[name];
      if (own === undefined || own === value || !met.generated.isEdited(path)) continue;
      const base = generated()[section]?.[name];
      if (own === base) continue;
      const values = `${path}: ${name} is "${own}", the module asks for "${value}"`;
      if (value !== base) {
        met.unmergedValues.push(values);
        continue;
      }
      met.keptValues.push(values);
      delete wanted[name];
    }
    overlay[section] = wanted;
  }
  return overlay;
}

interface CopyModuleFilesOptions {
  filesDir: string;
  project: StagedProject;
  vars: TemplateVars;
  managedGlobs: string[];
  adopt: boolean;
  met: Encounters;
}

/** Copy a module overlay without clobbering app-owned presentation files. */
function copyModuleFiles(
  options: CopyModuleFilesOptions,
): Pick<AppliedModule, "preserved" | "adopted" | "touched" | "replaced"> {
  const { project, met } = options;
  const tree = renderTemplate(options.filesDir, options.vars);
  const lock = readFilesLock(project.root);
  const preserved: string[] = [];
  const adopted: string[] = [];
  const touched: string[] = [];
  const replaced: string[] = [];

  for (const [rel, file] of tree) {
    const existed = project.exists(rel);
    const entry = lock?.files[rel];
    const adopts = options.adopt && options.managedGlobs.some((glob) => matchGlob(rel, glob));
    if (existed && entry?.tier === "owned" && !adopts) {
      preserved.push(rel);
      // The lock keeps what it knows of the template, unless the module has another one.
      if (entry.templateHash !== hashFile(file.content)) touched.push(rel);
      continue;
    }
    touched.push(rel);
    if (!entry && isChangedSinceKill(rel)) {
      // This command wrote the file before it was killed, and the owner edited it.
      met.merged.set(rel, file.content);
      continue;
    }
    if (existed && !entry && !adopts && hashFile(project.read(rel)) !== hashFile(file.content)) {
      met.foreign.push(rel);
      continue;
    }
    // Also with --adopt: it hands over files of the application, not edits of PodoKit's.
    if (entry && entry.tier !== "owned" && existsSync(join(project.root, rel)) && met.generated.isEdited(rel)) {
      const merged = met.generated.merge(rel, file);
      if (merged === null) {
        met.unmerged.push(rel);
        continue;
      }
      project.write(rel, merged);
      met.merged.set(rel, file.content);
      continue;
    }
    project.write(rel, file.content);
    replaced.push(rel);
    if (existed && adopts && (!entry || entry.tier === "owned")) adopted.push(rel);
  }
  return { preserved, adopted, touched, replaced };
}

/** Remove only exact owned paths that an explicit adoption handed back. Broad
 * ownership rules such as `apps/web/src/routes/**` remain intact. */
function releaseOwnedPaths(projectRoot: string, adopted: string[]): void {
  const manifest = readProjectManifest(projectRoot);
  if (!manifest) return;
  const adoptedSet = new Set(adopted);
  manifest.ownedGlobs = manifest.ownedGlobs.filter(
    (glob) => glob.includes("*") || !adoptedSet.has(glob),
  );
  writeManifest(projectRoot, manifest);
}
