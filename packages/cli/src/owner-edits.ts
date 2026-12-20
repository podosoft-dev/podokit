import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { VfsFile, VfsTree } from "@podosoft/podokit-template-engine";
import { assembleProject } from "./assemble";
import { editableText, hashFile } from "./file-content";
import {
  FILES_LOCK_SCHEMA_VERSION,
  manifestTemplateVars,
  readFilesLock,
  readManifest,
  recordedTemplateHash,
  walkFiles,
} from "./lockfile";
import { readProjectFile, removeEmptyFolders, removeProjectFile, writeProjectFile } from "./project-files";
import { firstLine, recordedProject, type PreviousSources, type RecordedProject } from "./recorded-project";
import { installAdvice } from "./registry";
import { mergeEdited, treeText } from "./update";

/**
 * The owner's edits, for the commands besides `podo update` that write a managed
 * file as a whole: `podo add`, `podo remove`, and `podo provider set`. They find and
 * merge an edit as the update does, but refuse where it leaves conflict markers.
 */

export type EditOptions = Pick<PreviousSources, "fetchTemplates" | "fetchModule">;

export interface GeneratedFiles {
  /** Whether a file that the lock names as generated holds something else than PodoKit generated. */
  isEdited(path: string): boolean;
  /** What the project's templates and modules generated for a path; null for a file they do not have. */
  content(path: string): string | null;
  /** An edited file with `next` merged into it, or null when they change the same lines. */
  merge(path: string, next: VfsFile): string | Buffer | null;
}

/**
 * What PodoKit generated before the command at hand. The templates of the version
 * the project is on are fetched only when the lock and the installed templates
 * leave a file in doubt.
 */
export function generatedFiles(
  projectRoot: string,
  templatesDir: string,
  options: EditOptions = {},
): GeneratedFiles {
  const manifest = readManifest(projectRoot);
  const lock = readFilesLock(projectRoot);
  // Up to version 4 the lock can name an edit as generated; see FILES_LOCK_SCHEMA_VERSION.
  const trusted = lock !== null && lock.schemaVersion >= FILES_LOCK_SCHEMA_VERSION;
  let installed: VfsTree | undefined;
  let recorded: Pick<RecordedProject, "tree" | "doubt"> | undefined;

  const installedTree = (): VfsTree => {
    installed ??= manifest && existsSync(join(templatesDir, manifest.template))
      ? assembleProject({
          templatesDir,
          template: manifest.template,
          answers: manifestTemplateVars(manifest),
          modules: manifest.modules,
          projectRoot,
        })
      : new Map();
    return installed;
  };

  const unknown = (path: string, reason: string, advice = "Check npm registry access"): Error =>
    new Error(
      `Cannot tell what you edited in ${path} without the templates of PodoKit ${manifest?.podokitVersion}, ` +
        `which this project is on: ${reason}\n` +
        `Nothing was changed. ${advice}, or run podo update --apply first.`,
    );

  const recordedFiles = (path: string): Pick<RecordedProject, "tree" | "doubt"> => {
    if (recorded) return recorded;
    if (!manifest || !lock) return { tree: installedTree(), doubt: () => null };
    try {
      recorded = recordedProject(projectRoot, templatesDir, { manifest, lock }, options, [path]);
    } catch (error) {
      throw unknown(path, firstLine(error), installAdvice(error));
    }
    return recorded;
  };

  const recordedHash = (path: string): string | undefined => recordedTemplateHash(lock?.files[path]);

  /** What the recorded versions generated for a path. Refuses when a version that is missing leaves that open. */
  const recordedTree = (path: string): VfsTree => {
    const { tree, doubt } = recordedFiles(path);
    const reason = doubt(path, recordedHash(path));
    if (reason) throw unknown(path, reason);
    return tree;
  };

  const content = (path: string): string | null => {
    const file = installedTree().get(path);
    return file && hashFile(file.content) === recordedHash(path)
      ? treeText(installedTree(), path)
      : treeText(recordedTree(path), path);
  };

  return {
    content,
    isEdited(path) {
      const disk = hashFile(readFileSync(join(projectRoot, path)));
      if (disk !== recordedHash(path)) return true;
      const generates = (tree: VfsTree): boolean => {
        const file = tree.get(path);
        return file !== undefined && hashFile(file.content) === disk;
      };
      return !trusted && !generates(installedTree()) && !generates(recordedTree(path));
    },
    merge(path, next) {
      const current = readFileSync(join(projectRoot, path));
      const nextHash = hashFile(next.content);
      if (hashFile(current) === nextHash || recordedHash(path) === nextHash) return current;
      const merge = mergeEdited(path, content(path), current, next.content);
      if ("keep" in merge) return merge.why === "same-template" ? current : null;
      return merge.conflicts > 0 ? null : merge.merged;
    },
  };
}

/** A project whose changes wait until the command knows that all of them work. */
export interface StagedProject {
  root: string;
  exists(path: string): boolean;
  read(path: string): Buffer;
  /** A file to change a part of, with line feeds. Refuses one that is not UTF-8 text. */
  text(path: string): string;
  /** The files below a folder, without the ones that `walkFiles` leaves out. */
  files(folder: string): string[];
  write(path: string, content: string | Buffer): void;
  remove(path: string): void;
  /** Makes every change on the disk. */
  commit(): void;
}

export function stageProject(root: string): StagedProject {
  /** The new content of each changed file; null for a removed one. */
  const changes = new Map<string, Buffer | null>();
  const exists = (path: string): boolean => (changes.has(path) ? changes.get(path) !== null : existsSync(join(root, path)));
  const read = (path: string): Buffer => changes.get(path) ?? readProjectFile(root, path);
  return {
    root,
    exists,
    read,
    text: (path) => editableText(path, read(path)),
    files: (folder) => {
      const staged = [...changes.keys()].filter((path) => path.startsWith(`${folder}/`));
      return [...new Set([...walkFiles(root, folder), ...staged])].filter(exists);
    },
    write: (path, content) => {
      changes.set(path, Buffer.from(content as string));
    },
    remove: (path) => {
      changes.set(path, null);
    },
    commit: () => {
      for (const [path, content] of changes) {
        if (content) {
          writeProjectFile(root, path, content);
        } else {
          removeProjectFile(root, path);
          removeEmptyFolders(root, dirname(path));
        }
      }
    },
  };
}

/** What the owner can do about edits that do not merge. `command` is the one that refused. */
export function editsDoNotMerge(paths: string[], command: string): string {
  return (
    `You edited these files, and the edits do not merge with the version that ${command} writes:\n` +
    `${paths.map((path) => `  - ${path}`).join("\n")}\n` +
    `For each of them, either take the edit out with podo restore <path>, run ${command}, and make the edit again; ` +
    `or keep your version with podo eject <path>, run ${command}, and copy over what podo diff <path> then shows.\n`
  );
}
