const EXACT_VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/** Whether a version names one release, unlike a range, a tag, or an address. */
export function isExactVersion(version: string): boolean {
  return EXACT_VERSION.test(version);
}

function versionParts(version: string): { core: number[]; prerelease: string | null } {
  const [withoutBuild = ""] = version.split("+");
  const dash = withoutBuild.indexOf("-");
  const core = (dash === -1 ? withoutBuild : withoutBuild.slice(0, dash))
    .split(".")
    .map((part) => Number.parseInt(part, 10) || 0);
  return { core, prerelease: dash === -1 ? null : withoutBuild.slice(dash + 1) };
}

/** Semantic version order of two exact versions: negative when `a` is older. */
export function compareVersions(a: string, b: string): number {
  const left = versionParts(a);
  const right = versionParts(b);
  for (let index = 0; index < Math.max(left.core.length, right.core.length); index += 1) {
    const difference = (left.core[index] ?? 0) - (right.core[index] ?? 0);
    if (difference !== 0) return difference;
  }
  if (left.prerelease === right.prerelease) return 0;
  if (left.prerelease === null) return 1;
  if (right.prerelease === null) return -1;
  return left.prerelease.localeCompare(right.prerelease, "en", { numeric: true });
}
