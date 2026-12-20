import { existsSync, lstatSync, readdirSync, readFileSync, statSync, type Stats } from "node:fs";
import { join } from "node:path";
import type { TemplateVars } from "@podosoft/podokit-template-engine";
import {
  resolveProviderSelections,
  SERVER_PROVIDER_SELECTIONS,
  type ProviderSelections,
} from "@podosoft/podokit-runtime";
import { hashFile } from "./file-content";
import { leaveOut, readProjectFile, readProjectJson, writeProjectFile } from "./project-files";
import {
  resolveToolchain,
  toolchainTemplateVars,
  type Toolchain,
} from "./toolchain";

/**
 * The generation lockfile (`.podokit/`) records how a project was assembled so
 * `podo update` can rebuild the same inputs and detect user edits. See
 * ADR-0009 (update mechanism) and ADR-0010 (ownership model).
 */

export const LOCK_SCHEMA_VERSION = 4;

/**
 * Version of files.lock. Up to version 4 (PodoKit 1.16.1), `podo provider set`
 * and `podo remove` recorded the whole project as it was on disk: a file the
 * owner had edited, and every file of the application itself, as generated. An
 * update then overwrote the one and deleted the other. `podo update` checks such
 * a lock against the templates it came from and writes version 5. Every other
 * command leaves the version as it is, and marks the files that it wrote as checked.
 */
export const FILES_LOCK_SCHEMA_VERSION = 5;

/** File ownership tier. See ADR-0010. */
export type Tier = "managed" | "assembled" | "owned";

export interface ManifestModule {
  name: string;
  /** Application order; preserves layered injection determinism. */
  order: number;
  /** PodoKit version that applied the module. */
  addedWith: string;
  /** npm package backing an external module. Absent for bundled modules. */
  packageName?: string;
  /** Installed external-module version last applied to this project. */
  moduleVersion?: string;
  /** Module-local update migrations already applied to this project. */
  appliedMigrations?: string[];
  /** Direct API paths of the module already merged into the app's gateway configuration. */
  appliedApiPaths?: string[];
  /**
   * What the module declares and the owner had before it, such as
   * `apps/api/package.json: dependencies.pino`. `podo remove` leaves it there.
   * Absent when PodoKit 1.16.1 or earlier added the module: then it is not known.
   */
  ownersBefore?: string[];
}

export interface ManifestModuleInput {
  name: string;
  packageName?: string;
  moduleVersion?: string;
  appliedMigrations?: string[];
  appliedApiPaths?: string[];
  ownersBefore?: string[];
}

export interface PodokitManifest {
  schemaVersion: number;
  podokitVersion: string;
  template: string;
  /** Runtime and package manager selected for generated and converted projects. */
  toolchain: Toolchain;
  /** Render vars / prompt answers, replayed on update (copier-style). */
  answers: Record<string, string>;
  /** Active implementation for each provider-neutral runtime capability. */
  providers: ProviderSelections;
  modules: ManifestModule[];
  /** Globs whose files are user-owned and never touched by update. */
  ownedGlobs: string[];
  /** Module-supplied globs that stay managed even inside a broad owned glob. */
  managedOverrides?: string[];
}

export interface FileEntry {
  tier: Tier;
  /** Hash of what PodoKit last generated, with line feeds; user-edit detector. See `hashFile`. */
  outHash: string;
  /**
   * Owned files only: hash of what the template generated for the path when
   * PodoKit last rendered it, so `podo update` can tell the application that
   * the template changed without touching the file.
   */
  templateHash?: string;
  /**
   * Only in a lock before version 5: a later PodoKit recorded this, so the hash is
   * what PodoKit generated. See FILES_LOCK_SCHEMA_VERSION.
   */
  checked?: true;
}

export interface FilesLock {
  schemaVersion: number;
  files: Record<string, FileEntry>;
}

/** What the lock said about the project before a command writes to it. */
export interface LockSnapshot {
  previous: FilesLock;
  /** Recorded paths whose content on disk is what PodoKit generated. */
  clean: Set<string>;
  /** Every file of the project. */
  existing: Set<string>;
}

/** What a command wrote since its snapshot. */
export interface WrittenPaths {
  /** Files it created, or changed a part of, such as a wired module file. */
  touched?: Iterable<string>;
  /** Files it wrote as a whole, whatever they held before. */
  replaced?: Iterable<string>;
  /** Files it kept the owner's edits in, with the hash of what PodoKit generates there from now on. */
  merged?: Iterable<readonly [path: string, generatedHash: string]>;
  /** Files that PodoKit no longer generates. */
  dropped?: Iterable<string>;
}

