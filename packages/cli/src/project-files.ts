import {
  appendFileSync,
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, sep, win32 } from "node:path";
import { editableText, hashFile, keepLineEndings } from "./file-content";

/**
 * Every command that changes a project writes and deletes through this file. No
 * path leads it out of the project, and a command that fails or is killed half
 * way leaves no half: what it had changed is taken back.
 *
 * Running a command over its own half would not do. Nothing tells the packages it
 * wrote into package.json from the owner's, or a merge it wrote from an edit. So
 * the content of each file goes to a log before the file changes. The command
 * deletes the log when it is done; a log that is still there belongs to a command
 * that was killed, and the next one that writes takes its changes back first.
 */

const RECORDS = ".podokit";
const LOG = `${RECORDS}/unfinished.log`;
/** A command writes for a few seconds at most. A log this old is not in use, whoever has the process number now. */
const LOG_IN_USE_MS = 60_000;
/** How long a command waits for another one that is writing. */
const WAIT_MS = 10_000;

interface LogHeader {
  command: string;
  pid: number;
}

/** One change, logged before it is made. Contents are base64; null stands for no file. */
interface LogEntry {
  path: string;
  before: string | null;
  after: string | null;
  /** Permissions of the file that was there. */
  mode?: number;
  /** The outermost folder that the change creates. */
  folder?: string;
}

interface Change {
  projectRoot: string;
  command: string;
  changedSince: ReadonlySet<string>;
  records: string;
  logging: boolean;
}

/** The change being made. Commands are synchronous, so there is one at a time. */
let current: Change | undefined;

/** Another command is writing, or wrote after this one had read the project. This one has changed nothing. */
class Overtaken extends Error {}

const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const modeOf = (file: string): number => statSync(file).mode & 0o7777;
const errorCode = (error: unknown): string | undefined => (error as NodeJS.ErrnoException).code;

/**
 * The absolute path of a project file that is about to be written, or with `entry`
 * of one about to be deleted. Refuses a path that leads out of the project by
 * itself or through a link. Lock files, manifests, and modules all name paths.
 */
export function insideProject(projectRoot: string, path: string, use: "file" | "entry" = "file"): string {
  const refusal = `${path} leads outside the project, and podo changes files only inside it.`;
  if (!path || path.startsWith("/") || win32.isAbsolute(path) || path.split(/[\\/]/).includes("..")) {
    throw new Error(refusal);
  }
  const target = join(projectRoot, path);
  const root = realpathSync(projectRoot);
  // Deleting a link leaves alone what it points to, so there only the folder counts.
  let existing = use === "entry" ? dirname(target) : target;
  while (!lstatSync(existing, { throwIfNoEntry: false })) existing = dirname(existing);
  let real: string;
  try {
    real = realpathSync(existing);
  } catch {
    throw new Error(`${path} leads through a link to nowhere: ${existing}`);
  }
  if (real !== root && !real.startsWith(root + sep)) throw new Error(`${refusal} ${existing} is in fact ${real}.`);
  return target;
}

/** Writes a file of the project; one that is there already keeps its line endings. */
export function writeProjectFile(projectRoot: string, path: string, content: string | Buffer): void {
  const target = insideProject(projectRoot, path);
  const before = existsSync(target) ? readProjectFile(projectRoot, path) : null;
  const after = Buffer.from((before ? keepLineEndings(content, before) : content) as string);
  if (before?.equals(after)) return;
  log(projectRoot, path, before, after);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, after);
}

export function removeProjectFile(projectRoot: string, path: string): void {
  const target = insideProject(projectRoot, path, "entry");
  if (!lstatSync(target, { throwIfNoEntry: false })) return;
  log(projectRoot, path, existsSync(target) ? readProjectFile(projectRoot, path) : null, null);
  rmSync(target);
}

/** Removes a folder that is empty now, and those above it that are, up to `last` or the project. */
export function removeEmptyFolders(projectRoot: string, folder: string, last?: string): void {
  for (let path = folder; path !== "." && path !== "/"; path = dirname(path)) {
    try {
      rmdirSync(join(projectRoot, path));
    } catch (error) {
      if (errorCode(error) !== "ENOENT") return;
    }
    if (path === last) return;
  }
}

