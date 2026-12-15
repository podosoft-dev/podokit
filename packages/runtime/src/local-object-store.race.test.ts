import { mkdtemp, readdir, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalObjectStore } from "./index";

const race = vi.hoisted(() => ({
  /** Runs right before the store creates a directory, after it saw none there. */
  beforeMkdir: undefined as ((path: string) => Promise<void>) | undefined,
}));

vi.mock("node:fs/promises", async (importOriginal) => {
  const original = await importOriginal<typeof import("node:fs/promises")>();
  return {
    ...original,
    mkdir: async (...args: Parameters<typeof original.mkdir>): Promise<string | undefined> => {
      await race.beforeMkdir?.(String(args[0]));
      return original.mkdir(...args);
    },
  };
});

describe("LocalObjectStore parent created by someone else first", () => {
  let root: string;
  let outside: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "podokit-race-root-"));
    outside = await mkdtemp(join(tmpdir(), "podokit-race-outside-"));
  });

  afterEach(async () => {
    race.beforeMkdir = undefined;
    await rm(root, { recursive: true, force: true });
    await rm(outside, { recursive: true, force: true });
  });

  function createFirst(segment: string, create: (path: string) => Promise<void>): void {
    race.beforeMkdir = async (path): Promise<void> => {
      if (!path.endsWith(segment)) return;
      race.beforeMkdir = undefined;
      await create(path);
    };
  }

  it("refuses a symbolic link and writes nothing through it", async () => {
    const store = new LocalObjectStore({ rootDirectory: root });
    createFirst("folder", (path) => symlink(outside, path, "dir"));
    await expect(store.put("folder/file.txt", "no")).rejects.toThrow("symbolic link");
    expect(race.beforeMkdir).toBeUndefined();
    expect(await readdir(outside)).toEqual([]);
  });

  it("refuses a file", async () => {
    const store = new LocalObjectStore({ rootDirectory: root });
    createFirst("folder", (path) => writeFile(path, "a file"));
    await expect(store.put("folder/file.txt", "no")).rejects.toMatchObject({ code: "ENOTDIR" });
    expect(race.beforeMkdir).toBeUndefined();
  });
});