const PODOKIT_DIR = ".podokit";
const MANIFEST_FILE = "manifest.json";
const FILES_LOCK_FILE = "files.lock";

/** Marker that flags a file as assembled from base + module injections. */
const INJECTION_MARKER = "// podokit:";

/** Directories that never belong in the lockfile (generated / vendored). */
const WALK_IGNORE = new Set([
  "node_modules",
  ".git",
  PODOKIT_DIR,
  "dist",
  "build",
  ".svelte-kit",
  ".turbo",
  "coverage",
]);

/** Default user-owned globs seeded into a new project. See ADR-0010. */
export const DEFAULT_OWNED_GLOBS = [
  "apps/web/src/routes/**",
  "apps/web/src/lib/components/ui/**",
  // Locale definitions and app messages are application-owned extension points.
  "apps/web/src/lib/i18n/locales/**",
  "apps/web/src/lib/i18n/catalogs/app/**",
  // Owned Elysia extension slot — register application services and plugins here.
  "apps/api/src/app.extensions.ts",
  // Owned application environment variables, validated with PodoKit's.
  "apps/api/src/config/env.extensions.ts",
  // Owned TypeORM entities the migration data source loads.
  "apps/api/src/database/entities.ts",
  // Owned application operations that `bun run contract` requires.
  "apps/api/src/core/api-contract.extensions.ts",
  // Owned entry points the API build bundles next to PodoKit's.
  "apps/api/scripts/build.extensions.mjs",
  // Owned system packages and tools the managed API Dockerfile and Dockerfile.dev install.
  "apps/api/image.extensions.sh",
  // Owned additions to the managed /api proxy's header lists, body limits, and
  // response deadlines.
  "apps/web/src/lib/server/proxy-headers.ts",
  "apps/web/src/lib/server/body-limits.ts",
  "apps/web/src/lib/server/proxy-timeouts.ts",
  // Owned additions to the managed Vite and SvelteKit configuration.
  "apps/web/vite.extensions.ts",
  // Owned SvelteKit environment variables; modules insert theirs at a marker.
  "apps/web/src/env.ts",
  // Owned styles the managed app.css imports last.
  "apps/web/src/app.extensions.css",
  // Owned text sizes of the application's theme, which the managed cn() must know.
  "apps/web/src/lib/cn.extensions.ts",
  // Owned scope and baseline of the managed design-rules check.
  "apps/web/design-rules.json",
  // Owned fallback page SvelteKit serves when the root layout or a hook fails.
  "apps/web/src/error.html",
  // AI agent guidance — yours to customize; update never touches it.
  "AGENTS.md",
  "CLAUDE.md",
  ".agents/**",
  ".claude/**",
  ".cursor/**",
  ".github/copilot-instructions.md",
  ".mcp.json",
  // Containerized dev-environment scaffolding: users tweak ports/services, so
  // updates never overwrite these.
  "compose.dev.yaml",
  "Dockerfile.dev",
  ".dockerignore",
  ".devcontainer/**",
  ".env.docker",
  "infra/traefik/**",
  ".podokit/dev.json",
  // Optional application-owned Playwright device/browser projects.
  "tests/playwright.projects.cjs",
  // Application screens the managed e2e specs visit.
  "tests/helpers/app-paths.ts",
  // Project documents, ignore rules, environment examples, and example
  // manifests every application rewrites. PodoKit seeds them once, `podo add`
  // still appends module environment lines and wiring, and `podo update`
  // reports their template changes for review instead of merging them.
  "README.md",
  "tests/README.md",
  ".gitignore",
  ".env.example",
  ".env.docker.example",
  "infra/k3s/**",
];

/**
 * PodoKit's own agent skills stay managed inside the owned `.claude/**` and
 * `.agents/**` trees, so updates keep their commands and APIs current. Skills an
 * application adds under other names stay owned.
 */
export const DEFAULT_MANAGED_OVERRIDES = [
  ".claude/skills/podokit-*/**",
  ".agents/skills/podokit-*/**",
];

const TEXT_EXT = /\.(json|md|ts|tsx|js|mjs|cjs|css|html|yml|yaml|txt|env|svelte|gitignore|example)$/i;

function podokitDir(projectRoot: string): string {
  return join(projectRoot, PODOKIT_DIR);
}

export function manifestPath(projectRoot: string): string {
  return join(podokitDir(projectRoot), MANIFEST_FILE);
}