/** Reads a file of the project, and names it when that fails. */
export function readProjectFile(projectRoot: string, path: string): Buffer {
  try {
    return readFileSync(join(projectRoot, path));
  } catch (error) {
    if (errorCode(error) === "EISDIR") {
      throw new Error(
        `Cannot read ${path}: it is a folder here, and PodoKit has a file of that name. Move the folder, then run this again.`,
      );
    }
    throw new Error(`Cannot read ${path}: ${messageOf(error)}`);
  }
}

/** Parses a JSON file of the project, and names it when that fails. */
export function parseProjectJson<T>(path: string, content: string | Buffer): T {
  const text = editableText(path, content);
  try {
    return JSON.parse(text) as T;
  } catch (error) {
    throw new Error(`Cannot read ${path}: ${messageOf(error)}`);
  }
}

export function readProjectJson<T>(projectRoot: string, path: string): T {
  return parseProjectJson(path, readProjectFile(projectRoot, path));
}

/**
 * Runs a command that changes a project, so that it makes all of its changes or
 * none. A command run inside another one is a part of that one. When another process
 * writes to the project at the same time, the command waits for it and starts over.
 */
export function asOneChange<T>(projectRoot: string, command: string, run: () => T): T {
  if (current) return run();
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    try {
      return changeOnce(projectRoot, command, run);
    } catch (error) {
      if (!(error instanceof Overtaken) || Date.now() > deadline) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}

function changeOnce<T>(projectRoot: string, command: string, run: () => T): T {
  const changedSince = takeBackUnfinished(projectRoot);
  const change: Change = { projectRoot, command, changedSince, records: records(projectRoot), logging: false };
  current = change;
  try {
    const result = run();
    if (change.logging) deleteLog(projectRoot);
    return result;
  } catch (error) {
    if (!change.logging) throw error;
    const reason = `${command} stopped: ${messageOf(error)}`;
    try {
      takeBack(projectRoot, readLog(projectRoot)!.entries);
      deleteLog(projectRoot);
    } catch (failure) {
      throw new Error(
        `${reason}\nWhat it had changed could not be taken back: ${messageOf(failure)}\n` +
          "Solve that and run the command again. It takes those changes back first.",
      );
    }
    throw new Error(`${reason}\nNothing was changed.`);
  } finally {
    current = undefined;
  }
}

/**
 * Whether a file holds what a killed command wrote, with changes that the owner made
 * since. Such a file stayed as it is when the changes of that command were taken back.
 */
export function isChangedSinceKill(path: string): boolean {
  return current?.changedSince.has(path) ?? false;
}

/** The command that was killed and has left a part of its changes in the project. */
export function unfinishedCommand(projectRoot: string): string | null {
  const unfinished = readLog(projectRoot);
  return unfinished?.entries.length && !isRunning(projectRoot, unfinished.header) ? unfinished.header.command : null;
}

/** What a command that only reads says about `unfinishedCommand`, or an empty string when there is none. */
export function describeUnfinished(projectRoot: string): string {
  const command = unfinishedCommand(projectRoot);
  return command === null
    ? ""
    : `${command} did not finish, and this project holds a part of its changes. Run it again; ` +
        "the next podo command that changes the project takes them back first.\n";
}

/** The two files that every command that changes a project writes. */
function records(projectRoot: string): string {
  return ["manifest.json", "files.lock"]
    .map((name) => join(projectRoot, RECORDS, name))
    .map((file) => (existsSync(file) ? readFileSync(file, "utf8") : ""))
    .join("\0");
}

function log(projectRoot: string, path: string, before: Buffer | null, after: Buffer | null): void {
  if (!current) return;
  if (!current.logging) startLog(current);
  const entry: LogEntry = {
    path,
    before: before && before.toString("base64"),
    after: after && after.toString("base64"),
    mode: before ? modeOf(join(projectRoot, path)) : undefined,
    folder: outermostMissingFolder(projectRoot, path),
  };
  appendFileSync(join(projectRoot, LOG), `${JSON.stringify(entry)}\n`);
}

function startLog(change: Change): void {
  const { projectRoot, command } = change;
  const header: LogHeader = { command, pid: process.pid };
  try {
    mkdirSync(dirname(insideProject(projectRoot, LOG)), { recursive: true });
    writeFileSync(join(projectRoot, LOG), `${JSON.stringify(header)}\n`, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (errorCode(error) === "EEXIST") throw new Overtaken(isWriting("Another podo command"));
    throw new Error(`${command} cannot write to this project: ${messageOf(error)}\nNothing was changed.`);
  }
  if (records(projectRoot) !== change.records) {
    deleteLog(projectRoot);
    throw new Overtaken(isWriting("Another podo command"));
  }
  change.logging = true;
}

const isWriting = (command: string): string =>
  `${command} is writing to this project. Nothing was changed. Run this again when it has finished.`;

function deleteLog(projectRoot: string): void {
  rmSync(join(projectRoot, LOG));
  // Only there for the log when the project has no records.
  removeEmptyFolders(projectRoot, RECORDS);
}

function outermostMissingFolder(projectRoot: string, path: string): string | undefined {
  let missing: string | undefined;
  for (let folder = dirname(path); !existsSync(join(projectRoot, folder)); folder = dirname(folder)) missing = folder;
  return missing;
}

function readLog(projectRoot: string): { header: LogHeader; entries: LogEntry[] } | null {
  const file = join(projectRoot, LOG);
  if (!existsSync(file)) return null;
  const lines = readFileSync(file, "utf8").split("\n");
  // Empty, or the beginning of a line for a change that was not made.
  lines.pop();
  try {
    const [header, ...entries] = lines.map((line) => JSON.parse(line) as unknown);
    return { header: (header ?? { command: "", pid: 0 }) as LogHeader, entries: entries as LogEntry[] };
  } catch (error) {
    throw new Error(
      `Cannot read ${LOG}: ${messageOf(error)}\n` +
        "It holds what an unfinished podo command had changed. Delete it to go on with the files as they are.",
    );
  }
}

function isRunning(projectRoot: string, { pid }: LogHeader): boolean {
  if (!pid || pid === process.pid) return false;
  if (Date.now() - statSync(join(projectRoot, LOG)).mtimeMs > LOG_IN_USE_MS) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return errorCode(error) === "EPERM";
  }
}

function takeBackUnfinished(projectRoot: string): ReadonlySet<string> {
  const unfinished = readLog(projectRoot);
  if (!unfinished) return new Set();
  const { header, entries } = unfinished;
  if (isRunning(projectRoot, header)) throw new Overtaken(isWriting(`${header.command} (process ${header.pid})`));
  let changedSince: Set<string>;
  try {
    changedSince = takeBack(projectRoot, entries);
    deleteLog(projectRoot);
  } catch (error) {
    throw new Error(
      `${header.command} did not finish the last time, and what it had changed cannot be taken back: ${messageOf(error)}\n` +
        `Solve that and run this again, or delete ${LOG} to go on with the files as they are.`,
    );
  }
  if (entries.length) {
    process.stderr.write(
      `${header.command} did not finish the last time. What it had changed was taken back.\n` +
        (changedSince.size
          ? `You changed these files since, so they stay as they are:\n${[...changedSince].map((path) => `  - ${path}\n`).join("")}`
          : ""),
    );
  }
  return changedSince;
}

/** Gives every logged file its content of before. Returns the ones that the owner has changed since, which stay. */
function takeBack(projectRoot: string, entries: LogEntry[]): Set<string> {
  const files = new Map<string, { first: LogEntry; contents: (Buffer | null)[] }>();
  const decode = (content: string | null): Buffer | null => (content === null ? null : Buffer.from(content, "base64"));
  for (const entry of entries) {
    const file = files.get(entry.path) ?? { first: entry, contents: [] };
    file.contents.push(decode(entry.before), decode(entry.after));
    files.set(entry.path, file);
  }
  const changedSince = new Set<string>();
  // Backwards, so that a folder is empty when the file it was created for goes.
  for (const [path, { first, contents }] of [...files].reverse()) {
    const target = insideProject(projectRoot, path);
    const disk = existsSync(target) ? readProjectFile(projectRoot, path) : null;
    // A process killed while it writes a file leaves the beginning of the content. Other line endings are no change.
    const isOurs = contents.some((content) =>
      disk === null || content === null
        ? content === disk
        : content.subarray(0, disk.length).equals(disk) || hashFile(content) === hashFile(disk)
    );
    const before = contents[0]!;
    if (!isOurs) {
      if (disk) changedSince.add(path);
    } else if (before === null) {
      rmSync(target, { force: true });
      if (first.folder) removeEmptyFolders(projectRoot, dirname(path), first.folder);
    } else {
      if (!disk?.equals(before)) {
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, before);
      }
      if (first.mode !== undefined && modeOf(target) !== first.mode) chmodSync(target, first.mode);
    }
  }
  return changedSince;
}
