import {
  appendFileSync,
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, sep, win32 } from "node:path";
import { editableText, hashFile, keepLineEndings } from "./file-content";

/**
 * Every command that changes a project writes and deletes through this file, and no
 * path leads it out of the project. One that runs in `asOneChange` leaves no half when
 * it fails or is killed half way: what it had changed is taken back. Those are add,
 * remove, provider set, update, eject, and restore; the others write files of their
 * own, one by one. A machine that stops is another matter: nothing here waits until the
 * disk has the log.
 *
 * Running a command over its own half would not do. Nothing tells the packages it
 * wrote into package.json from the owner's, or a merge it wrote from an edit. So
 * the content of each file goes to a log before the file changes. The command
 * deletes the log when it is done; a log that is still there belongs to a command
 * that was killed, and the next one that writes takes its changes back first.
 *
 * Git ignores the log, so it is still there after git put another version of the
 * project in place. The manifest and the lock tell: a command writes them last, and
 * its log says which ones it started from. The half is in the project only as long
 * as it has those, or the ones that the command wrote.
 */

const RECORDS = ".podokit";
/** They tell the state of a project. */
const STATE_FILES = [`${RECORDS}/manifest.json`, `${RECORDS}/files.lock`];
const LOG = `${RECORDS}/unfinished.log`;
/** A command writes for a few seconds at most. A log this old is not in use, whoever has the process number now. */
const LOG_IN_USE_MS = 60_000;
/** How long a command waits for another one that is writing. */
const WAIT_MS = 10_000;

interface LogHeader {
  command: string;
  pid: number;
  /** The state that the command started from: the hash of each of STATE_FILES, or null for one that was not there. */
  from?: (string | null)[];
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

interface Log {
  header: LogHeader;
  entries: LogEntry[];
  /** Nothing comes after the logged changes. */
  complete: boolean;
}

interface Write {
  path: string;
  before: Buffer | null;
  after: Buffer;
}

interface Change {
  projectRoot: string;
  command: string;
  changedSince: ReadonlySet<string>;
  /** The state files when the command began. */
  from: (string | null)[];
  /** What the command has written to them. It reaches the disk at the end. */
  state: Map<string, Buffer>;
  logging: boolean;
  /** Paths that are no files. */
  leftOut: Set<string>;
}

/** Receives a message for the owner, with a line feed at its end. */
export type Notify = (notice: string) => void;
const toStderr: Notify = (notice) => {
  process.stderr.write(notice);
};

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
  const write = plannedWrite(projectRoot, path, content);
  if (current && STATE_FILES.includes(path)) {
    current.state.set(path, Buffer.from(content as string));
  } else if (write) {
    log(projectRoot, path, write.before, write.after);
    writeNow(projectRoot, write);
  }
}

/** What writing a file comes to, or null when it holds that already. */
function plannedWrite(projectRoot: string, path: string, content: string | Buffer): Write | null {
  const target = insideProject(projectRoot, path);
  const before = existsSync(target) ? readProjectFile(projectRoot, path) : null;
  const after = Buffer.from((before ? keepLineEndings(content, before) : content) as string);
  return before?.equals(after) ? null : { path, before, after };
}

function writeNow(projectRoot: string, { path, after }: Write): void {
  const target = join(projectRoot, path);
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
  const written = current?.state.get(path);
  if (written) return written;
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
 * `notify` receives what there is to say about a command that was killed before.
 */
export function asOneChange<T>(projectRoot: string, command: string, run: () => T, notify: Notify = toStderr): T {
  if (current) return run();
  const deadline = Date.now() + WAIT_MS;
  for (;;) {
    try {
      return changeOnce(projectRoot, command, run, notify);
    } catch (error) {
      if (!(error instanceof Overtaken) || Date.now() > deadline) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50);
    }
  }
}

