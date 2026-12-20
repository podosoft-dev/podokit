import {
  existsSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import {
  isProviderCapability,
  isProviderName,
  PROVIDER_CAPABILITIES,
  PROVIDER_NAMES,
  type ProviderCapability,
  type ProviderSelections,
} from "@podosoft/podokit-runtime";
import {
  addModule,
  listModules,
  readModuleManifest,
  resolveModule,
  unresolvedModuleMessage,
  unsupportedProvider,
} from "./add";
import {
  filesLockPath,
  manifestPath,
  nextFilesLock,
  providerTemplateVars,
  readFilesLock,
  readManifest,
  snapshotLock,
  writeFilesLock,
  writeManifest,
} from "./lockfile";

import { generatedFiles, type EditOptions } from "./owner-edits";

export const PROVIDERS_SOURCE = "apps/api/src/config/providers.ts";

export interface ProviderListItem {
  capability: ProviderCapability;
  selected: string;
  available: readonly string[];
}

export interface ProviderChangePlan {
  capability: ProviderCapability;
  from: string;
  to: string;
  changed: boolean;
  files: string[];
  modulesToAdd: string[];
  warnings: string[];
}

export interface ApplyProviderChangeOptions extends EditOptions {
  modulesDir?: string;
  podokitVersion?: string;
}

function requireManifest(projectRoot: string) {
  const manifest = readManifest(projectRoot);
  if (!manifest) {
    throw new Error("This does not look like a PodoKit project: .podokit/manifest.json not found.");
  }
  return manifest;
}

function assertProvider(capability: string, provider: string): ProviderCapability {
  if (!isProviderCapability(capability)) {
    throw new Error(
      `Unknown provider capability "${capability}". Use one of: ${PROVIDER_CAPABILITIES.join(", ")}.`,
    );
  }
  if (!isProviderName(capability, provider)) {
    throw new Error(
      `Unknown ${capability} provider "${provider}". Use one of: ${PROVIDER_NAMES[capability].join(", ")}.`,
    );
  }
  return capability;
}

/** The managed provider source; it must render byte for byte like the template's copy. */
export function providerSource(providers: ProviderSelections): string {
  return `import type { ProviderSelections } from "@podosoft/podokit-runtime";\n` +
    `import { providersFromEnvironment } from "./provider-selection";\n\n` +
    `// The providers selected when the project was generated or by \`podo provider\n` +
    `// set\`. Typed with every provider name, not the selected ones: the module of a\n` +
    `// provider that stays installed after a switch compares against its own name.\n` +
    `// A <CAPABILITY>_PROVIDER variable replaces one at startup; see\n` +
    `// provider-selection.ts.\n` +
    `export const PROVIDERS: Readonly<ProviderSelections> = providersFromEnvironment({\n` +
    `  database: "${providers.database}",\n` +
    `  cache: "${providers.cache}",\n` +
    `  "object-storage": "${providers["object-storage"]}",\n` +
    `  events: "${providers.events}",\n` +
    `  jobs: "${providers.jobs}",\n` +
    `});\n`;
}

export function listProviders(projectRoot: string): ProviderListItem[] {
  const manifest = requireManifest(projectRoot);
  return PROVIDER_CAPABILITIES.map((capability) => ({
    capability,
    selected: manifest.providers[capability],
    available: PROVIDER_NAMES[capability],
  }));
}

export function planProviderChange(
  projectRoot: string,
  capabilityInput: string,
  provider: string,
  modulesDir?: string,
  options: EditOptions = {},
): ProviderChangePlan {
  const capability = assertProvider(capabilityInput, provider);
  const manifest = requireManifest(projectRoot);
  const from = manifest.providers[capability];
  const changed = from !== provider;
  if (changed && modulesDir) {
    assertModulesSupport(projectRoot, modulesDir, manifest.modules, capability, provider);
  }
  const sourcePath = join(projectRoot, PROVIDERS_SOURCE);
  const files = changed || !existsSync(sourcePath)
    ? [PROVIDERS_SOURCE, ".podokit/manifest.json", ".podokit/files.lock"]
    : [];
  if (files.length) assertSourceUnedited(projectRoot, manifest.providers, modulesDir, options);
  const implementation = modulesDir
    ? providerImplementationModule(projectRoot, modulesDir, capability, provider)
    : undefined;
  const modulesToAdd = implementation
    && !manifest.modules.some((module) => module.name === implementation)
    ? [implementation]
    : [];
  // A module that cannot be added has to stop the preview as well.
  for (const module of modulesToAdd) {
    if (modulesDir) addModule({ ...options, projectRoot, module, modulesDir, dryRun: true });
  }
  return {
    capability,
    from,
    to: provider,
    changed,
    files,
    modulesToAdd,
    warnings: [
      ...(changed ? [
          "Provider switching changes configuration and code only.",
          "Existing data and objects are not migrated or deleted.",
        ] : []),
      ...(modulesToAdd.length
        ? [`Provider implementation module ${modulesToAdd[0]} will be added.`]
        : []),
    ],
  };
}

/**
 * Refuse to write providers.ts over edits of the owner. `podo eject` does not
 * change that: the file would still be written, only without a record of the edits.
 */
function assertSourceUnedited(
  projectRoot: string,
  providers: ProviderSelections,
  modulesDir: string | undefined,
  options: EditOptions,
): void {
  const source = join(projectRoot, PROVIDERS_SOURCE);
  const entry = readFilesLock(projectRoot)?.files[PROVIDERS_SOURCE];
  if (existsSync(source)) {
    if (readFileSync(source, "utf8") === providerSource(providers)) return;
    if (entry && modulesDir && !generatedFiles(projectRoot, dirname(modulesDir), options).isEdited(PROVIDERS_SOURCE)) return;
  } else if (!entry) {
    return;
  }
  throw new Error(
    `${PROVIDERS_SOURCE} has local edits${entry?.tier === "owned" ? " and is owned by the application" : ""}, ` +
      "and podo provider set writes the whole file. Nothing was changed. " +
      `Run podo restore ${PROVIDERS_SOURCE} first; podo diff ${PROVIDERS_SOURCE} shows what that takes out.`,
  );
}

/** Refuse a provider that an installed module does not work with. */
function assertModulesSupport(
  projectRoot: string,
  modulesDir: string,
  modules: { name: string; packageName?: string }[],
  capability: ProviderCapability,
  provider: string,
): void {
  for (const module of modules) {
    const resolved = resolveModule(module.packageName ?? module.name, modulesDir, projectRoot);
    if (!resolved) throw new Error(unresolvedModuleMessage(module, projectRoot));
    const supported = unsupportedProvider(readModuleManifest(resolved.dir), capability, provider);
    if (!supported) continue;
    throw new Error(
      `The installed module "${module.name}" does not work with the ${capability} provider "${provider}"; ` +
        `it supports ${supported.join(" or ")} only. Nothing was changed. ` +
        `To switch, remove the module first: podo remove ${module.name}.`,
    );
  }
}

function providerImplementationModule(
  projectRoot: string,
  modulesDir: string,
  capability: ProviderCapability,
  provider: string,
): string | undefined {
  for (const available of listModules(modulesDir, projectRoot)) {
    const resolved = resolveModule(available.name, modulesDir, projectRoot);
    if (!resolved) continue;
    if (readModuleManifest(resolved.dir).provides?.[capability] === provider) {
      return available.name;
    }
  }
  if (capability === "database") return undefined;
  throw new Error(`No module provides the ${capability} provider "${provider}".`);
}

export function applyProviderChange(
  projectRoot: string,
  capabilityInput: string,
  provider: string,
  options: ApplyProviderChangeOptions = {},
): ProviderChangePlan {
  const plan = planProviderChange(projectRoot, capabilityInput, provider, options.modulesDir, options);
  if (!plan.changed && plan.files.length === 0 && plan.modulesToAdd.length === 0) return plan;

  for (const module of plan.modulesToAdd) {
    if (!options.modulesDir) throw new Error("A modules directory is required to add provider implementations.");
    addModule({
      projectRoot,
      module,
      modulesDir: options.modulesDir,
      podokitVersion: options.podokitVersion,
      fetchTemplates: options.fetchTemplates,
    });
  }

  const manifest = requireManifest(projectRoot);
  const sourcePath = join(projectRoot, PROVIDERS_SOURCE);
  const manifestFile = manifestPath(projectRoot);
  const lockFile = filesLockPath(projectRoot);
  const snapshots = new Map<string, string | null>([
    [sourcePath, existsSync(sourcePath) ? readFileSync(sourcePath, "utf8") : null],
    [manifestFile, readFileSync(manifestFile, "utf8")],
    [lockFile, existsSync(lockFile) ? readFileSync(lockFile, "utf8") : null],
  ]);
  const lockSnapshot = snapshotLock(projectRoot);
  const temporary = `${sourcePath}.podokit-provider-${process.pid}`;

  try {
    manifest.providers[plan.capability] = plan.to as never;
    manifest.answers = { ...manifest.answers, ...providerTemplateVars(manifest.providers) };
    writeFileSync(temporary, providerSource(manifest.providers), { mode: 0o600 });
    renameSync(temporary, sourcePath);
    writeManifest(projectRoot, manifest);
    writeFilesLock(
      projectRoot,
      nextFilesLock(projectRoot, manifest, lockSnapshot, { replaced: [PROVIDERS_SOURCE] }),
    );
  } catch (error) {
    rmSync(temporary, { force: true });
    for (const [path, content] of snapshots) {
      if (content === null) rmSync(path, { force: true });
      else writeFileSync(path, content);
    }
    throw error;
  }
  return plan;
}
