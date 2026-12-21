// The test of the TypeORM sample in docs/providers.md. scripts/typeorm-sample.mjs
// copies both into apps/api/src of a generated app, where this runs.
import { SQL } from "bun";
import { Database, type SQLQueryBindings } from "bun:sqlite";
import { afterEach, describe, expect, it, spyOn } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { EntitySchema, type DataSource, type Repository } from "typeorm";
import { BetterSqlite3QueryRunner } from "typeorm/driver/better-sqlite3/BetterSqlite3QueryRunner.js";
import { waitingSqlite } from "./database/sqlite-wait";
import { sqliteDataSource } from "./typeorm-sample";

/** The part of better-sqlite3 that TypeORM uses, over `bun:sqlite`. */
class BunSqlite {
  private readonly database: Database;

  constructor(file: string, options: { timeout?: number }) {
    this.database = new Database(file, { create: true, strict: true });
    if (options.timeout !== undefined) this.pragma(`busy_timeout = ${options.timeout}`);
  }

  prepare(text: string): unknown {
    const statement = this.database.prepare<unknown, SQLQueryBindings[]>(text);
    return {
      reader: statement.columnNames.length > 0,
      all: (...values: SQLQueryBindings[]) => statement.all(...values),
      run: (...values: SQLQueryBindings[]) => statement.run(...values),
    };
  }

  pragma(text: string): unknown {
    return this.database.query(`PRAGMA ${text}`).all();
  }

  close(): void {
    this.database.close();
  }
}

interface Note { text: string }
const NoteEntity = new EntitySchema<Note>({ name: "note", columns: { text: { type: "text", primary: true } } });

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

interface Connections {
  /** As `database.sql`. */
  sql: SQL;
  source: DataSource;
  notes: Repository<Note>;
  stored: () => Promise<string[]>;
}

async function connections(): Promise<Connections> {
  const root = mkdtempSync(join(tmpdir(), "typeorm-sample-"));
  cleanups.push(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "app.sqlite");
  const open = (): SQL => new SQL(`sqlite://${file}`, { adapter: "sqlite" });
  const sql = waitingSqlite(open(), open);
  cleanups.push(() => sql.close());
  await sql`PRAGMA journal_mode = WAL`;
  const source = sqliteDataSource({
    type: "better-sqlite3", database: file, driver: BunSqlite, entities: [NoteEntity], synchronize: true,
  });
  await source.initialize();
  cleanups.push(() => source.destroy());
  const notes = source.getRepository(NoteEntity);
  return { sql, source, notes, stored: async () => (await notes.find()).map(({ text }) => text).sort() };
}

const ROLLBACK = new Error("rolled back");
const rolledBack = (error: unknown): void => expect(error).toBe(ROLLBACK);

describe("the TypeORM sample of the SQLite guide", () => {
  it("opens the connection without a busy timeout", async () => {
    const { source } = await connections();
    expect(await source.query<unknown>("PRAGMA busy_timeout")).toEqual([{ timeout: 0 }]);
  });

  it("stores what it writes during a transaction of database.sql, while the thread runs", async () => {
    const { sql, source, notes, stored } = await connections();
    let turns = 0;
    const ticks = setInterval(() => { turns += 1; }, 5);
    cleanups.push(() => clearInterval(ticks));
    const settings = sql.begin(async (tx) => {
      await tx`INSERT INTO note VALUES ('settings')`;
      await Bun.sleep(200);
    });
    await Bun.sleep(20);
    await Promise.all([
      notes.insert({ text: "insert" }),
      notes.save({ text: "save" }),
      source.transaction((manager) => manager.insert(NoteEntity, { text: "transaction" })),
    ]);
    await settings;
    expect(await stored()).toEqual(["insert", "save", "settings", "transaction"]);
    expect(turns).toBeGreaterThan(10);
  });

  it("keeps the statements of other requests out of an open transaction", async () => {
    const { source, notes, stored } = await connections();
    const transaction = source.transaction(async (manager) => {
      await manager.insert(NoteEntity, { text: "inside" });
      await Bun.sleep(50);
      throw ROLLBACK;
    }).catch(rolledBack);
    await Bun.sleep(10);
    await Promise.all([
      notes.insert({ text: "another request" }),
      source.transaction((manager) => manager.insert(NoteEntity, { text: "another transaction" })),
    ]);
    await transaction;
    expect(await stored()).toEqual(["another request", "another transaction"]);
  });

  it("keeps statements apart that start in the same moment as a transaction", async () => {
    const { source, notes, stored } = await connections();
    const open = (): Promise<unknown> => source.transaction(async (manager) => {
      await manager.insert(NoteEntity, { text: "inside" });
      throw ROLLBACK;
    }).catch(rolledBack);
    const names = Array.from({ length: 10 }, (_, index) => `note ${index}`);
    await Promise.all(names.flatMap((text) => [open(), notes.insert({ text }), open()]));
    expect(await stored()).toEqual(names);
  });

  it("begins a transaction after a statement that has started", async () => {
    const { source, notes, stored } = await connections();
    const runner = BetterSqlite3QueryRunner.prototype as unknown as { getStmt: (text: string) => Promise<unknown> };
    const prepare = runner.getStmt;
    const slow = spyOn(runner, "getStmt").mockImplementation(async function (this: unknown, text: string) {
      if (text.includes("INSERT")) await Bun.sleep(30);
      return prepare.call(this as typeof runner, text);
    });
    cleanups.push(() => slow.mockRestore());
    const insert = notes.insert({ text: "started" });
    await Bun.sleep(10);
    await source.transaction(async () => {
      await Bun.sleep(60);
      throw ROLLBACK;
    }).catch(rolledBack);
    await insert;
    expect(await stored()).toEqual(["started"]);
  });

  it("leaves the connection free after SQLite ended a transaction by itself", async () => {
    const { source, notes, stored } = await connections();
    await notes.insert({ text: "taken" });
    const refused = source.transaction((manager) => manager.query("INSERT OR ROLLBACK INTO note VALUES ('taken')"));
    expect(await refused.then(() => "stored", (error: Error) => error.message)).toContain("UNIQUE constraint failed");
    await notes.insert({ text: "later" });
    expect(await stored()).toEqual(["later", "taken"]);
  });

  it("takes back a savepoint alone, and leaves the connection free after a failed COMMIT", async () => {
    const { source, notes, stored } = await connections();
    await source.transaction(async (manager) => {
      await manager.insert(NoteEntity, { text: "outer" });
      await manager.transaction(async (inner) => {
        await inner.insert(NoteEntity, { text: "inner" });
        throw ROLLBACK;
      }).catch(rolledBack);
    });
    // A constraint that SQLite checks at the COMMIT.
    await source.query("CREATE TABLE child (note TEXT REFERENCES note (text) DEFERRABLE INITIALLY DEFERRED)");
    const refused = source.transaction((manager) => manager.query("INSERT INTO child VALUES ('missing')"));
    expect(await refused.then(() => "stored", (error: Error) => error.message)).toContain("FOREIGN KEY constraint failed");
    await notes.insert({ text: "later" });
    expect(await stored()).toEqual(["later", "outer"]);
  });
});
