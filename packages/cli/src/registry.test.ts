import { afterEach, describe, expect, it } from "vitest";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installAdvice, installPackage } from "./registry";

const created: string[] = [];
const path = process.env.PATH;
afterEach(() => {
  process.env.PATH = path;
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A machine with these commands and nothing else. Each writes down its arguments. */
function machine(commands: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), "podokit-registry-"));
  created.push(dir);
  const bin = join(dir, "bin");
  mkdirSync(bin);
  for (const [name, body] of Object.entries(commands)) {
    const file = join(bin, name);
    writeFileSync(file, `#!/bin/sh\nprintf '%s\\n' "${name} $*" >> "${dir}/calls"\n${body}\n`);
    chmodSync(file, 0o755);
  }
  process.env.PATH = bin;
  return dir;
}

const calls = (dir: string): string => (existsSync(join(dir, "calls")) ? readFileSync(join(dir, "calls"), "utf8") : "");

/** Puts a package into node_modules, as both installers do. */
const installs = (name: string, version: string): string =>
  `/bin/mkdir -p node_modules/${name}\nprintf '{"version":"${version}"}' > node_modules/${name}/package.json`;

describe("a package that an update fetches", () => {
  it("is installed by npm without its scripts", () => {
    const dir = machine({ npm: installs("@scope/a-module", "1.2.3-beta.1"), bun: "exit 1" });
    const { root, cleanup } = installPackage("@scope/a-module", "1.2.3-beta.1");
    expect(JSON.parse(readFileSync(join(root, "package.json"), "utf8"))).toMatchObject({
      devDependencies: { "@scope/a-module": "1.2.3-beta.1" },
    });
    cleanup();
    expect(existsSync(root)).toBe(false);
    expect(calls(dir)).toMatch(/^npm install --ignore-scripts [^\n]*\n$/);
  });

  it("is installed by Bun where there is no npm", () => {
    const dir = machine({ bun: installs("a-module", "1.2.3") });
    installPackage("a-module", "1.2.3").cleanup();
    expect(calls(dir)).toMatch(/^bun install --ignore-scripts [^\n]*\n$/);
  });

  it("says what is missing when neither is there, and not to check the registry", () => {
    machine({});
    let error: unknown;
    try {
      installPackage("a-module", "1.2.3");
    } catch (thrown) {
      error = thrown;
    }
    expect(String(error)).toContain("Cannot install a-module@1.2.3 from the npm registry: neither npm nor bun is installed here");
    expect(installAdvice(error)).toBe("Install npm or Bun");
  });

  it("gives the code of npm, and does not try Bun when the registry refused", () => {
    const dir = machine({ npm: "echo 'npm error code ETARGET' >&2; exit 1", bun: installs("a-module", "1.2.3") });
    expect(() => installPackage("a-module", "1.2.3")).toThrow(
      "Cannot install a-module@1.2.3 from the npm registry: npm error ETARGET",
    );
    expect(calls(dir)).not.toContain("bun");
  });

  it("is refused when another version arrives", () => {
    machine({ npm: installs("a-module", "1.2.4") });
    expect(() => installPackage("a-module", "1.2.3")).toThrow("the registry gave 1.2.4 instead");
  });
});
