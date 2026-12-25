import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const ci = readFileSync(resolve(repoRoot, ".github/workflows/ci.yml"), "utf8");
const e2e = readFileSync(resolve(repoRoot, ".github/workflows/e2e.yml"), "utf8");
const release = readFileSync(resolve(repoRoot, ".github/workflows/release.yml"), "utf8");
const version = readFileSync(resolve(repoRoot, ".github/workflows/version.yml"), "utf8");
const cliPackage = JSON.parse(
  readFileSync(resolve(repoRoot, "packages/cli/package.json"), "utf8"),
);

test("cleans removed CLI outputs before packaging", () => {
  assert.match(cliPackage.scripts.build, /^node scripts\/clean-dist\.mjs && tsc /);
});

test("cancels superseded CI runs for the same workflow and ref", () => {
  assert.match(ci, /group: \$\{\{ github\.workflow \}\}-\$\{\{ github\.ref \}\}/);
  assert.match(ci, /cancel-in-progress: true/);
});

test("keeps the e2e check present while gating expensive PR work at job level", () => {
  assert.doesNotMatch(e2e, /pull_request:\s+paths:/);
  assert.match(e2e, /ready_for_review/);
  assert.match(e2e, /converted_to_draft/);
  assert.match(e2e, /github\.event\.pull_request\.draft == false/);
  assert.match(e2e, /needs\.changes\.outputs\.relevant == 'true'/);
});

test("uses package-only verification for the generated Changesets PR", () => {
  assert.match(ci, /workflow_dispatch:/);
  assert.match(e2e, /github\.head_ref == 'changeset-release\/main'/);
  assert.match(e2e, /inputs\.mode == 'package-smoke'/);
  assert.match(e2e, /node scripts\/e2e-ci\.mjs --package-smoke/);
  assert.match(e2e, /node scripts\/e2e-ci\.mjs --smoke/);
  assert.doesNotMatch(e2e, /Cache generated app Bun downloads/);
  assert.doesNotMatch(e2e, /E2E_BUN_CACHE:/);
  assert.match(e2e, /bun-version: 1\.4\.4/);
  assert.match(e2e, /Dir::Cache::Archives "%s\/\.cache\/apt-archives"/);
  assert.match(e2e, /path: ~\/\.cache\/apt-archives/);
  assert.match(e2e, /sudo chown -R "\$\(id -u\):\$\(id -g\)" "\$HOME\/\.cache\/apt-archives"/);
  assert.match(version, /actions: write/);
  assert.match(ci, /node-version: 22\.23\.4/);
  assert.match(release, /node-version: 22\.23\.4/);
  assert.match(version, /node-version: 22\.23\.4/);
  assert.match(version, /uses: changesets\/action@v2/);
  assert.match(version, /github-token: \$\{\{ secrets\.GITHUB_TOKEN \}\}/);
  assert.match(version, /version-script: npm run version/);
  assert.match(version, /pr-title: "chore: version packages"/);
  assert.match(version, /commit-message: "chore: version packages"/);
  assert.match(version, /outputs\['has-changesets'\] == 'true'/);
  assert.doesNotMatch(version, /uses: changesets\/action@v1/);
  assert.match(version, /gh workflow run ci\.yml --ref changeset-release\/main/);
  assert.match(version, /gh workflow run e2e\.yml --ref changeset-release\/main -f mode=package-smoke/);
});

test("authenticates npm publishing with GitHub OIDC", () => {
  assert.match(release, /id-token: write/);
  assert.match(release, /runs-on: ubuntu-latest/);
  assert.doesNotMatch(release, /self-hosted/);
  assert.doesNotMatch(release, /secrets\.NPM_TOKEN|NODE_AUTH_TOKEN/);
  assert.match(release, /registry-url: https:\/\/registry\.npmjs\.org/);

  const setupNode = release.indexOf("uses: actions/setup-node@");
  const upgradeNpm = release.indexOf("run: npm install -g npm@11.17.0");
  const installPackages = release.indexOf("run: npm ci");
  assert.ok(setupNode >= 0);
  assert.ok(upgradeNpm > setupNode);
  assert.ok(installPackages > upgradeNpm);
});

test("publishes a GitHub Release only after npm packages succeed", () => {
  assert.match(release, /permissions:\s+contents: write/);
  const createRelease = release.indexOf("name: Create GitHub release");
  const publishSteps = [...release.matchAll(/^\s+- name: Publish .+$/gm)];
  assert.ok(publishSteps.length > 0);
  assert.ok(publishSteps.every((step) => (step.index ?? -1) < createRelease));
  assert.match(release, /PKG=@podosoft\/podokit-runtime/);
  assert.match(release, /require\('\.\/packages\/runtime\/package\.json'\)\.version/);
  assert.match(release, /PKG=@podosoft\/podokit-module-analytics/);
  assert.match(
    release,
    /require\('\.\/packages\/podokit-module-analytics\/package\.json'\)\.version/,
  );
  assert.match(release, /npm publish -w "\$PKG"/);
  assert.match(release, /gh release view "\$GITHUB_REF_NAME"/);
  assert.match(release, /gh release create "\$GITHUB_REF_NAME"/);
  assert.match(release, /--verify-tag/);
  assert.match(release, /--generate-notes/);
});

test("links unpublished workspace packages in generated app CI", () => {
  assert.match(ci, /node scripts\/dev-app\.mjs "\$app_dir"/);
  assert.match(ci, /--add admin-dashboard,job-progress,api-key-auth,audit-log,file-upload,logging,rate-limit,turnstile,blog,analytics/);
  assert.match(ci, /--no-build/);
  assert.match(ci, /> apps\/api\/scripts\/build\.extensions\.mjs/);
  assert.match(ci, /test "\$\(bun apps\/api\/dist\/scripts\/app-task\.js\)" = "app task"/);
  assert.doesNotMatch(ci, /node packages\/cli\/dist\/index\.js create app/);
});

test("type-checks the generated app again with the oldest @types/bun it allows", () => {
  const firstLint = ci.indexOf("bun run lint");
  const pin = ci.indexOf('node "$GITHUB_WORKSPACE/scripts/oldest-bun-types.mjs" .');
  assert.ok(firstLint >= 0);
  assert.ok(pin > firstLint);
  assert.match(ci.slice(pin), /^\s+bun install\n\s+bun run lint\n/m);
});

test("runs the type-check runner test where Bun is installed", () => {
  const job = ci.slice(ci.indexOf("  generated-bun-app:"));
  assert.ok(job.indexOf("oven-sh/setup-bun") >= 0);
  assert.match(job, /run: node --test scripts\/type-check-runner\.test\.mjs/);
});
