// Puts the TypeORM sample of docs/providers.md into a generated app, next to its
// test, so that the app's own lint and tests check it:
//
//   node scripts/typeorm-sample.mjs <app dir>
import { copyFileSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const [app] = process.argv.slice(2);
if (!app) {
  console.error("Usage: node scripts/typeorm-sample.mjs <app dir>");
  process.exit(1);
}

const guide = readFileSync(join(root, "docs/providers.md"), "utf8");
const [, sample] = /#### A SQLite connection of your own\n[\s\S]*?\n```ts\n([\s\S]*?)\n```\n/.exec(guide) ?? [];
if (!sample?.includes("export function sqliteDataSource")) {
  console.error("docs/providers.md has no TypeORM sample under \"A SQLite connection of your own\".");
  process.exit(1);
}
const src = join(app, "apps/api/src");
writeFileSync(join(src, "typeorm-sample.ts"), `${sample}\n`);
copyFileSync(join(root, "scripts/typeorm-sample.spec.ts"), join(src, "typeorm-sample.spec.ts"));
