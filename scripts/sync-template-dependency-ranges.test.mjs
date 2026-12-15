import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { syncTemplateDependencyRanges } from "./sync-template-dependency-ranges.mjs";

function writeJson(path, value) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

test("raises PodoKit ranges in generated app and module manifests to the current versions", () => {
  const repoRoot = mkdtempSync(join(tmpdir(), "podokit-template-ranges-"));
  try {
    writeJson(join(repoRoot, "packages/contracts/package.json"), {
      name: "@podosoft/podokit-contracts",
      version: "0.3.0",
    });
    writeJson(join(repoRoot, "packages/api-client/package.json"), {
      name: "@podosoft/podokit-api-client",
      version: "0.6.1",
      dependencies: {
        "better-auth": "^1.7.30",
        "@better-auth/api-key": "^1.7.30",
        "@better-auth/passkey": "^1.7.30",
      },
    });
    writeJson(join(repoRoot, "templates/app/package.json"), {
      dependencies: {
        "@podosoft/podokit-contracts": "^0.2.0",
        "@podosoft/podokit-api-client": "^0.6.0",
        external: "^4.0.0",
      },
    });
    const moduleManifestPath = join(repoRoot, "templates/modules/auth/module.manifest.json");
    mkdirSync(dirname(moduleManifestPath), { recursive: true });
    writeFileSync(
      moduleManifestPath,
      [
        "{",
        '  "description": "Auth \\u2014 configuration",',
        '  "requires": ["mailer"],',
        '  "dependencies": { "@podosoft/podokit-contracts": "~0.2.0" }',
        "}",
        "",
      ].join("\n"),
    );

    assert.deepEqual(syncTemplateDependencyRanges(repoRoot), [
      "templates/app/package.json",
      "templates/modules/auth/module.manifest.json",
    ]);
    // A compatible but older minimum is raised too: an app keeping an older
    // lockfile entry would otherwise miss APIs the current templates use.
    assert.deepEqual(readJson(join(repoRoot, "templates/app/package.json")).dependencies, {
      "@podosoft/podokit-contracts": "^0.3.0",
      "@podosoft/podokit-api-client": "^0.6.1",
      external: "^4.0.0",
    });
    assert.deepEqual(readJson(moduleManifestPath).dependencies, {
      "@podosoft/podokit-contracts": "^0.3.0",
    });
    const updatedModuleSource = readFileSync(moduleManifestPath, "utf8");
    assert.match(updatedModuleSource, /Auth \\u2014 configuration/);
    assert.match(updatedModuleSource, /"requires": \["mailer"\]/);
    assert.deepEqual(syncTemplateDependencyRanges(repoRoot), []);
  } finally {
    rmSync(repoRoot, { recursive: true, force: true });
  }
});

function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

test("synchronizes Better Auth ranges, checks without writing, and rejects client drift", () => {
  const repoRoot = mkdtempSync(join(tmpdir(), "podokit-auth-ranges-"));
  try {
    const clientPath = join(repoRoot, "packages/api-client/package.json");
    const manifestPath = join(repoRoot, "templates/modules/auth/module.manifest.json");
    const client = {
      name: "@podosoft/podokit-api-client",
      version: "0.12.0",
      dependencies: {
        "better-auth": "^1.7.30",
        "@better-auth/api-key": "^1.7.30",
        "@better-auth/passkey": "^1.7.30",
      },
    };
    writeJson(clientPath, client);
    writeJson(manifestPath, {
      dependencies: {
        "better-auth": "^1.7.26",
        "@better-auth/api-key": "^1.7.26",
        "@better-auth/passkey": "^1.7.26",
        "@better-auth/oauth-provider": "^1.7.26",
        "@better-auth/utils": "^0.5.2",
        pg: "^8.12.0",
      },
    });
    const original = readFileSync(manifestPath, "utf8");
    const changed = ["templates/modules/auth/module.manifest.json"];
    assert.deepEqual(syncTemplateDependencyRanges(repoRoot, { check: true }), changed);
    assert.equal(readFileSync(manifestPath, "utf8"), original);
    assert.deepEqual(syncTemplateDependencyRanges(repoRoot), changed);
    assert.deepEqual(readJson(manifestPath).dependencies, {
      ...client.dependencies,
      "@better-auth/oauth-provider": "^1.7.30",
      "@better-auth/utils": "^0.5.2",
      pg: "^8.12.0",
    });
    assert.deepEqual(syncTemplateDependencyRanges(repoRoot), []);
    assert.deepEqual(syncTemplateDependencyRanges(repoRoot, { check: true }), []);
    client.dependencies["@better-auth/passkey"] = "^1.7.31";
    writeJson(clientPath, client);
    assert.throws(() => syncTemplateDependencyRanges(repoRoot), /Better Auth dependency mismatch/);
    delete client.dependencies["@better-auth/passkey"];
    writeJson(clientPath, client);
    assert.throws(() => syncTemplateDependencyRanges(repoRoot), /Missing dependency range/);
  } finally {
    rmSync(repoRoot, { recursive: true, force: true });
  }
});
