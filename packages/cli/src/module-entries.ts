import { existsSync } from "node:fs";
import { extname, join } from "node:path";
import { hashContent, type JsonObject, type TemplateVars, type VfsTree } from "@podosoft/podokit-template-engine";
import { modulePackageOverlays, type ModuleManifest } from "./add";
import { renderProjectTemplate } from "./assemble";
import { withLineFeeds } from "./file-content";
import { withEntries } from "./json-merge";
import { isRecordTrue, type LockSnapshot } from "./lockfile";
import type { StagedProject } from "./owner-edits";
import { parseProjectJson, readProjectFile } from "./project-files";

/**
 * The entries of the files that the template, the modules, and the owner share:
 * the lines of `.env.example`, and the packages and scripts of an app. Each has a
 * name, such as `apps/api/package.json: dependencies.pino`.
 */

const ENV_EXAMPLE = ".env.example";
const PACKAGES = ["dependencies", "devDependencies"] as const;
const SECTIONS = [...PACKAGES, "scripts"] as const;

type Section = (typeof SECTIONS)[number];
type AppPackage = JsonObject & Partial<Record<Section, Record<string, string>>>;

const appPackage = (app: string): string => `apps/${app}/package.json`;
const entryName = (file: string, entry: string): string => `${file}: ${entry}`;

function packageEntries(file: string, pkg: Partial<Record<Section, Record<string, string>>>): string[] {
  return SECTIONS.flatMap((section) =>
    Object.keys(pkg[section] ?? {}).map((name) => entryName(file, `${section}.${name}`))
  );
}

function envEntries(lines: string[]): string[] {
  return lines.map((line) => entryName(ENV_EXAMPLE, line));
}

function declaredEntries(module: ModuleManifest): string[] {
  return [
    ...envEntries(module.env ?? []),
    ...[...modulePackageOverlays(module)].flatMap(([app, declared]) => packageEntries(appPackage(app), declared)),
  ];
}

function entriesOf(file: string, content: string | Buffer): string[] {
  return file === ENV_EXAMPLE
    ? envEntries(withLineFeeds(String(content)).split("\n"))
    : packageEntries(file, parseProjectJson<AppPackage>(file, content));
}

/** A project as its template and modules make it. */
export interface GeneratedProject {
  templatesDir: string;
  template: string;
  vars: TemplateVars;
  modules: ModuleManifest[];
}

function generatedEntries({ templatesDir, template, vars, modules }: GeneratedProject): Set<string> {
  const tree: VfsTree = existsSync(join(templatesDir, template))
    ? renderProjectTemplate(templatesDir, template, vars)
    : new Map();
  return new Set([...modules.flatMap(declaredEntries), ...treeEntries(tree)]);
}

function treeEntries(tree: VfsTree): string[] {
  return [...tree]
    .filter(([path]) => path === ENV_EXAMPLE || /^apps\/[^/]+\/package\.json$/.test(path))
    .flatMap(([path, file]) => entriesOf(path, file.content));
}

/** What of a module may be in a file of the project: any of it when the file is not valid JSON. */
function presentEntries(projectRoot: string, file: string, module: ModuleManifest): string[] {
  const content = readProjectFile(projectRoot, file);
  try {
    return entriesOf(file, content);
  } catch {
    return declaredEntries(module).filter((entry) => entry.startsWith(entryName(file, "")));
  }
}

/**
 * What a module declares and the owner has already, when PodoKit generated the
 * project as given until now. `podo add` and `podo update` record it before they
 * write, because nothing tells the two apart afterwards. In a file that is in
 * doubt nobody knows what PodoKit generated, so all of it counts as the owner's.
 */
export function ownersEntries(
  projectRoot: string,
  project: GeneratedProject | VfsTree,
  module: ModuleManifest,
  isInDoubt: (file: string) => boolean = () => false,
): string[] {
  const generated = project instanceof Map ? new Set(treeEntries(project)) : generatedEntries(project);
  const owners = new Set(
    [ENV_EXAMPLE, ...[...modulePackageOverlays(module).keys()].map(appPackage)]
      .filter((file) => existsSync(join(projectRoot, file)))
      .flatMap((file) =>
        presentEntries(projectRoot, file, module).filter((entry) => isInDoubt(file) || !generated.has(entry))
      ),
  );
  return declaredEntries(module).filter((entry) => owners.has(entry));
}

/** A package or script that stays although the module that declares it goes. */
export interface KeptEntry {
  /** The package.json it is in. */
  file: string;
  name: string;
  reason: string;
}

export interface PrunedEntries {
  /** The new content of the files that change. */
  contents: Map<string, string>;
  kept: KeptEntry[];
  /** The hash of what PodoKit generates, for a file that was all PodoKit's and now holds a kept entry. */
  generated: Map<string, string>;
}

export interface PruneOptions {
  /** The project with the files of the module gone. */
  project: StagedProject;
  module: ModuleManifest;
  /** What `ownersEntries` found when the module was added; undefined before PodoKit recorded it. */
  ownersBefore: string[] | undefined;
  /** The project without the module. */
  rest: GeneratedProject;
  snapshot: LockSnapshot;
}

