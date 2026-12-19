import type { SQL } from "bun";

// SQLite lets one connection write at a time. A write that meets another
// connection's open transaction gets SQLITE_BUSY, and `PRAGMA busy_timeout`
// waits for the lock by sleeping on the thread. The connections of this process
// share that one thread, so the transaction being waited for cannot end in the
// meantime: the server stands still until the timeout and the write is refused
// all the same. The functions here wait on a timer instead and try again, so
// every connection of the server keeps its busy timeout at 0.
//
// `Database` already waits this way. A connection that an application opens
// itself, such as TypeORM's, calls `beginSqliteTransaction` for BEGIN IMMEDIATE
// and `whileSqliteBusy` for a statement outside a transaction.

/** How long a write waits for SQLite's write lock before it is refused. */
export const SQLITE_BUSY_LIMIT_MS = 5_000;

const RETRY_DELAYS_MS = [1, 2, 5, 10];
// An attempt costs up to 13 microseconds, so this bounds what any number of
// waiting writes takes of the thread to about an eighth.
const RETRY_DELAY_PER_WAITER_MS = 0.1;

/**
 * A write that SQLite still refused after the limit. The usual cause is a write
 * that waits for itself: code inside an open transaction awaits a write on
 * another connection, such as `jobs.enqueue()` inside a TypeORM transaction. The
 * write cannot start before the transaction ends, and the transaction does not
 * end before the write. Make that write after the transaction has ended, or
 * through the transaction itself.
 */
export class SqliteBusyError extends Error {
  readonly code = "SQLITE_BUSY";

  constructor(limitMs: number, cause: unknown) {
    super(
      `SQLite was still locked by another transaction after ${limitMs} ms. ` +
        "A write awaited inside that transaction waits for itself: make it after the transaction has ended",
      { cause },
    );
    this.name = "SqliteBusyError";
  }
}

/** Whether SQLite refused a statement because of a lock, also when TypeORM wraps the error. */
export function isSqliteBusy(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const { code, driverError } = error as { code?: unknown; driverError?: unknown };
  if (typeof code === "string") return code.startsWith("SQLITE_BUSY");
  return driverError !== undefined && isSqliteBusy(driverError);
}

// The writes sleeping until their next attempt, the longest asleep first. Nothing
// is held here: it only says whom to wake.
const sleeping = new Set<() => void>();

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const wake = (): void => {
      clearTimeout(timer);
      sleeping.delete(wake);
      resolve();
    };
    const timer = setTimeout(wake, ms);
    sleeping.add(wake);
  });
}

function retryDelay(attempts: number): number {
  const delay = RETRY_DELAYS_MS[Math.min(attempts, RETRY_DELAYS_MS.length) - 1] ?? 0;
  return Math.max(delay, sleeping.size * RETRY_DELAY_PER_WAITER_MS);
}

/**
 * Runs `attempt` again while SQLite refuses it because of a lock, for up to
 * `limitMs`, without blocking the thread. Rejects with `SqliteBusyError` after that.
 *
 * `attempt` must be one statement outside a transaction: a refused one stored
 * nothing, so it may run again. Never pass a whole transaction, whose earlier
 * steps would run twice; pass its BEGIN to `beginSqliteTransaction`.
 */
export async function whileSqliteBusy<T>(
  attempt: () => T | Promise<T>,
  limitMs: number = SQLITE_BUSY_LIMIT_MS,
): Promise<T> {
  const started = performance.now();
  for (let attempts = 1; ; attempts += 1) {
    try {
      return await attempt();
    } catch (error) {
      if (error instanceof SqliteBusyError || !isSqliteBusy(error)) throw error;
      const left = limitMs - (performance.now() - started);
      if (left <= 0) throw new SqliteBusyError(limitMs, error);
      await sleep(Math.min(left, retryDelay(attempts)));
    }
  }
}

let turn: Promise<void> | undefined;

/** Wakes every sleeping write and resolves once each has had its attempt. */
function letOthersWrite(): Promise<void> {
  turn ??= new Promise((resolve) => {
    setImmediate(() => {
      turn = undefined;
      resolve();
    });
    for (const wake of [...sleeping]) wake();
  });
  return turn;
}

/**
 * Runs `begin`, which must execute BEGIN IMMEDIATE, again while SQLite refuses it
 * because of a lock. IMMEDIATE takes the write lock at once, so no later statement
 * of the transaction is refused. A plain BEGIN takes it at the first write, which
 * then fails with SQLITE_BUSY_SNAPSHOT when something else was stored since the
 * transaction first read, and only the whole transaction could be repeated.
 *
 * A transaction that begins right after another leaves no turn of the event loop
 * in which a timer could fire, so a loop of them would keep every waiting write
 * out. The waiting writes therefore go first.
 */
