import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  renderTemplate,
  insertAtMarker,
  mergePackageJson,
  type JsonObject,
  type TemplateVars,
  type VfsTree,
} from "@podosoft/podokit-template-engine";
import {
  modulePackageOverlays,
  readModuleManifest,
  resolveModule,
  unresolvedModuleMessage,
} from "./add";
import type { ManifestModule } from "./lockfile";
import { devTemplateVars } from "./dev";

/**
 * Reconstruct a generated project in memory (no disk writes) from a template
 * plus an ordered module list, mirroring `create` + `add`. `podo update` uses
 * this to build the new-version tree and diff it against the working copy.
 */
export interface AssembleOptions {
  templatesDir: string;
  template: string;
  answers: TemplateVars;
  modules: (string | ManifestModule)[];
  /** Generated project whose node_modules may contain external modules. */
  projectRoot?: string;
  /** Where each module comes from when that is not `templatesDir` or `projectRoot`. */
  moduleDir?: (module: ManifestModule) => string;
}

function textOf(tree: VfsTree, path: string): string {
  return String(tree.get(path)?.content ?? "");
}

function setText(tree: VfsTree, path: string, content: string): void {
  tree.set(path, { content, text: true });
}

function applyModuleToTree(tree: VfsTree, moduleDir: string, vars: TemplateVars): void {
  const manifest = readModuleManifest(moduleDir, vars);

  // 1) overlay files (module files override the base)
  const filesDir = join(moduleDir, "files");
  if (existsSync(filesDir)) {
    for (const [path, file] of renderTemplate(filesDir, vars)) tree.set(path, file);
  }

  // 2) merge dependencies/scripts into every declared app package.json
  for (const [app, declaration] of modulePackageOverlays(manifest)) {
    const pkgPath = `apps/${app}/package.json`;
    const base = JSON.parse(textOf(tree, pkgPath) || "{}") as JsonObject;
    const overlay: JsonObject = {};
    if (declaration.dependencies) overlay.dependencies = declaration.dependencies;
    if (declaration.devDependencies) overlay.devDependencies = declaration.devDependencies;
    if (declaration.scripts) overlay.scripts = declaration.scripts;
    setText(tree, pkgPath, `${JSON.stringify(mergePackageJson(base, overlay), null, 2)}\n`);
  }

  // 3) append env example lines (deduped)
  if (manifest.env?.length) {
    const current = textOf(tree, ".env.example");
    const existing = current.split("\n");
    const missing = manifest.env.filter((line) => !existing.includes(line));
    if (missing.length) {
      const sep = current.endsWith("\n") ? "" : "\n";
      setText(tree, ".env.example", `${current}${sep}\n${missing.join("\n")}\n`);
    }
  }

  // 4) inject wiring at markers
  for (const injection of manifest.inject ?? []) {
    const target = injection.file;
    const content = textOf(tree, target);
    if (injection.optional && !content.includes(injection.marker)) continue;
    setText(tree, target, insertAtMarker(content, injection.marker, injection.text));
  }
}

/** The paths of a project that a module writes or changes a part of. */
export function modulePaths(moduleDir: string, vars: TemplateVars): Set<string> {
  const manifest = readModuleManifest(moduleDir, vars);
  const filesDir = join(moduleDir, "files");
  return new Set([
    ...(existsSync(filesDir) ? renderTemplate(filesDir, vars).keys() : []),
    ...[...modulePackageOverlays(manifest).keys()].map((app) => `apps/${app}/package.json`),
    ...(manifest.env?.length ? [".env.example"] : []),
    ...(manifest.inject ?? []).map((injection) => injection.file),
  ]);
}

function preserveExternalPackageDependency(
  tree: VfsTree,
  projectRoot: string,
  packageName: string,
): void {
  const diskPackagePath = join(projectRoot, "package.json");
  if (!existsSync(diskPackagePath)) return;
  const diskPackage = JSON.parse(readFileSync(diskPackagePath, "utf8")) as Record<string, unknown>;
  const rootPackage = JSON.parse(textOf(tree, "package.json") || "{}") as Record<string, unknown>;
  for (const section of ["dependencies", "devDependencies", "optionalDependencies"] as const) {
    const diskSection = diskPackage[section];
    if (!diskSection || typeof diskSection !== "object" || Array.isArray(diskSection)) continue;
    const version = (diskSection as Record<string, unknown>)[packageName];
    if (typeof version !== "string") continue;
    const current = rootPackage[section];
    const dependencies = current && typeof current === "object" && !Array.isArray(current)
      ? { ...(current as Record<string, unknown>) }
      : {};
    dependencies[packageName] = version;
    // Bun and npm write dependency sections sorted by name; insertion order
    // would leave the file looking edited after `bun add` a second module.
    rootPackage[section] = Object.fromEntries(
      Object.entries(dependencies).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
    );
    setText(tree, "package.json", `${JSON.stringify(rootPackage, null, 2)}\n`);
    return;
  }
}

function moduleDirOf(mod: string | ManifestModule, options: AssembleOptions): string {
  if (typeof mod !== "string" && options.moduleDir) return options.moduleDir(mod);
  const module: { name: string; packageName?: string } = typeof mod === "string" ? { name: mod } : mod;
  const projectRoot = options.projectRoot ?? options.templatesDir;
  const resolved = resolveModule(module.packageName ?? module.name, join(options.templatesDir, "modules"), projectRoot);
  if (!resolved) throw new Error(unresolvedModuleMessage(module, projectRoot));
  return resolved.dir;
}

/** Assemble the project tree for a template + ordered modules, in memory. */
export function assembleProject(options: AssembleOptions): VfsTree {
  const tree = renderProjectTemplate(
    options.templatesDir,
    options.template,
    options.answers,
    options.projectRoot,
  );
  for (const mod of options.modules) {
    applyModuleToTree(tree, moduleDirOf(mod, options), options.answers);
    if (typeof mod !== "string" && mod.packageName && options.projectRoot) {
      preserveExternalPackageDependency(tree, options.projectRoot, mod.packageName);
    }
  }
  return tree;
}

/**
 * Render a Bun-native project template. Files that name the development host
 * render it from the project's `.podokit/dev.json` when there is one.
 */
export function renderProjectTemplate(
  templatesDir: string,
  template: string,
  projectAnswers: TemplateVars,
  projectRoot?: string,
): VfsTree {
  const answers: TemplateVars = {
    ...projectAnswers,
    ...devTemplateVars(projectAnswers.projectName ?? "app", projectRoot),
  };
  const tree = template === "todo"
    ? renderTemplate(join(templatesDir, "fullstack"), answers)
    : renderTemplate(join(templatesDir, template), answers);
  if (template === "todo") {
    for (const [path, file] of renderTemplate(join(templatesDir, template), answers)) {
      tree.set(path, file);
    }
    const appPath = "apps/api/src/app.ts";
    const appSource = textOf(tree, appPath);
    setText(
      tree,
      appPath,
      insertAtMarker(
        insertAtMarker(
          appSource,
          "// podokit:end:imports",
          'import { todoPlugin } from "./todos/todo.plugin";',
        ),
        "// podokit:end:modules",
        '{ name: "todo", plugin: todoPlugin },',
      ),
    );
  }
  return tree;
}
