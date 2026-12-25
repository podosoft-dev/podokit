// The runner a generated app's `lint` scripts use to pick Node.js or Bun. It
// needs Bun, so it is skipped where only Node.js is installed; CI runs it in the
// job that sets up Bun.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const runner = fileURLToPath(new URL("../templates/fullstack/scripts/type-check.mjs", import.meta.url));
const bun = spawnSync("bun", ["-p", "process.execPath"], { encoding: "utf8" }).stdout?.trim();
const options = { skip: !bun || process.platform === "win32" ? "needs Bun on a POSIX system" : false };

function executable(path, content) {
  writeFileSync(path, content);
  chmodSync(path, 0o755);
}

// An app with one local "checker" and a PATH that holds only Bun and, when
// `node` is given, a stand-in with that content.
function fixture(t, node) {
  const dir = mkdtempSync(join(tmpdir(), "podokit-type-check-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, "path");
  mkdirSync(path);
  mkdirSync(join(dir, "node_modules", ".bin"), { recursive: true });
  symlinkSync(bun, join(path, "bun"));
  if (node !== undefined) executable(join(path, "node"), node);
  executable(
    join(dir, "node_modules", ".bin", "checker"),
    `#!/usr/bin/env node
const [action, ...rest] = process.argv.slice(2);
console.log("checker " + action + " " + rest.join("|"));
if (action === "die") process.kill(process.pid, "SIGKILL");
else if (action === "wait") setTimeout(() => process.exit(0), 8000);
else process.exit(Number(action));
`,
  );
  return { dir, env: { PATH: path, HOME: dir } };
}

// Reports its version to `-p`; asked to run a file, says so and runs it with Bun.
const fakeNode = (version) => `#!/bin/sh
if [ "$1" = "-p" ]; then echo "${version}"; exit 0; fi
echo "ran on node"
exec "${bun}" "$@"
`;

function run({ dir, env }, args) {
  return spawnSync(bun, [runner, "checker", ...args], { cwd: dir, env, encoding: "utf8", timeout: 30_000 });
}

const cases = [
  { name: "no node", node: undefined, onNode: false },
  { name: "Node 10", node: fakeNode("10.24.1"), onNode: false, warns: "10.24.1" },
  { name: "a release just below the minimum", node: fakeNode("22.16.9"), onNode: false, warns: "22.16.9" },
  { name: "the minimum", node: fakeNode("22.17.0"), onNode: true },
  { name: "a later major", node: fakeNode("24.0.0"), onNode: true },
  { name: "a node that fails", node: "#!/bin/sh\nexit 9\n", onNode: false },
  { name: "a node that prints no version", node: "#!/bin/sh\necho hello\n", onNode: false },
  { name: "a node that cannot execute", node: "not a program\n", onNode: false },
];

for (const { name, node, onNode, warns } of cases) {
  test(`type-check runner with ${name}`, options, (t) => {
    const app = fixture(t, node);
    for (const code of [0, 1, 2]) {
      const result = run(app, [String(code), "--flag", "two words"]);
      assert.equal(result.status, code, result.stderr);
      assert.match(result.stdout, new RegExp(`checker ${code} --flag\\|two words`));
      assert.equal(result.stdout.includes("ran on node"), onNode, result.stdout);
      assert.equal(
        result.stderr,
        warns ? `Node.js ${warns} is older than 22.17: running checker on Bun.\n` : "",
      );
    }
  });
}

test("type-check runner inside `bun run` without node", options, (t) => {
  const app = fixture(t, undefined);
  writeFileSync(join(app.dir, "package.json"), JSON.stringify({ scripts: { lint: `bun ${runner} checker 2` } }));
  const result = spawnSync(bun, ["run", "lint"], { cwd: app.dir, env: app.env, encoding: "utf8" });
  assert.equal(result.status, 2, result.stderr);
  assert.doesNotMatch(result.stderr, /is older than/);
});

for (const [name, node] of [["Bun", undefined], ["Node.js", fakeNode("22.17.0")]]) {
  test(`type-check runner fails when the checker on ${name} is killed`, options, (t) => {
    const result = run(fixture(t, node), ["die"]);
    assert.ok(result.signal !== null || result.status !== 0, `status ${result.status}`);
  });

  test(`type-check runner passes SIGTERM to the checker on ${name}`, options, async (t) => {
    const { dir, env } = fixture(t, node);
    const child = spawn(bun, [runner, "checker", "wait"], { cwd: dir, env });
    const ended = new Promise((resolve) => child.on("close", (code, signal) => resolve({ code, signal })));
    await new Promise((resolve) => child.stdout.on("data", (data) => String(data).includes("checker wait") && resolve()));
    const sent = Date.now();
    child.kill("SIGTERM");
    // `close` waits for the pipes, so the checker itself has to be gone too.
    const { code, signal } = await ended;
    assert.ok(signal !== null || code !== 0, `status ${code}`);
    assert.ok(Date.now() - sent < 4000, "the checker kept running");
  });
}
