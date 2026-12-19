import { SQL } from "bun";
import { Database } from "bun:sqlite";
import { afterEach, describe, expect, it } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { QueryFailedError } from "typeorm";
import { beginSqliteTransaction, isSqliteBusy, SqliteBusyError, waitingSqlite, whileSqliteBusy } from "./sqlite-wait";

const cleanups: Array<() => unknown> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

interface Connections {
  file: string;
  /** The connection under test. */
  sql: SQL;
  /** Another connection of this process, as an application opens for itself. It never waits for a lock. */
  other: Database;
  notes: () => string[];
}

async function connections(): Promise<Connections> {
  const root = mkdtempSync(join(tmpdir(), "sqlite-wait-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "app.sqlite");
  const other = new Database(file, { create: true, strict: true });
  cleanups.push(() => other.close());
  other.run("PRAGMA journal_mode = WAL");
  other.run("CREATE TABLE note (text TEXT NOT NULL)");
  const sql = waitingSqlite(new SQL(`sqlite://${file}`, { adapter: "sqlite" }));
  cleanups.push(() => sql.close());
  const notes = (): string[] =>
    other.query<{ text: string }, []>("SELECT text FROM note ORDER BY rowid").all().map((row) => row.text);
  return { file, sql, other, notes };
}

/** Keeps a transaction open on `connection` for `ms`, as one that awaits something does. */
async function hold(connection: Database, ms: number): Promise<void> {
  connection.run("BEGIN IMMEDIATE");
  connection.run("INSERT INTO note VALUES ('held')");
  await Bun.sleep(ms);
  connection.run("COMMIT");
}

function busy(): Error {
  return Object.assign(new Error("database is locked"), { code: "SQLITE_BUSY" });
}

describe("a statement on SQLite while another connection has a transaction open", () => {
  it("waits for the transaction and lets the server go on meanwhile", async () => {
    const { sql, other, notes } = await connections();
    let turns = 0;
    const timer = setInterval(() => { turns += 1; }, 5);
    cleanups.push(() => clearInterval(timer));
    const held = hold(other, 100);
    await sql`INSERT INTO note VALUES (${"written"})`;
    expect(turns).toBeGreaterThan(3);
    await held;
    expect(notes()).toEqual(["held", "written"]);
  });

  it("stores each of many waiting writes once", async () => {
    const { sql, other, notes } = await connections();
    const held = hold(other, 50);
    await Promise.all(Array.from({ length: 200 }, (_, index) => sql`INSERT INTO note VALUES (${`n${index}`})`));
    await held;
    expect(new Set(notes()).size).toBe(201);
    expect(notes()).toHaveLength(201);
  });

  it("reads without waiting", async () => {
    const { sql, other } = await connections();
    const held = hold(other, 100);
    let ended = false;
    void held.then(() => { ended = true; });
    expect([...await sql`SELECT count(*) AS n FROM note`.values()]).toEqual([[0]]);
    expect(ended).toBe(false);
    await held;
  });

  it("repeats a query with its fragments, its lists, and the form it was asked for", async () => {
    const { sql, other } = await connections();
    other.run("INSERT INTO note VALUES ('a'), ('b'), ('c')");
    const during = async (run: () => Promise<Iterable<unknown>>): Promise<unknown[]> => {
      const held = hold(other, 30);
      const rows = await run();
      await held;
      return [...rows];
    };
    const named = sql`WHERE text IN ${sql(["a", "b"])}`;
    const rows = await during(() => sql`UPDATE note SET text = text || ${"!"} ${named} RETURNING text`.values());
    expect(rows).toEqual([["a!"], ["b!"]]);
    expect(await during(() => sql.unsafe("DELETE FROM note WHERE text = ? RETURNING text", ["c"])))
      .toEqual([{ text: "c" }]);
    let finished = false;
    await during(() => sql`INSERT INTO note ${sql([{ text: "d" }])}`.execute().finally(() => { finished = true; }));
    expect(finished).toBe(true);
    expect([...await sql`SELECT text FROM note WHERE text <> 'held' ORDER BY text`.values()])
      .toEqual([["a!"], ["b!"], ["d"]]);
  });

  it("passes an error that is not about a lock on at once", async () => {
    const { sql } = await connections();
    let runs = 0;
    await expect(whileSqliteBusy(() => { runs += 1; throw new Error("no such table"); })).rejects.toThrow("no such table");
    expect(runs).toBe(1);
    const message = await sql`INSERT INTO missing VALUES (1)`.catch((error: Error) => error.message);
    expect(message).toContain("no such table: missing");
  });

  it("does not repeat a text with several statements, whose first may be stored already", async () => {
    const { sql, other, notes } = await connections();
    const twice = "INSERT INTO note VALUES ('one'); INSERT INTO note VALUES ('two')";
    const held = hold(other, 50);
    const error: unknown = await sql.unsafe(twice).then(() => undefined, (reason: unknown) => reason);
    expect(isSqliteBusy(error)).toBe(true);
    await held;
    await sql.unsafe(twice);
    expect(notes()).toEqual(["held", "one", "two"]);
  });
});

describe("the limit of a wait for SQLite", () => {
  it("refuses a write that waits for the transaction it was awaited in, and says what to do", async () => {
    const { file, other, notes } = await connections();
    const plain = new SQL(`sqlite://${file}`, { adapter: "sqlite" });
    cleanups.push(() => plain.close());
    other.run("BEGIN IMMEDIATE");
    other.run("INSERT INTO note VALUES ('outer')");
    const error: unknown = await whileSqliteBusy(() => plain`INSERT INTO note VALUES ('inner')`, 60)
      .then(() => undefined, (reason: unknown) => reason);
    other.run("COMMIT");
    expect(error).toBeInstanceOf(SqliteBusyError);
    expect(error).toMatchObject({ code: "SQLITE_BUSY", cause: { code: "SQLITE_BUSY" } });
    expect((error as Error).message).toContain("make it after the transaction has ended");
    expect(notes()).toEqual(["outer"]);
  });

  it("is not started again by a wait around a wait", async () => {
    let runs = 0;
    const inner = (): Promise<never> => whileSqliteBusy(() => { runs += 1; throw busy(); }, 0);
    await expect(whileSqliteBusy(inner, 1_000)).rejects.toBeInstanceOf(SqliteBusyError);
    expect(runs).toBe(1);
  });

  it("recognizes a lock by the error's code, also inside TypeORM's error", () => {
    expect(isSqliteBusy(busy())).toBe(true);
    expect(isSqliteBusy(Object.assign(new Error("x"), { code: "SQLITE_BUSY_SNAPSHOT" }))).toBe(true);
    expect(isSqliteBusy(new QueryFailedError("INSERT", [], busy()))).toBe(true);
    expect(isSqliteBusy({ driverError: busy() })).toBe(true);
    expect(isSqliteBusy(Object.assign(new Error("x"), { code: "SQLITE_CONSTRAINT" }))).toBe(false);
    expect(isSqliteBusy(undefined)).toBe(false);
  });
});

describe("a transaction on SQLite beside other connections", () => {
  it("waits for its turn and runs its callback once", async () => {
    const { sql, other, notes } = await connections();
    const held = hold(other, 50);
    let runs = 0;
    const result = await sql.begin(async (tx) => {
      runs += 1;
      await tx`INSERT INTO note VALUES ('inside')`;
      return "done";
    });
    await held;
    expect([result, runs, notes()]).toEqual(["done", 1, ["held", "inside"]]);
  });

  it("is not refused at its first write by what was stored since it began", async () => {
    const { sql, other, notes } = await connections();
    await sql.begin(async (tx) => {
      await tx`SELECT count(*) FROM note`;
      // The transaction holds the write lock already, so this one waits for it.
      void whileSqliteBusy(() => other.run("INSERT INTO note VALUES ('beside')"));
      await Bun.sleep(5);
      await tx`INSERT INTO note VALUES ('inside')`;
    });
    await Bun.sleep(30);
    expect(notes()).toEqual(["inside", "beside"]);
  });

  it("never runs its callback again, also when the callback fails because of a lock", async () => {
    const { sql, notes } = await connections();
    let runs = 0;
    const error: unknown = await sql.begin(async (tx) => {
      runs += 1;
      await tx`INSERT INTO note VALUES ('rolled back')`;
      throw busy();
    }).then(() => undefined, (reason: unknown) => reason);
    expect([isSqliteBusy(error), error instanceof SqliteBusyError, runs, notes()]).toEqual([true, false, 1, []]);
  });

  it("leaves the write lock alone when the caller asks for a deferred one", async () => {
    const { sql, other, notes } = await connections();
    const count = await sql.begin("deferred", async (tx) => {
      other.run("INSERT INTO note VALUES ('beside')");
      return (await tx`SELECT count(*) AS n FROM note`.values())[0]?.[0] as number;
    });
    expect([count, notes()]).toEqual([1, ["beside"]]);
  });

  it("lets waiting writes go first when one transaction follows another without a pause", async () => {
    const { sql, other, notes } = await connections();
    const transactions = 20;
    const loop = (async () => {
      for (let index = 0; index < transactions; index += 1) {
        await beginSqliteTransaction(() => void other.run("BEGIN IMMEDIATE"));
        other.run("INSERT INTO note VALUES ('loop')");
        await Bun.sleep(5);
        other.run("COMMIT");
      }
    })();
    await Bun.sleep(1);
    await Promise.all([
      sql`INSERT INTO note VALUES ('statement')`,
      sql.begin(async (tx) => { await tx`INSERT INTO note VALUES ('transaction')`; }),
    ]);
    const before = notes().filter((text) => text === "loop").length;
    await loop;
    expect(before).toBeLessThan(transactions / 2);
    expect(notes()).toHaveLength(transactions + 2);
  });
});