function changeOnce<T>(projectRoot: string, command: string, run: () => T, notify: Notify): T {
  const changedSince = takeBackUnfinished(projectRoot, notify);
  const change: Change = {
    projectRoot,
    command,
    changedSince,
    from: stateFiles(projectRoot),
    state: new Map(),
    logging: false,
    leftOut: new Set(),
  };
  current = change;
  try {
    const result = run();
    finish(change);
    if (change.leftOut.size) {
      notify(`${command} left these out. They are links that lead nowhere or in a circle, or no files at all:\n${list([...change.leftOut])}`);
    }
    return result;
  } catch (error) {
    if (!change.logging) throw error;
    change.state.clear();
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

/** Says at the end of the command that it left a path of the project out, because it is no file. */
export function leaveOut(path: string): void {
  current?.leftOut.add(path);
}

/**
 * Writes the state files. The log says before that nothing comes after them, so a
 * project that has both of them has all that the command did.
 */
function finish(change: Change): void {
  const { projectRoot } = change;
  const state = new Map(change.state);
  change.state.clear();
  const writes = [...state].flatMap(([path, content]) => plannedWrite(projectRoot, path, content) ?? []);
  if (!change.logging && !writes.length) return;
  if (!change.logging) startLog(change);
  appendLog(projectRoot, [
    ...writes.map(({ path, before, after }) => logEntry(projectRoot, path, before, after)),
    { complete: true },
  ]);
  for (const write of writes) writeNow(projectRoot, write);
  deleteLog(projectRoot);
}

/**
 * Whether a file holds what a killed command wrote, with changes that the owner made
 * since. Such a file stayed as it is when the changes of that command were taken back.
 */
export function isChangedSinceKill(path: string): boolean {
  return current?.changedSince.has(path) ?? false;
}

/**
 * What a command that only reads says about a command that was killed and has left a
 * part of its changes, or an empty string when there is none.
 */
export function describeUnfinished(projectRoot: string): string {
  const unfinished = readLog(projectRoot);
  if (!unfinished?.entries.length || isRunning(projectRoot, unfinished.header)) return "";
  const { command } = unfinished.header;
  const { others, complete } = standingOf(projectRoot, unfinished);
  if (others.length) {
    return leftBehind(projectRoot, unfinished.entries).length
      ? `${movedOn(command, others)}The next podo command that changes the project takes nothing back, and says what you can do.\n`
      : "";
  }
  return complete || isAsBefore(projectRoot, unfinished.entries)
    ? ""
    : `${command} did not finish, and this project holds a part of its changes. Run it again; ` +
        "the next podo command that changes the project takes them back first.\n";
}

/** The state files as they are on the disk. */
function stateFiles(projectRoot: string): (string | null)[] {
  return STATE_FILES
    .map((path) => join(projectRoot, path))
    .map((file) => (existsSync(file) ? readFileSync(file, "utf8") : null));
}

function log(projectRoot: string, path: string, before: Buffer | null, after: Buffer | null): void {
  if (!current) return;
  if (!current.logging) startLog(current);
  appendLog(projectRoot, [logEntry(projectRoot, path, before, after)]);
}

function logEntry(projectRoot: string, path: string, before: Buffer | null, after: Buffer | null): LogEntry {
  return {
    path,
    before: before && before.toString("base64"),
    after: after && after.toString("base64"),
    mode: before ? modeOf(join(projectRoot, path)) : undefined,
    folder: outermostMissingFolder(projectRoot, path),
  };
}

function appendLog(projectRoot: string, lines: object[]): void {
  appendFileSync(join(projectRoot, LOG), lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
}

function startLog(change: Change): void {
  const { projectRoot, command, from } = change;
  const header: LogHeader = { command, pid: process.pid, from: from.map((content) => content && hashFile(content)) };
  try {
    mkdirSync(dirname(insideProject(projectRoot, LOG)), { recursive: true });
    writeFileSync(join(projectRoot, LOG), `${JSON.stringify(header)}\n`, { flag: "wx", mode: 0o600 });
  } catch (error) {
    if (errorCode(error) === "EEXIST") throw new Overtaken(isWriting("Another podo command"));
    throw new Error(`${command} cannot write to this project: ${messageOf(error)}\nNothing was changed.`);
  }
  if (stateFiles(projectRoot).some((content, index) => content !== from[index])) {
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

function readLog(projectRoot: string): Log | null {
  const file = join(projectRoot, LOG);
  if (!existsSync(file)) return null;
  const lines = readFileSync(file, "utf8").split("\n");
  // Empty, or the beginning of a line for a change that was not made.
  lines.pop();
  try {
    const [header, ...changes] = lines.map((line) => JSON.parse(line) as unknown);
    const entries = changes.filter((change) => !(change as Partial<Log>).complete);
    return {
      header: (header ?? { command: "", pid: 0 }) as LogHeader,
      entries: entries as LogEntry[],
      complete: entries.length < changes.length,
    };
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

/**
 * Where the project stands to a killed command. `others` are the state files that the
 * command neither found nor wrote. With one of them the project is in another state,
 * which git or the owner made, and which is not for the log to change. `complete` is
 * a project in which the command had made all of its changes.
 */
function standingOf(projectRoot: string, { header, entries, complete }: Log): { others: string[]; complete: boolean } {
  const others: string[] = [];
  let isLast = complete;
  for (const [index, path] of STATE_FILES.entries()) {
    const disk = contentOnDisk(projectRoot, path);
    const isFirst = (disk && hashFile(disk)) === header.from?.[index];
    const contents = loggedFiles(entries.filter((entry) => entry.path === path))[0]?.[1].contents ?? [];
    if (!isFirst && !contents.some((content) => holds(disk, content))) others.push(path);
    isLast &&= contents.length ? isSame(disk, contents.at(-1)!) : isFirst;
  }
  return { others, complete: isLast };
}

const movedOn = (command: string, others: string[]): string =>
  `${command} did not finish the last time, and the project is in another state now: ` +
  `${others.join(" and ")} changed since, for example through git.\n`;

function takeBackUnfinished(projectRoot: string, notify: Notify): ReadonlySet<string> {
  const unfinished = readLog(projectRoot);
  if (!unfinished) return new Set();
  const { header, entries } = unfinished;
  if (isRunning(projectRoot, header)) throw new Overtaken(isWriting(`${header.command} (process ${header.pid})`));
  const { others, complete } = entries.length ? standingOf(projectRoot, unfinished) : { others: [], complete: false };
  if (others.length) {
    setAside(projectRoot, unfinished, others, notify);
    return new Set();
  }
  let changedSince = new Set<string>();
  try {
    if (!complete) changedSince = takeBack(projectRoot, entries);
    deleteLog(projectRoot);
  } catch (error) {
    throw new Error(
      `${header.command} did not finish the last time, and what it had changed cannot be taken back: ${messageOf(error)}\n` +
        `Solve that and run this again, or delete ${LOG} to go on with the files as they are.`,
    );
  }
  if (complete) {
    notify(`${header.command} was cut off the last time, but it had made all of its changes. They stay.\n`);
  } else if (entries.length) {
    notify(
      `${header.command} did not finish the last time. What it had changed was taken back.\n` +
        (changedSince.size
          ? `These files hold something else since, so they stay as they are:\n${list([...changedSince])}`
          : ""),
    );
  }
  return changedSince;
}

function list(paths: string[]): string {
  const shown = paths.slice(0, 10);
  const more = paths.length - shown.length;
  return shown.map((path) => `  - ${path}\n`).join("") + (more ? `  and ${more} more\n` : "");
}

/**
 * Keeps the log of a command whose half may or may not be in the project, under
 * another name. When files hold what that command wrote, the command at hand stops
 * this once: over a half it would leave a mixture that nobody can take back.
 */
function setAside(
  projectRoot: string,
  { header: { command }, entries }: Log,
  others: string[],
  notify: Notify,
): void {
  const left = leftBehind(projectRoot, entries);
  let number = 1;
  while (existsSync(join(projectRoot, asideLog(number)))) number += 1;
  const aside = asideLog(number);
  renameSync(join(projectRoot, LOG), join(projectRoot, aside));
  const goBack =
    `bring ${others.join(" and ")} back as it was then, for example by going back to that branch, ` +
    `rename ${aside} to ${LOG}, and run ${command} again. It takes its changes back first.`;
  if (!left.length) {
    notify(
      `${movedOn(command, others)}None of the changes of that command are in it. Delete ${aside}, which has the earlier content ` +
        `of the files. Or, to go on with those changes, ${goBack}\n`,
    );
    return;
  }
  throw new Error(
    `${movedOn(command, others)}Nothing was changed or taken back. These files are as that command left them:\n${list(left)}` +
      "If the project is as it should be, for example because git brought the finished change, run this again and delete " +
      `${aside}.\nIf it holds only a part of that command, ${goBack}`,
  );
}

const asideLog = (number: number): string => `${RECORDS}/unfinished-${number}.log`;

const decode = (content: string | null): Buffer | null => (content === null ? null : Buffer.from(content, "base64"));

const contentOnDisk = (projectRoot: string, path: string): Buffer | null =>
  existsSync(join(projectRoot, path)) ? readProjectFile(projectRoot, path) : null;

/** Other line endings are no difference. */
const isSame = (disk: Buffer | null, content: Buffer | null): boolean =>
  disk === null || content === null ? content === disk : hashFile(content) === hashFile(disk);

/** Whether a file has a logged content, or the beginning of it: a process killed while it writes leaves that. */
const holds = (disk: Buffer | null, content: Buffer | null): boolean =>
  isSame(disk, content) || (disk !== null && content !== null && content.subarray(0, disk.length).equals(disk));

interface LoggedFile {
  first: LogEntry;
  /** What the file held, one after the other; the first is from before the command. */
  contents: (Buffer | null)[];
}

function loggedFiles(entries: LogEntry[]): [path: string, file: LoggedFile][] {
  const files = new Map<string, LoggedFile>();
  for (const entry of entries) {
    const file = files.get(entry.path) ?? { first: entry, contents: [] };
    file.contents.push(decode(entry.before), decode(entry.after));
    files.set(entry.path, file);
  }
  return [...files];
}

/**
 * The files that are as the command left them, and not as they were before. One that
 * is missing counts only when the lock has it: many states of the project do without it.
 */
function leftBehind(projectRoot: string, entries: LogEntry[]): string[] {
  const recorded = recordedPaths(projectRoot);
  return loggedFiles(entries)
    .filter(([path, { contents }]) => {
      if (isFolder(projectRoot, path)) return false;
      const disk = contentOnDisk(projectRoot, path);
      if (!disk && recorded && !recorded.has(path)) return false;
      return !isSame(disk, contents[0]!) && contents.some((content) => holds(disk, content));
    })
    .map(([path]) => path);
}

/** The files that the lock names, or null when it cannot tell. */
function recordedPaths(projectRoot: string): ReadonlySet<string> | null {
  try {
    const { files } = JSON.parse(readFileSync(join(projectRoot, STATE_FILES[1]!), "utf8")) as { files: object };
    return new Set(Object.keys(files));
  } catch {
    return null;
  }
}

const isAsBefore = (projectRoot: string, entries: LogEntry[]): boolean =>
  loggedFiles(entries).every(([path, { contents }]) =>
    !isFolder(projectRoot, path) && isSame(contentOnDisk(projectRoot, path), contents[0]!)
  );

const isFolder = (projectRoot: string, path: string): boolean =>
  statSync(join(projectRoot, path), { throwIfNoEntry: false })?.isDirectory() ?? false;

/** Gives every logged file its content of before. Returns the ones that the owner has changed since, which stay. */
function takeBack(projectRoot: string, entries: LogEntry[]): Set<string> {
  const changedSince = new Set<string>();
  // Backwards, so that a folder is empty when the file it was created for goes.
  for (const [path, { first, contents }] of loggedFiles(entries).reverse()) {
    const target = insideProject(projectRoot, path);
    const disk = contentOnDisk(projectRoot, path);
    const isOurs = contents.some((content) => holds(disk, content));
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
