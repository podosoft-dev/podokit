// Runs npm scripts one after the other, all of them, and fails if any failed:
//   node scripts/run-all.mjs <script> "<script> <npm options>"
// `a && b` stops at the first failure, and one failing script test hid every workspace suite.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export function runAll(scripts, run) {
  return scripts.filter((script) => run(script.split(" ")) !== 0);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const scripts = process.argv.slice(2);
  const failed = runAll(scripts, (args) => spawnSync("npm", ["run", ...args], { stdio: "inherit" }).status);
  if (scripts.length === 0) console.error("run-all: name at least one npm script");
  for (const script of failed) console.error(`failed: npm run ${script}`);
  process.exitCode = failed.length > 0 || scripts.length === 0 ? 1 : 0;
}
