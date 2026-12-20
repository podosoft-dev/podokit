import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { isExactVersion } from "./versions";

/**
 * Published packages of earlier versions, for what `podo update` compares with.
 * Every call to a package manager that installs something goes through here.
 */

/** A package installed into a temporary directory. */
export interface InstalledPackage {
  /** A directory whose node_modules has the package. */
  root: string;
  cleanup(): void;
}

/** Why a package cannot be had, with what the user can do about it. */
export class PackageUnavailableError extends Error {
  constructor(message: string, readonly advice = "Check npm registry access") {
    super(message);
    this.name = "PackageUnavailableError";
  }
}

/** What to do about a failed installation, as the start of a sentence. */
export function installAdvice(error: unknown): string {
  return error instanceof PackageUnavailableError ? error.advice : "Check npm registry access";
}

const PACKAGE_NAME = /^(?:@[a-z0-9~][a-z0-9._~-]*\/)?[a-z0-9~][a-z0-9._~-]*$/;

/** Accepts only a name and a version that the registry resolves to one release. */
function assertRelease(name: string, version: string): void {
  // Both come from the project's manifest.
  if (name.length > 214 || name === "node_modules" || !PACKAGE_NAME.test(name)) {
    throw new PackageUnavailableError(`"${name}" is not a valid npm package name`, "Correct .podokit/manifest.json");
  }
  if (!isExactVersion(version)) {
    throw new PackageUnavailableError(`"${version}" is not an exact version`, "Correct .podokit/manifest.json");
  }
}

interface Installer {
  name: string;
  command: string;
  args: string[];
}

/** npm first, because it reads every registry setting; Bun where there is no npm. */
function installers(): Installer[] {
  return [
    {
      name: "npm",
      command: "npm",
      args: ["install", "--ignore-scripts", "--no-audit", "--no-fund", "--package-lock=false"],
    },
    {
      name: "Bun",
      // The running Bun need not be on the PATH.
      command: process.versions.bun ? process.execPath : "bun",
      args: ["install", "--ignore-scripts", "--no-save"],
    },
  ];
}

/** Install one release of a package, without running its scripts. */
export function installPackage(name: string, version: string): InstalledPackage {
  const root = mkdtempSync(join(tmpdir(), "podokit-package-"));
  const cleanup = (): void => rmSync(root, { recursive: true, force: true });
  try {
    assertRelease(name, version);
    writeFileSync(
      join(root, "package.json"),
      `${JSON.stringify({ name: "podokit-package", private: true, devDependencies: { [name]: version } }, null, 2)}\n`,
    );
    install(root);
    const installed = join(root, "node_modules", ...name.split("/"), "package.json");
    const actual = existsSync(installed)
      ? (JSON.parse(readFileSync(installed, "utf8")) as { version?: string }).version
      : undefined;
    if (actual !== version) {
      throw new PackageUnavailableError(`the registry gave ${actual ?? "nothing"} instead`);
    }
    return { root, cleanup };
  } catch (error) {
    cleanup();
    throw new PackageUnavailableError(
      `Cannot install ${name}@${version} from the npm registry: ${(error as Error).message}`,
      installAdvice(error),
    );
  }
}

function install(root: string): void {
  for (const { name, command, args } of installers()) {
    try {
      execFileSync(command, args, { cwd: root, stdio: "pipe" });
      return;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") continue;
      throw new PackageUnavailableError(failure(name, error));
    }
  }
  throw new PackageUnavailableError("neither npm nor bun is installed here", "Install npm or Bun");
}

/** The code of npm, such as ECONNREFUSED or ETARGET, or the first error of Bun, rather than the command line. */
function failure(installer: string, error: unknown): string {
  const stderr = String((error as { stderr?: unknown } | null)?.stderr ?? "");
  const code = stderr.match(/^npm (?:error|ERR!) code (\S+)/m)?.[1];
  if (code) return `npm error ${code}`;
  const line = stderr.match(/^error: (.+)$/m)?.[1] ?? (error instanceof Error ? error.message.split("\n")[0] : "");
  return `${installer} failed: ${line || "no reason given"}`;
}
