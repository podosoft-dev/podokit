// Imported first by the API and by commands whose imports open the database, so
// that accounts left in a former file stop them with one line, not a stack trace.
import { validateEnv } from "../config/env.validation";
import { databaseUrl } from "./database";
import { FormerSqliteFileError } from "./sqlite-file";

try {
  databaseUrl(validateEnv(process.env));
} catch (error) {
  // Any other error comes up again where the database is opened.
  if (error instanceof FormerSqliteFileError) {
    process.stderr.write(`${error.message}\n`);
    process.exit(1);
  }
}