export async function beginSqliteTransaction<T>(
  begin: () => T | Promise<T>,
  limitMs: number = SQLITE_BUSY_LIMIT_MS,
): Promise<T> {
  if (sleeping.size > 0) await letOthersWrite();
  return whileSqliteBusy(begin, limitMs);
}

// Set on a query before it runs, and again on the one that repeats it.
const QUERY_MODES = ["raw", "simple", "values"] as const;

/** Whether `text` may hold more than one statement; a `;` inside a string or a trigger counts too. */
function severalStatements(text: string): boolean {
  return /;\s*\S/.test(text);
}

/**
 * The query `build` makes, run again while SQLite refuses it. Bun builds a query
 * without running it, and the same object can be nested in another query as a
 * fragment, so this changes only the members that run it.
 */
function waitingQuery(build: () => unknown): unknown {
  const query = build();
  // `sql(values)` makes an insert or list helper, not a query.
  if (!(query instanceof Promise)) return query;
  const modes = new Set<(typeof QUERY_MODES)[number]>();
  const members = query as Promise<unknown> & Record<(typeof QUERY_MODES)[number], () => unknown>;
  const runFirst = members.then;
  let first = true;
  let result: Promise<unknown> | undefined;
  const run = (): Promise<unknown> => {
    result ??= whileSqliteBusy(() => {
      if (first) {
        first = false;
        return new Promise((resolve, reject) => void runFirst.call(query, resolve, reject));
      }
      const again = build() as typeof members;
      for (const mode of modes) again[mode]();
      return again;
    });
    return result;
  };
  const define = (name: string, value: unknown): void => {
    Object.defineProperty(query, name, { configurable: true, writable: true, value });
  };
  for (const mode of QUERY_MODES) {
    const set = members[mode];
    define(mode, () => {
      modes.add(mode);
      set.call(query);
      return query;
    });
  }
  const start = (): unknown => {
    void run();
    return query;
  };
  define("execute", start);
  define("run", start);
  define("then", (...handlers: Parameters<Promise<unknown>["then"]>) => run().then(...handlers));
  define("catch", (...handlers: Parameters<Promise<unknown>["catch"]>) => run().catch(...handlers));
  define("finally", (...handlers: Parameters<Promise<unknown>["finally"]>) => run().finally(...handlers));
  return query;
}

type TransactionCallback = (tx: SQL) => unknown;

/** Begins a transaction on `sql` and resolves once BEGIN went through, with what the transaction then comes to. */
function beginOn(sql: SQL, mode: string, callback: TransactionCallback): Promise<{ done: Promise<unknown> }> {
  return new Promise((resolve, reject) => {
    const done: Promise<unknown> = sql.begin(mode, (tx) => {
      resolve({ done });
      return callback(tx) as Promise<unknown>;
    });
    // Only a refused BEGIN is still unanswered here; a later failure belongs to `done`.
    done.catch(reject);
  });
}

/**
 * Stands in for a Bun `SQL` on SQLite and passes every call through. A statement
 * refused because of a lock waits and runs again, and `sql.begin` takes the write
 * lock at its start, so nothing inside it is refused and its callback runs once.
 * A transaction that only reads can leave the lock alone: `sql.begin("deferred", …)`.
 *
 * A text with several statements, and a file, run once as they are: when a later
 * statement is refused, the earlier ones are already stored.
 */
export function waitingSqlite(sql: SQL): SQL {
  const begin = async (...args: [TransactionCallback] | [string, TransactionCallback]): Promise<unknown> => {
    const [mode, callback] = args.length === 1 ? ["immediate", args[0]] as const : args;
    const { done } = await beginSqliteTransaction(() => beginOn(sql, mode, callback));
    return done;
  };
  const query = (text: string, build: () => unknown): unknown =>
    severalStatements(text) ? build() : waitingQuery(build);
  return new Proxy(sql, {
    apply: (target, _thisArg, args: unknown[]) => {
      const [strings] = args;
      const text = Array.isArray(strings) && "raw" in strings ? strings.join("?") : "";
      return query(text, () => Reflect.apply(target, undefined, args));
    },
    get: (target, key) => {
      if (key === "begin" || key === "transaction") return begin;
      const value: unknown = Reflect.get(target, key);
      if (typeof value !== "function") return value;
      const call = (...args: unknown[]): unknown => Reflect.apply(value, target, args);
      return key === "unsafe" ? (...args: unknown[]) => query(String(args[0]), () => call(...args)) : call;
    },
  });
}
