// Keep this first: Better Auth checks the schema when ./auth/auth creates its
// instance, the migrations below are what make that schema match, and they may
// run longer than the auth pool's query timeout.
import "./auth/maintenance-command";
import "./database/check-sqlite-file";
import type { Database as SqliteDatabase } from "bun:sqlite";
import { getMigrations } from "better-auth/db/migration";
import type { Pool } from "pg";
import { auth } from "./auth/auth";
import { closeAuthDatabase, postgresPool, sqliteDatabase } from "./auth/db";
import {
  migrateLegacyAccountIssuers,
  migrateSqliteLegacyAccountIssuers,
  postgresAccountIssuerMigrationDatabase,
} from "./auth/account-issuer-migration";
import { validateEnv } from "./config/env.validation";
import { migrationFailureText } from "./database/database";
import { assertMigrationsLoaded, reportApplied } from "./database/migration-files";
import { type MigrationLock, withMigrationLock } from "./database/migration-lock";
import { inSqliteMigrationTransaction, runSqliteMigrations, whenSqliteIsFree } from "./database/sqlite-migrator";

async function migratePostgres(pool: Pool, lock: MigrationLock): Promise<void> {
  await migrateLegacyAccountIssuers(postgresAccountIssuerMigrationDatabase(pool));
  await lock.keep();
  await migrateAuthSchema();
  await lock.keep();
  const { appDataSource: dataSource, appMigrations } = await import("./database/data-source.js");
  await dataSource.initialize();
  try {
    assertMigrationsLoaded(dataSource.migrations, appMigrations);
    reportApplied((await dataSource.runMigrations()).map((migration) => migration.name));
  } finally {
    await dataSource.destroy();
  }
}

async function migrateSqlite(database: SqliteDatabase): Promise<void> {
  await whenSqliteIsFree(() => migrateSqliteLegacyAccountIssuers(database));
  // Better Auth queries through the same handle, so its steps are in the transaction.
  await inSqliteMigrationTransaction(database, migrateAuthSchema);
  reportApplied(await runSqliteMigrations(database));
}

async function migrateAuthSchema(): Promise<void> {
  const authMigrations = await getMigrations(auth.options);
  await authMigrations.runMigrations();
  const created = authMigrations.toBeCreated.map((change) => change.table);
  const extended = authMigrations.toBeAdded.map((change) => change.table);
  if (created.length > 0) process.stdout.write(`Created auth tables: ${created.join(", ")}\n`);
  if (extended.length > 0) process.stdout.write(`Added auth columns to: ${extended.join(", ")}\n`);
}

async function runMigrations(): Promise<void> {
  const pool = postgresPool;
  if (pool) await withMigrationLock(validateEnv(process.env), (lock) => migratePostgres(pool, lock));
  if (sqliteDatabase) await migrateSqlite(sqliteDatabase);
}

runMigrations()
  .catch((error: unknown) => {
    // A short reason and the code, never the error object.
    console.error(`Run database migrations failed: ${migrationFailureText(error)}`);
    process.exitCode = 1;
  })
  .finally(async (): Promise<void> => {
    await closeAuthDatabase();
  });
