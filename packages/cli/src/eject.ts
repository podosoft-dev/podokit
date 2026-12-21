import { existsSync } from "node:fs";
import { join } from "node:path";
import { mergeOwnedGlobs, readFilesLock, readManifest, writeFilesLock, writeManifest } from "./lockfile";
import { NotAProjectError } from "./inspect";
import { asOneChange } from "./project-files";

/**
 * Take ownership of PodoKit-managed files: flip their lock tier to `owned` so
 * `podo update` skips them from then on (they show up only in `podo diff`).
 * File-level and reversible by re-recording, unlike CRA's one-way eject.
 */
export interface EjectResult {
  ejected: string[];
  /** Paths not tracked in the lock (nothing to eject). */
  unknown: string[];
}

export function eject(projectRoot: string, paths: string[]): EjectResult {
  return asOneChange(projectRoot, `podo eject ${paths.join(" ")}`, () => ejectPaths(projectRoot, paths));
}

function ejectPaths(projectRoot: string, paths: string[]): EjectResult {
  const lock = readFilesLock(projectRoot);
  if (!lock) throw new NotAProjectError();
  const result: EjectResult = { ejected: [], unknown: [] };
  for (const path of paths) {
    const entry = lock.files[path];
    if (!entry || !existsSync(join(projectRoot, path))) {
      result.unknown.push(path);
      continue;
    }
    if (entry.tier !== "owned") {
      // A managed file's baseline is what the template generated.
      entry.templateHash = entry.outHash;
      entry.tier = "owned";
      result.ejected.push(path);
    }
  }
  if (result.ejected.length) {
    // Persist ejected paths into the manifest's ownedGlobs so they stay owned
    // across the next add/update, which rebuilds every tier from ownedGlobs.
    const manifest = readManifest(projectRoot);
    writeFilesLock(projectRoot, lock);
    if (manifest) {
      manifest.ownedGlobs = mergeOwnedGlobs(manifest.ownedGlobs, result.ejected);
      writeManifest(projectRoot, manifest);
    }
  }
  return result;
}
