import { builtinModules } from "node:module";
import { dirname, join, posix, resolve } from "node:path";
import {
  LOCAL_PROVIDER_SELECTIONS,
  SERVER_PROVIDER_SELECTIONS,
  type ProviderSelections,
} from "@podosoft/podokit-runtime";
import type { VfsTree } from "@podosoft/podokit-template-engine";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { listModules, readModuleManifest, resolveModuleDir, selectedProviderModule } from "./add";
import { assembleProject } from "./assemble";
import { providerTemplateVars } from "./lockfile";

/**
 * Each module alone, with what it requires: everything its project imports has to
 * be there. CI type-checks one app with most modules at once, where a module that
 * another one only happens to bring along goes unnoticed.
 */

const REPO_ROOT = resolve(process.cwd(), "..", "..");
const TEMPLATES = join(REPO_ROOT, "templates");
const MODULES = join(TEMPLATES, "modules");

/** The module with what `podo add` brings for it, in the order it adds them. */
function withRequired(name: string, providers: ProviderSelections, order: string[] = []): string[] {
  const manifest = readModuleManifest(resolveModuleDir(name, MODULES, REPO_ROOT)!);
  const required = [
    ...(manifest.requires ?? []),
    ...(manifest.requiresCapabilities ?? []).map((capability) =>
      selectedProviderModule(MODULES, REPO_ROOT, providers, capability)
    ),
  ];
  for (const module of required) if (!order.includes(module)) withRequired(module, providers, order);
  if (!order.includes(name)) order.push(name);
  return order;
}

const parsed = new Map<string, string[]>();
function importsOf(path: string, content: string): string[] {
  const known = parsed.get(content);
  if (known) return known;
  const source = path.endsWith(".svelte")
    ? [...content.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/g)].map((match) => match[1]).join("\n")
    : content;
  const imports = ts.preProcessFile(source).importedFiles.map((file) => file.fileName.replace(/\?.*$/, ""));
  parsed.set(content, imports);
  return imports;
}

function hasFile(tree: VfsTree, path: string): boolean {
  return [
    path,
    path.replace(/\.js$/, ".ts"),
    `${path}.ts`,
    `${path}.d.ts`,
    `${path}/index.ts`,
  ].some((candidate) => tree.has(candidate));
}

/** Imports of a project that neither its files nor the package.json of the app have. */
function unresolvedImports(tree: VfsTree): string[] {
  const packages = new Map(["api", "web"].map((app) => {
    const pkg = JSON.parse(String(tree.get(`apps/${app}/package.json`)!.content)) as {
      name: string;
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    return [app, new Set([pkg.name, ...Object.keys(pkg.dependencies), ...Object.keys(pkg.devDependencies)])];
  }));
  const missing: string[] = [];
  for (const [path, file] of tree) {
    const app = /^apps\/(api|web)\/.*\.(?:ts|js|mjs|svelte)$/.exec(path)?.[1];
    if (!app) continue;
    for (const name of importsOf(path, String(file.content))) {
      // SvelteKit and Bun make these.
      if (/^(?:\$app|\$env|\$service-worker|bun$|bun:|node:)/.test(name) || name.endsWith("/$types")) continue;
      if (builtinModules.includes(name)) continue;
      const found = name.startsWith(".")
        ? hasFile(tree, posix.join(dirname(path), name))
        : name.startsWith("#lib/")
          ? hasFile(tree, name.replace("#lib", "apps/web/src/lib"))
          : packages.get(app)!.has(name.split("/").slice(0, name.startsWith("@") ? 2 : 1).join("/"));
      if (!found) missing.push(`${path}: ${name}`);
    }
  }
  return missing;
}

describe("imports of a project with one module", () => {
  const names = listModules(MODULES, REPO_ROOT).map((module) => module.name);

  it("covers the modules that are packages of their own", () => {
    expect(names).toContain("blog");
    expect(names).toContain("analytics");
  });

  it.each([
    ["server", SERVER_PROVIDER_SELECTIONS],
    ["local", LOCAL_PROVIDER_SELECTIONS],
  ] as const)("finds them all with the %s providers", (_set, providers) => {
    const missing = names.flatMap((name) =>
      unresolvedImports(assembleProject({
        templatesDir: TEMPLATES,
        template: "fullstack",
        answers: { projectName: "app", ...providerTemplateVars(providers) },
        modules: withRequired(name, providers),
        projectRoot: REPO_ROOT,
      })).map((line) => `${name}: ${line}`)
    );
    expect(missing).toEqual([]);
  }, 60_000);
});