export function filesLockPath(projectRoot: string): string {
  return join(podokitDir(projectRoot), FILES_LOCK_FILE);
}

export function readManifest(projectRoot: string): PodokitManifest | null {
  const file = manifestPath(projectRoot);
  if (!existsSync(file)) return null;
  const raw = readProjectJson<Partial<PodokitManifest>>(projectRoot, `${PODOKIT_DIR}/${MANIFEST_FILE}`);
  if (
    (raw.schemaVersion !== 3 && raw.schemaVersion !== LOCK_SCHEMA_VERSION)
    || raw.toolchain?.runtime !== "bun"
    || raw.toolchain.packageManager !== "bun"
  ) {
    throw new Error(
      "This project was generated by PodoKit v0 and is not compatible with PodoKit v1 updates. Use @podosoft/podokit@0.17.4 for this project; create a new v1 project for Bun and Elysia.",
    );
  }
  const providers = resolveProviderSelections(
    raw.providers as Partial<Record<keyof ProviderSelections, string>> | undefined,
  );
  return { ...raw, schemaVersion: LOCK_SCHEMA_VERSION, providers } as PodokitManifest;
}

export function writeManifest(projectRoot: string, manifest: PodokitManifest): void {
  writeProjectFile(
    projectRoot,
    `${PODOKIT_DIR}/${MANIFEST_FILE}`,
    `${JSON.stringify({ ...manifest, schemaVersion: LOCK_SCHEMA_VERSION }, null, 2)}\n`,
  );
}

/** Complete replay variables for a Bun-only v1 project. */
export function manifestTemplateVars(manifest: PodokitManifest): TemplateVars {
  return {
    ...manifest.answers,
    ...providerTemplateVars(manifest.providers),
    ...toolchainTemplateVars(manifest.toolchain),
  };
}

export function providerTemplateVars(providers: ProviderSelections): TemplateVars {
  return {
    databaseProvider: providers.database,
    cacheProvider: providers.cache,
    objectStorageProvider: providers["object-storage"],
    eventsProvider: providers.events,
    jobsProvider: providers.jobs,
  };
}

export function writeFilesLock(projectRoot: string, lock: FilesLock): void {
  writeProjectFile(projectRoot, `${PODOKIT_DIR}/${FILES_LOCK_FILE}`, `${JSON.stringify(lock, null, 2)}\n`);
}