/**
 * Takes the entries of a module that is being removed out of the shared files. An entry
 * stays when the rest of the project generates it or the owner had it before, and a package
 * also when the owner's code names it or nobody can tell whose it is.
 */
export function pruneEntries(options: PruneOptions): PrunedEntries {
  const { project, module } = options;
  const generated = generatedEntries(options.rest);
  const before = new Set(options.ownersBefore);
  const result: PrunedEntries = { contents: new Map(), kept: [], generated: new Map() };

  for (const [app, declared] of modulePackageOverlays(module)) {
    const file = appPackage(app);
    if (!project.exists(file)) continue;
    const text = project.text(file);
    const pkg = parseProjectJson<AppPackage>(file, text);
    const unedited = isGenerated(options, file);
    const going: [Section, string][] = [];
    const staying: [Section, string][] = [];
    const decide = (section: Section, otherReason: (name: string) => string | undefined): void => {
      for (const [name, wanted] of Object.entries(declared[section] ?? {})) {
        const value = pkg[section]?.[name];
        const entry = entryName(file, `${section}.${name}`);
        if (value === undefined || generated.has(entry)) continue;
        const reason = before.has(entry)
          ? "you had it before the module"
          : value !== wanted && !unedited
            ? `it is "${value}", where the module has "${wanted}"`
            : otherReason(name);
        (reason ? staying : going).push([section, name]);
        if (reason) result.kept.push({ file, name, reason });
      }
    };
    decide("scripts", () => undefined);
    const usedBy = ownersUse(options, app, without(pkg, going).scripts ?? {});
    for (const section of PACKAGES) {
      decide(section, (name) => {
        const user = usedBy(name);
        if (user) return `${user} uses it`;
        // Types follow their package, unless the owner had that one without them.
        const typed = staying.find(([from, other]) =>
          name === `@types/${other}` && !before.has(entryName(file, `${from}.${other}`))
        );
        if (typed) return `${typed[1]} stays`;
        if (options.ownersBefore || unedited) return undefined;
        return "it is not known whether you had it before the module, which an earlier PodoKit added";
      });
    }
    if (going.length) result.contents.set(file, withEntries(text, without(pkg, going)));
    if (staying.length && unedited) {
      result.generated.set(file, hashContent(packageText(without(pkg, [...going, ...staying]))));
    }
  }

  const lines = new Set((module.env ?? []).filter((line) => {
    const entry = entryName(ENV_EXAMPLE, line);
    return !generated.has(entry) && !before.has(entry);
  }));
  if (lines.size && project.exists(ENV_EXAMPLE)) {
    result.contents.set(ENV_EXAMPLE, withoutLines(project.text(ENV_EXAMPLE), lines));
  }
  return result;
}

function packageText(pkg: AppPackage): string {
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

function without(pkg: AppPackage, entries: [Section, string][]): AppPackage {
  const next: AppPackage = { ...pkg };
  for (const [section, name] of entries) {
    const { [name]: _, ...others } = next[section]!;
    if (Object.keys(others).length) next[section] = others;
    else delete next[section];
  }
  return next;
}

/** Takes out blocks of lines, each with the blank line that `podo add` wrote in front of it. */
function withoutLines(content: string, drop: Set<string>): string {
  const lines = content.split("\n");
  const kept: string[] = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!drop.has(lines[index]!)) {
      kept.push(lines[index]!);
      continue;
    }
    while (index + 1 < lines.length && drop.has(lines[index + 1]!)) index += 1;
    // Text of the owner right below the block keeps its distance to the text above.
    if (kept.at(-1) === "" && !lines[index + 1]) kept.pop();
  }
  return kept.join("\n");
}

/** Whether a file holds only what PodoKit generated, as far as the lock can be relied on. */
function isGenerated({ snapshot }: PruneOptions, path: string): boolean {
  return isRecordTrue(snapshot.previous, path) && snapshot.clean.has(path);
}

const CODE = new Set([".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".svelte", ".css"]);

/**
 * Finds where the owner's part of an app names a package: in a file that PodoKit did
 * not generate, or in a script. Generated files do not count, because the template and
 * the modules declare the packages they import.
 */
function ownersUse(
  options: PruneOptions,
  app: string,
  scripts: Record<string, string>,
): (name: string) => string | undefined {
  const sources = new Map<string, string>();
  for (const path of options.project.files(`apps/${app}`)) {
    if (!CODE.has(extname(path)) || isGenerated(options, path)) continue;
    sources.set(path, options.project.read(path).toString());
  }
  return (name) => {
    const quoted = new RegExp(`(["'\`])${name.replace(/[.*+?^\${}()|[\]\\]/g, "\\$&")}(?:/[^"'\`\\n]*)?\\1`);
    for (const [path, source] of sources) if (quoted.test(source)) return path;
    const script = Object.keys(scripts).find((key) => scripts[key]!.split(/[^\w@./-]+/).includes(name));
    return script && `the script "${script}"`;
  };
}
