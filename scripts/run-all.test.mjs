import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./run-all.mjs", import.meta.url));

function runIn(scripts, args) {
  const directory = mkdtempSync(join(tmpdir(), "podokit-run-all-"));
  try {
    writeFileSync(join(directory, "package.json"), JSON.stringify({ name: "run-all-fixture", private: true, scripts }));
    const { status, stdout, stderr } = spawnSync(process.execPath, [script, ...args], { cwd: directory, encoding: "utf8" });
    return { status, output: stdout + stderr };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test("runs every script after a failure and fails", () => {
  const { status, output } = runIn({ first: "exit 3", second: "echo second-ran" }, ["first", "second"]);
  assert.match(output, /^second-ran$/m);
  assert.match(output, /^failed: npm run first$/m);
  assert.doesNotMatch(output, /failed: npm run second/);
  assert.equal(status, 1);
});

test("passes when every script passed, and fails when the last one failed", () => {
  assert.equal(runIn({ first: "exit 0", second: "exit 0" }, ["first", "second"]).status, 0);
  assert.equal(runIn({ first: "exit 0", second: "exit 1" }, ["first", "second"]).status, 1);
  assert.equal(runIn({}, []).status, 1);
});

test("npm test runs the script tests and every workspace suite through it", () => {
  const { scripts } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.equal(scripts.test, 'node scripts/run-all.mjs test:scripts "test --workspaces --if-present"');
});
