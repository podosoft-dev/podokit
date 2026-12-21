import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const here = dirname(fileURLToPath(import.meta.url));
const server = join(here, "..", "dist", "index.js");
const cli = join(here, "..", "..", "cli", "dist", "index.js");

type TextResult = { content: { text: string }[]; isError?: boolean };

/** Leaves a project as a podo command that was killed after its first change. */
function killedIn(dir: string): void {
  const from = ["manifest.json", "files.lock"].map((name) =>
    `sha256:${createHash("sha256").update(readFileSync(join(dir, ".podokit", name))).digest("hex")}`
  );
  const lines = [{ command: "podo add core", pid: 0, from }, { path: "a.txt", before: null, after: "" }];
  writeFileSync(join(dir, ".podokit/unfinished.log"), lines.map((line) => `${JSON.stringify(line)}\n`).join(""));
  writeFileSync(join(dir, "a.txt"), "");
}

describe("podokit-mcp server", () => {
  let client: Client;
  let transport: StdioClientTransport;
  const tmpDirs: string[] = [];

  beforeAll(async () => {
    transport = new StdioClientTransport({ command: "node", args: [server] });
    client = new Client({ name: "test", version: "0" });
    await client.connect(transport);
  });

  afterAll(async () => {
    await client?.close();
    for (const d of tmpDirs) rmSync(dirname(d), { recursive: true, force: true });
  });

  it("registers the expected tools", async () => {
    const tools = (await client.listTools()).tools;
    const names = tools.map((t) => t.name).sort();
    expect(names).toEqual(
      [
        "add_module",
        "check_versions",
        "create_project",
        "deployment_doctor",
        "deployment_profiles",
        "deployment_status",
        "list_local_edits",
        "list_modules",
        "list_templates",
        "initialize_deployment_profile",
        "preview_deployment",
        "preview_update",
        "project_status",
        "search_docs",
        "verify_deployment",
      ].sort(),
    );
    expect(names).not.toContain("apply_deployment");
    expect(names).not.toContain("rollback_deployment");
    expect(
      tools.find((tool) => tool.name === "preview_deployment")?.annotations?.readOnlyHint,
    ).toBe(true);
    expect(
      tools.find((tool) => tool.name === "initialize_deployment_profile")?.annotations
        ?.readOnlyHint,
    ).toBe(false);
  });

  it("tells about a podo command that was killed while it wrote", async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "mcp-unfinished-")), "app");
    tmpDirs.push(dir);
    execFileSync(process.execPath, [cli, "create", "app", "--template", "base", "--dir", dir, "--yes"]);
    const tools = ["project_status", "list_local_edits", "preview_update"];
    const call = async (name: string): Promise<string[]> => {
      const result = (await client.callTool({ name, arguments: { projectDir: dir } })) as TextResult;
      expect(result.isError ?? false).toBe(false);
      return result.content.map((part) => part.text);
    };
    for (const name of tools) expect(await call(name)).toHaveLength(1);

    killedIn(dir);
    for (const name of tools) {
      const [, notice] = await call(name);
      expect(notice).toContain("podo add core did not finish, and this project holds a part of its changes.");
    }
  });

  it("tells what add_module took back, also when it then fails", async () => {
    const dir = join(mkdtempSync(join(tmpdir(), "mcp-taken-back-")), "app");
    tmpDirs.push(dir);
    execFileSync(process.execPath, [cli, "create", "app", "--template", "fullstack", "--dir", dir, "--yes"]);
    for (const [module, first] of [["nope", 'Failed: Unknown module "nope".'], ["logging", "Added logging."]] as const) {
      killedIn(dir);
      const result = (await client.callTool({ name: "add_module", arguments: { projectDir: dir, module } })) as TextResult;
      expect(result.isError ?? false).toBe(module === "nope");
      expect(result.content[0]!.text).toContain(first);
      expect(result.content[1]!.text).toBe("podo add core did not finish the last time. What it had changed was taken back.\n");
      expect(existsSync(join(dir, "a.txt"))).toBe(false);
    }
  });

  it("create_project scaffolds a project from scratch", async () => {
    const target = mkdtempSync(join(tmpdir(), "mcp-create-")) + "/blog";
    tmpDirs.push(target);
    const r = (await client.callTool({
      name: "create_project",
      arguments: { name: "blog", template: "base", targetDir: target },
    })) as TextResult;
    expect(r.isError ?? false).toBe(false);
    expect(existsSync(join(target, "package.json"))).toBe(true);
    expect(existsSync(join(target, ".podokit"))).toBe(true);
  });

  it("create_project scaffolds the pinned Bun profile", async () => {
    const target = mkdtempSync(join(tmpdir(), "mcp-create-bun-")) + "/blog";
    tmpDirs.push(target);
    const r = (await client.callTool({
      name: "create_project",
      arguments: { name: "blog", template: "base", runtime: "bun", targetDir: target },
    })) as TextResult;
    expect(r.isError ?? false).toBe(false);
    expect(r.content[0].text).toContain("bun install");
    expect(readFileSync(join(target, "package.json"), "utf8")).toContain('"bun@1.4.4"');
    expect(readFileSync(join(target, ".podokit", "manifest.json"), "utf8")).toContain(
      '"runtime": "bun"',
    );
  });

  it("list_templates lists the templates with omitted arguments", async () => {
    const r = (await client.callTool({ name: "list_templates" })) as TextResult;
    expect(r.content[0].text).toContain("fullstack");
    expect(r.content[0].text).toContain("base");
  });

  it("initializes and lists a repository-local deployment profile", async () => {
    const target = mkdtempSync(join(tmpdir(), "mcp-deploy-")) + "/app";
    tmpDirs.push(target);
    await client.callTool({
      name: "create_project",
      arguments: { name: "app", template: "fullstack", targetDir: target },
    });
    const initialized = (await client.callTool({
      name: "initialize_deployment_profile",
      arguments: {
        profile: "production",
        context: "production",
        clusterFingerprint: `sha256:${"a".repeat(64)}`,
        host: "app.example.com",
        projectDir: target,
      },
    })) as TextResult;
    expect(initialized.isError ?? false).toBe(false);
    expect(existsSync(join(target, ".podokit", "deploy", "production.json"))).toBe(true);

    const listed = (await client.callTool({
      name: "deployment_profiles",
      arguments: { projectDir: target },
    })) as TextResult;
    expect(listed.content[0].text).toContain("context=production");
    expect(listed.content[0].text).toContain("namespace=app");
  });

  it("reports the direct API paths a module adds and an update still owes", async () => {
    const target = mkdtempSync(join(tmpdir(), "mcp-api-paths-")) + "/app";
    tmpDirs.push(target);
    await client.callTool({
      name: "create_project",
      arguments: { name: "app", template: "fullstack", targetDir: target },
    });
    const added = (await client.callTool({
      name: "add_module",
      arguments: { module: "file-upload", projectDir: target },
    })) as TextResult;
    expect(added.isError ?? false).toBe(false);
    expect(added.content[0].text).toContain("Direct API paths:");
    expect(added.content[0].text).toContain("+ /api/files/uploads/  .podokit/dev.json  (file-upload)");

    // Forget that the path was applied and remove it, as an app created before the
    // module declared it would look.
    const manifestPath = join(target, ".podokit", "manifest.json");
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      modules: Array<{ name: string; appliedApiPaths?: string[] }>;
    };
    for (const module of manifest.modules) delete module.appliedApiPaths;
    writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`);
    const devPath = join(target, ".podokit", "dev.json");
    const dev = JSON.parse(readFileSync(devPath, "utf8")) as { apiPaths: string[] };
    writeFileSync(devPath, `${JSON.stringify({ ...dev, apiPaths: [] }, null, 2)}\n`);

    const preview = (await client.callTool({
      name: "preview_update",
      arguments: { projectDir: target },
    })) as TextResult;
    expect(preview.isError ?? false).toBe(false);
    expect(preview.content[0].text).toContain("Direct API paths to add:");
    expect(preview.content[0].text).toContain("/api/files/uploads/");
  });

  it("preview_update finds the edits that an older lock names as generated, as podo update does", async () => {
    const target = mkdtempSync(join(tmpdir(), "mcp-old-lock-")) + "/app";
    tmpDirs.push(target);
    await client.callTool({ name: "create_project", arguments: { name: "app", template: "fullstack", targetDir: target } });
    const main = "apps/api/src/main.ts";
    const own = "apps/api/src/orders/orders.ts";
    writeFileSync(join(target, main), `${readFileSync(join(target, main), "utf8")}// the owner's edit\n`);
    mkdirSync(dirname(join(target, own)), { recursive: true });
    writeFileSync(join(target, own), "export const orders = [];\n");
    const lockPath = join(target, ".podokit", "files.lock");
    const lock = JSON.parse(readFileSync(lockPath, "utf8")) as { files: Record<string, { tier: string; outHash: string }> };
    for (const path of [main, own]) {
      const outHash = `sha256:${createHash("sha256").update(readFileSync(join(target, path))).digest("hex")}`;
      lock.files[path] = { tier: "managed", outHash };
    }
    writeFileSync(lockPath, `${JSON.stringify({ ...lock, schemaVersion: 4 }, null, 2)}\n`);

    // Without npm and Bun the templates that came with this version serve, so nothing is downloaded.
    const env = { PATH: join(target, "..", "no-commands") };
    const offline = new Client({ name: "test", version: "0" });
    await offline.connect(new StdioClientTransport({ command: process.execPath, args: [server], env }));
    const preview = (await offline.callTool({
      name: "preview_update",
      arguments: { projectDir: target },
    })) as TextResult;
    await offline.close();

    expect(preview.isError ?? false).toBe(false);
    const report = preview.content[0].text;
    expect(report).toContain(`  keep      ${main}  (edited locally`);
    expect(report).toContain(`  edited    ${main}\n  your own  ${own}\n`);
    expect(report).not.toMatch(/^ {2}(update|remove) /m);
    expect(report).toBe(execFileSync(process.execPath, [cli, "update"], { cwd: target, env, encoding: "utf8" }));
  });

  it("list_modules returns the available modules", async () => {
    const r = (await client.callTool({ name: "list_modules", arguments: {} })) as TextResult;
    expect(r.content[0].text).toContain("auth:");
    expect(r.content[0].text).toContain("admin-dashboard:");
    expect(r.content[0].text).toContain(
      "the `(admin)` route group and `admin-sidebar.svelte` are reserved for `/admin/*`",
    );
  });

  it("search_docs finds a matching section", async () => {
    const r = (await client.callTool({ name: "search_docs", arguments: { query: "DataTable" } })) as TextResult;
    expect(r.isError ?? false).toBe(false);
    expect(r.content[0].text.toLowerCase()).toContain("data table");
  });

  it("project tools fail cleanly outside a PodoKit project", async () => {
    const r = (await client.callTool({ name: "project_status", arguments: { projectDir: "/tmp" } })) as TextResult;
    expect(r.isError).toBe(true);
    expect(r.content[0].text).toContain("not a PodoKit project");
  });
});