/** Read the PodoKit CLI's own version to stamp into the manifest. */
export function podokitVersion(): string {
  try {
    const pkg = JSON.parse(readFileSync(join(__dirname, "..", "package.json"), "utf8")) as {
      version?: string;
    };
    return pkg.version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

/** Match a POSIX relative path against a simple glob supporting `*` and `**`. */
export function matchGlob(path: string, glob: string): boolean {
  const escaped = glob.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  // Single pass so replacement output is never re-scanned.
  const pattern = escaped.replace(/\/\*\*$|\*\*\/|\*\*|\*/g, (token) => {
    if (token === "/**") return "(?:/.*)?"; // trailing `/**`: the dir itself or anything under it
    if (token === "**/") return "(?:.*/)?"; // `**/`: zero or more leading segments
    if (token === "**") return ".*"; // `**`: any characters
    return "[^/]*"; // `*`: within a single segment
  });
  return new RegExp(`^${pattern}$`).test(path);
}

function isTextPath(relPath: string): boolean {
  return relPath.startsWith("dot-") || TEXT_EXT.test(relPath);
}

/** Classify a file's ownership tier. See ADR-0010 priority order. */
export function classifyTier(
  relPath: string,
  content: string | Buffer,
  ownedGlobs: string[],
  managedOverrides: string[] = [],
): Tier {
  const explicitlyOwned = ownedGlobs.some(
    (glob) => !glob.includes("*") && matchGlob(relPath, glob),
  );
  if (explicitlyOwned) return "owned";
  if (managedOverrides.some((glob) => matchGlob(relPath, glob))) return "managed";
  if (ownedGlobs.some((glob) => matchGlob(relPath, glob))) return "owned";
  if (isTextPath(relPath) && content.toString("utf8").includes(INJECTION_MARKER)) return "assembled";
  return "managed";
}

/**
 * Whether a path is a local environment file such as `.env`, `.env.docker` or
 * `apps/api/.env.local`. Git ignores these and they hold secrets, so the lock
 * never records them; the committed `*.example` files are project files.
 */
export function isLocalEnvFile(relPath: string): boolean {
  const name = relPath.slice(relPath.lastIndexOf("/") + 1);
  return (name === ".env" || name.startsWith(".env.")) && !name.endsWith(".example");
}

/** What a path is, or null for a link that leads nowhere. */
function targetOf(path: string): Stats | null {
  try {
    return statSync(path);
  } catch (error) {
    if (lstatSync(path).isSymbolicLink()) return null;
    throw error;
  }
}

/** List project files as POSIX-relative paths, skipping generated/vendored dirs
 *  and local environment files. What is no file, such as a link to nowhere, is left out. */
export function walkFiles(projectRoot: string, prefix = ""): string[] {
  const parts = prefix ? prefix.split("/") : [];
  return filesIn(projectRoot, prefix, parts.map((_, depth) => folderId(join(projectRoot, ...parts.slice(0, depth)))));
}

/** What a folder is, whatever path leads to it. */
function folderId(path: string): string {
  const { dev, ino } = statSync(path, { bigint: true });
  return `${dev}:${ino}`;
}

/** `above` has the folders that led here. A link back to one of them would go round in circles. */
function filesIn(projectRoot: string, prefix: string, above: string[]): string[] {
  const here = folderId(join(projectRoot, prefix));
  if (above.includes(here)) {
    leaveOut(prefix);
    return [];
  }
  const out: string[] = [];
  for (const entry of readdirSync(join(projectRoot, prefix))) {
    if (WALK_IGNORE.has(entry)) continue;
    const rel = prefix ? `${prefix}/${entry}` : entry;
    const stats = targetOf(join(projectRoot, rel));
    if (stats?.isDirectory()) {
      out.push(...filesIn(projectRoot, rel, [...above, here]));
    } else if (!stats?.isFile()) {
      leaveOut(rel);
    } else if (!isLocalEnvFile(rel)) {
      out.push(rel);
    }
  }
  return out;
}

/**
 * A lock that hashes and classifies every project file as it is on disk. It
 * knows nothing about edits: only `podo create`, which wrote every file, may
 * record it as it is. Use `nextFilesLock` after any other command.
 */
export function computeFilesLock(
  projectRoot: string,
  ownedGlobs: string[],
  managedOverrides: string[] = [],
): FilesLock {
  const files: Record<string, FileEntry> = {};
  for (const rel of walkFiles(projectRoot).sort()) {
    const content = readProjectFile(projectRoot, rel);
    files[rel] = {
      tier: classifyTier(rel, content, ownedGlobs, managedOverrides),
      outHash: hashFile(content),
    };
  }
  return { schemaVersion: FILES_LOCK_SCHEMA_VERSION, files };
}

/** Take this before a command writes its first file, for `nextFilesLock`. */
export function snapshotLock(projectRoot: string): LockSnapshot {
  // Without a lock nothing is known about the files, so nothing counts as generated.
  const previous = readFilesLock(projectRoot) ?? { schemaVersion: LOCK_SCHEMA_VERSION, files: {} };
  const clean = Object.entries(previous.files)
    .filter(([path, entry]) => {
      const file = join(projectRoot, path);
      return existsSync(file) && hashFile(readProjectFile(projectRoot, path)) === recordedTemplateHash(entry);
    })
    .map(([path]) => path);
  return { previous, clean: new Set(clean), existing: new Set(walkFiles(projectRoot)) };
}

/**
 * The lock after a command wrote `written`. `outHash` of a managed file stays what
 * PodoKit generated: a file the owner edited before keeps its earlier record, also
 * when the command changed a part of it, and a file of the application is not
 * recorded at all. Otherwise the next update would take the edit, or the
 * application's file, for generated output and overwrite or delete it.
 */
export function nextFilesLock(
  projectRoot: string,
  manifest: PodokitManifest,
  snapshot: LockSnapshot,
  written: WrittenPaths,
): FilesLock {
  const { previous, clean, existing } = snapshot;
  const computed = computeFilesLock(projectRoot, manifest.ownedGlobs, manifest.managedOverrides ?? []).files;
  const touched = new Set(written.touched ?? []);
  const replaced = new Set(written.replaced ?? []);
  const files: Record<string, FileEntry> = {};

  for (const [path, entry] of Object.entries(previous.files)) {
    const current = computed[path];
    // Missing before the command already: keep the entry, so that an owned file
    // the owner deleted does not come back as new.
    if (!current) files[path] = entry;
    else if (current.tier === "owned" || clean.has(path) || replaced.has(path)) files[path] = current;
    else if (entry.tier !== "owned") files[path] = entry;
    // Owned until now. Only its template's content can be PodoKit's.
    else if (entry.templateHash) files[path] = { tier: current.tier, outHash: entry.templateHash };
  }
  for (const path of [...touched, ...replaced]) {
    const current = computed[path];
    if (!current || files[path]) continue;
    if (current.tier === "owned" || replaced.has(path) || !existing.has(path)) files[path] = current;
  }
  for (const [path, outHash] of written.merged ?? []) {
    const current = computed[path];
    if (current?.tier === "owned") files[path] = { ...current, templateHash: outHash };
    else if (current) files[path] = { tier: current.tier, outHash };
  }
  for (const path of written.dropped ?? []) delete files[path];

  for (const path of replaced) {
    const entry = files[path];
    if (entry?.tier === "owned") entry.templateHash = entry.outHash;
  }
  if (previous.schemaVersion < FILES_LOCK_SCHEMA_VERSION) {
    const known = new Set([...replaced, ...[...(written.merged ?? [])].map(([path]) => path)]);
    for (const [path, entry] of Object.entries(files)) {
      if (entry.tier !== "owned" && (known.has(path) || previous.files[path]?.checked)) entry.checked = true;
    }
  }
  return keepTemplateHashes({ schemaVersion: previous.schemaVersion, files }, previous, [...touched, ...replaced]);
}

/**
 * The template content an earlier lock knew for a path: the recorded template
 * hash of an owned file, or the generated baseline of a managed one.
 */
export function recordedTemplateHash(entry: FileEntry | undefined): string | undefined {
  if (!entry) return undefined;
  return entry.tier === "owned" ? entry.templateHash : entry.outHash;
}

/** Whether the lock tells what PodoKit generated for a path; see FILES_LOCK_SCHEMA_VERSION. */
export function isRecordTrue(lock: FilesLock, path: string): boolean {
  return lock.schemaVersion >= FILES_LOCK_SCHEMA_VERSION || lock.files[path]?.checked === true;
}

/**
 * Carry the template hashes of an earlier lock into a recomputed one for files
 * that are owned now. Paths in `changed` were just rewritten from a different
 * template, such as the files a module added to or removed from, so their old
 * hash would be wrong and is dropped.
 */
export function keepTemplateHashes(
  next: FilesLock,
  previous: FilesLock | null,
  changed: Iterable<string> = [],
): FilesLock {
  if (!previous) return next;
  const skip = new Set(changed);
  for (const [path, entry] of Object.entries(next.files)) {
    if (entry.tier !== "owned" || entry.templateHash || skip.has(path)) continue;
    const templateHash = recordedTemplateHash(previous.files[path]);
    if (templateHash) entry.templateHash = templateHash;
  }
  return next;
}

export function readFilesLock(projectRoot: string): FilesLock | null {
  const file = filesLockPath(projectRoot);
  if (!existsSync(file)) return null;
  const lock = readProjectJson<FilesLock>(projectRoot, `${PODOKIT_DIR}/${FILES_LOCK_FILE}`);
  // Earlier versions recorded local env files. Leaving them out here keeps
  // update from treating them as PodoKit files, and the next write drops them.
  const files = Object.entries(lock.files).filter(([path]) => !isLocalEnvFile(path));
  return { ...lock, files: Object.fromEntries(files) };
}

export interface Drift {
  /** Managed/assembled files whose content differs from what PodoKit wrote. */
  drifted: string[];
  /** Locked files that no longer exist on disk. */
  missing: string[];
}

/**
 * Compare the current disk against the lock: report managed/assembled files the
 * user has edited (hash mismatch) or deleted. Owned files are never reported —
 * they belong to the user. Returns empty drift when there is no lock.
 */
export function computeDrift(projectRoot: string): Drift {
  const lock = readFilesLock(projectRoot);
  const drifted: string[] = [];
  const missing: string[] = [];
  if (!lock) return { drifted, missing };
  for (const [rel, entry] of Object.entries(lock.files)) {
    if (entry.tier === "owned") continue;
    const abs = join(projectRoot, rel);
    if (!existsSync(abs)) {
      missing.push(rel);
      continue;
    }
    if (hashFile(readProjectFile(projectRoot, rel)) !== entry.outHash) drifted.push(rel);
  }
  return { drifted: drifted.sort(), missing: missing.sort() };
}

export interface InitLockOptions {
  template: string;
  toolchain?: Toolchain;
  answers: Record<string, string>;
  version?: string;
  ownedGlobs?: string[];
  providers?: Partial<Record<keyof ProviderSelections, string>>;
}

/** Write the initial `.podokit/` lockfile for a freshly created project. */
export function initLockfile(projectRoot: string, options: InitLockOptions): void {
  const ownedGlobs = options.ownedGlobs ?? DEFAULT_OWNED_GLOBS;
  const managedOverrides = [...DEFAULT_MANAGED_OVERRIDES];
  const providers = resolveProviderSelections(options.providers ?? SERVER_PROVIDER_SELECTIONS);
  const manifest: PodokitManifest = {
    schemaVersion: LOCK_SCHEMA_VERSION,
    podokitVersion: options.version ?? podokitVersion(),
    template: options.template,
    toolchain: options.toolchain ?? resolveToolchain(),
    answers: options.answers,
    providers,
    modules: [],
    ownedGlobs,
    managedOverrides,
  };
  writeManifest(projectRoot, manifest);
  const lock = computeFilesLock(projectRoot, ownedGlobs, managedOverrides);
  // Create wrote every file straight from the template.
  for (const entry of Object.values(lock.files)) {
    if (entry.tier === "owned") entry.templateHash = entry.outHash;
  }
  writeFilesLock(projectRoot, lock);
}

/** Union two glob lists, preserving order and dropping duplicates. Used to fold
 *  module-declared and ejected owned paths into the project's `ownedGlobs`, which
 *  is the durable source of truth `computeFilesLock` re-reads on every recompute. */
export function mergeOwnedGlobs(existing: string[], add: string[]): string[] {
  const seen = new Set(existing);
  const out = [...existing];
  for (const glob of add) {
    if (seen.has(glob)) continue;
    seen.add(glob);
    out.push(glob);
  }
  return out;
}

/**
 * Record applied modules in the manifest and bring the files.lock up to date with
 * what they wrote. Modules already present are left in place (idempotent).
 * `ownedGlobs` a module declares are merged into the manifest so its owned paths
 * survive every future recompute. No-op on projects without a manifest.
 */
export function recordModules(
  projectRoot: string,
  moduleInputs: (string | ManifestModuleInput)[],
  version?: string,
  ownedGlobs?: string[],
  lockSnapshot: LockSnapshot = snapshotLock(projectRoot),
  written: WrittenPaths = {},
  managedOverrides?: string[],
  /** Installed module that newly recorded modules must configure before. */
  insertBefore?: string,
): void {
  const manifest = readManifest(projectRoot);
  if (!manifest) return;
  const stampedWith = version ?? podokitVersion();
  const fresh: ManifestModule[] = [];
  for (const input of moduleInputs) {
    const module = typeof input === "string" ? { name: input } : input;
    const existing = manifest.modules.find((entry) => entry.name === module.name)
      ?? fresh.find((entry) => entry.name === module.name);
    if (existing) {
      existing.packageName = module.packageName ?? existing.packageName;
      existing.moduleVersion = module.moduleVersion ?? existing.moduleVersion;
      const apiPaths = [
        ...new Set([...(existing.appliedApiPaths ?? []), ...(module.appliedApiPaths ?? [])]),
      ];
      if (apiPaths.length) existing.appliedApiPaths = apiPaths;
      continue;
    }
    fresh.push({
      name: module.name,
      order: manifest.modules.length + fresh.length,
      addedWith: stampedWith,
      packageName: module.packageName,
      moduleVersion: module.moduleVersion,
      appliedMigrations: module.appliedMigrations,
      ...(module.appliedApiPaths?.length ? { appliedApiPaths: module.appliedApiPaths } : {}),
      ownersBefore: module.ownersBefore,
    });
  }
  const ordered = [...manifest.modules].sort((a, b) => a.order - b.order);
  const position = insertBefore ? ordered.findIndex((entry) => entry.name === insertBefore) : -1;
  if (position === -1) {
    manifest.modules.push(...fresh);
  } else {
    ordered.splice(position, 0, ...fresh);
    manifest.modules = ordered.map((entry, order) => ({ ...entry, order }));
  }
  if (ownedGlobs?.length) manifest.ownedGlobs = mergeOwnedGlobs(manifest.ownedGlobs, ownedGlobs);
  if (managedOverrides?.length) {
    manifest.managedOverrides = mergeOwnedGlobs(manifest.managedOverrides ?? [], managedOverrides);
  }
  writeManifest(projectRoot, manifest);
  writeFilesLock(projectRoot, nextFilesLock(projectRoot, manifest, lockSnapshot, written));
}
