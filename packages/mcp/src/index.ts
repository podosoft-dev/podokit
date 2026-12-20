#!/usr/bin/env node
// PodoKit MCP server (stdio). Wraps the `podo` CLI library + docs so AI coding
// tools can list/add modules, inspect a project, preview updates, and search
// the conventions — run locally via npx (Node) or bunx --bun (Bun), with no hosting.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  addModule,
  builtinModulesDir,
  builtinTemplatesDir,
  create,
  describeApiPaths,
  describeDeploymentTarget,
  describeUnfinished,
  describeUpdatePreview,
  diff,
  doctor,
  doctorAnyDeployment,
  getAnyDeploymentStatus,
  initializeComposeProfile,
  initializeDeploymentProfile,
  inspectClusterFingerprint,
  inspectComposeEndpointFingerprint,
  listAnyDeploymentProfiles,
  listModules,
  planAnyDeployment,
  previewUpdate,
  status,
  TEMPLATES,
  verifyAnyDeployment,
} from "@podosoft/podokit";

const here = dirname(fileURLToPath(import.meta.url));
const DOCS_DIR = join(here, "docs");

type ToolResult = { content: { type: "text"; text: string }[]; isError?: boolean };
const text = (t: string): ToolResult => ({ content: [{ type: "text", text: t }] });
const fail = (t: string): ToolResult => ({ content: [{ type: "text", text: t }], isError: true });

/** Run a body that reads a PodoKit project, turning errors into tool errors. */
function inProject<T>(projectDir: string | undefined, body: (dir: string) => T): T | ToolResult {
  const dir = projectDir || process.cwd();
  if (!existsSync(join(dir, ".podokit"))) {
    return fail(`${dir} is not a PodoKit project (no .podokit/). Run this from a generated app, or pass projectDir.`);
  }
  try {
    return body(dir);
  } catch (err) {
    return fail(`Failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** The result of reading a project, with the notice of the CLI when a command that was killed left a part of its changes. */
function read(projectDir: string | undefined, result: string): ToolResult {
  const notice = describeUnfinished(projectDir || process.cwd());
  const { content } = text(result);
  return { content: notice ? [...content, ...text(notice).content] : content };
}

async function inProjectAsync<T>(
  projectDir: string | undefined,
  body: (dir: string) => Promise<T>,
): Promise<T | ToolResult> {
  const dir = projectDir || process.cwd();
  if (!existsSync(join(dir, ".podokit"))) {
    return fail(
      `${dir} is not a PodoKit project (no .podokit/). Run this from a generated app, or pass projectDir.`,
    );
  }
  try {
    return await body(dir);
  } catch (err) {
    return fail(`Failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

const projectDirSchema = { projectDir: z.string().optional().describe("Project root; defaults to the current directory") };

const server = new McpServer({ name: "podokit", version: "0.1.0" });

server.registerTool(
  "list_templates",
  { description: "List the PodoKit project templates you can scaffold with `create_project` (fullstack, todo, base)." },
  async () => text(TEMPLATES.map((t) => `- ${t.name}: ${t.description}`).join("\n")),
);

server.registerTool(
  "create_project",
  {
    description:
      "Scaffold a new Bun 1.4.4 PodoKit project from scratch (= `podo create`). Creates the app files in a new directory; then run `add_module` for features and install with Bun. Use this to start a project in an empty folder.",
    inputSchema: {
      name: z.string().describe("Project name (also the default directory name)"),
      template: z.string().optional().describe("Template: fullstack (default), todo, or base"),
      runtime: z.literal("bun").optional().describe("Runtime: Bun 1.4.4"),
      packageManager: z.literal("bun").optional().describe("Package manager: Bun 1.4.4"),
      targetDir: z.string().optional().describe("Where to create it; defaults to <cwd>/<name>"),
      ai: z.boolean().optional().describe("Include AI agent guidance (AGENTS.md, skills, .mcp.json). Default true."),
    },
  },
  async ({ name, template, runtime, packageManager, targetDir, ai }) => {
    try {
      const dir = targetDir ?? join(process.cwd(), name);
      const r = create({
        name,
        template,
        runtime,
        packageManager,
        targetDir: dir,
        templatesDir: builtinTemplatesDir(),
        ai,
      });
      return text(
        `Created ${r.template} project "${name}" at ${r.projectDir}.\n` +
          `Next: add features with add_module (projectDir="${r.projectDir}"), then run \`${r.packageManager} install\` there.`,
      );
    } catch (err) {
      return fail(`create_project failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  },
);

server.registerTool(
  "list_modules",
  { description: "List the PodoKit feature modules available to add to a project (the choices for `podo add`)." },
  async () => {
    const modules = listModules(builtinModulesDir());
    return text(modules.map((m) => `- ${m.name}: ${m.description}`).join("\n"));
  },
);

server.registerTool(
  "project_status",
  {
    description:
      "Report a generated project's PodoKit version, installed modules, file ownership tiers, and which managed files the user has edited (= `podo status`).",
    inputSchema: projectDirSchema,
  },
  async ({ projectDir }) => {
    const r = inProject(projectDir, (dir) => status(dir));
    return "content" in r ? r : read(projectDir, JSON.stringify(r, null, 2));
  },
);

server.registerTool(
  "list_local_edits",
  {
    description: "List the PodoKit-managed files the user has edited or deleted since generation (= `podo diff`).",
    inputSchema: projectDirSchema,
  },
  async ({ projectDir }) => {
    const r = inProject(projectDir, (dir) => diff(dir));
    return "content" in r
      ? r
      : read(projectDir, `edited: ${r.drifted.join(", ") || "(none)"}\nmissing: ${r.missing.join(", ") || "(none)"}`);
  },
);

server.registerTool(
  "check_versions",
  {
    description:
      "Check the project's framework versions (Elysia, SvelteKit, …) against the ranges PodoKit supports (= `podo doctor`).",
    inputSchema: projectDirSchema,
  },
  async ({ projectDir }) => {
    const r = inProject(projectDir, (dir) => doctor(dir));
    if ("content" in r) return r;
    if (r.length === 0) return text("No frameworks to check.");
    return text(
      r.map((f) => `[${f.ok ? "ok" : "WARN"}] ${f.package}: installed ${f.installed}, supported ${f.supported}`).join("\n"),
    );
  },
);

server.registerTool(
  "preview_update",
  {
    description:
      "Preview what updating the project to this PodoKit version would change, without applying it (= `podo update` dry-run). Installs the project's earlier PodoKit version from npm into a temporary directory when it needs it to find the user's edits.",
    inputSchema: projectDirSchema,
  },
  async ({ projectDir }) => {
    const r = inProject(projectDir, (dir) =>
      describeUpdatePreview(dir, previewUpdate(dir, builtinTemplatesDir())),
    );
    return typeof r === "string" ? read(projectDir, r) : r;
  },
);

server.registerTool(
  "initialize_deployment_profile",
  {
    description:
      "Create a repository-local deployment profile. This only writes .podokit/deploy/<profile>.json and does not change a cluster or a Docker host.",
    inputSchema: {
      profile: z.string().describe("Profile name, for example production"),
      driver: z
        .enum(["kubernetes-helm", "docker-compose"])
        .optional()
        .describe("Deployment driver; defaults to kubernetes-helm"),
      context: z
        .string()
        .describe("Explicit kubeconfig context, or Docker context for the docker-compose driver"),
      clusterFingerprint: z
        .string()
        .optional()
        .describe("Expected sha256 target fingerprint; auto-detected from the explicit context if omitted"),
      host: z.string().optional().describe("Public DNS hostname; defaults to app.example.com"),
      secretsDir: z
        .string()
        .optional()
        .describe("docker-compose only: absolute directory on the target host holding the env files"),
      projectDir: z.string().optional(),
    },
    annotations: {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
  },
  async ({ profile, driver, context, clusterFingerprint, host, secretsDir, projectDir }) => {
    const r = inProject(projectDir, (dir) =>
      driver === "docker-compose"
        ? initializeComposeProfile(dir, profile, {
            context,
            endpointFingerprint:
              clusterFingerprint ?? inspectComposeEndpointFingerprint(context),
            host,
            secretsDirectory: secretsDir,
          })
        : initializeDeploymentProfile(dir, profile, {
            context,
            clusterFingerprint: clusterFingerprint ?? inspectClusterFingerprint(context),
            host,
          }),
    );
    return "content" in r
      ? r
      : text(`Created deployment profile "${r.name}" at ${r.path}.`);
  },
);

server.registerTool(
  "deployment_profiles",
  {
    description:
      "List deployment profiles with their driver and non-secret target metadata (kubernetes-helm or docker-compose).",
    inputSchema: projectDirSchema,
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
  async ({ projectDir }) => {
    const r = inProject(projectDir, (dir) => listAnyDeploymentProfiles(dir));
    return "content" in r
      ? r
      : text(
          r.length
            ? r
                .map((entry) => `- ${entry.name}: ${describeDeploymentTarget(entry.profile)}`)
                .join("\n")
            : "No deployment profiles.",
        );
  },
);

server.registerTool(
  "deployment_doctor",
  {
    description:
      "Validate a deployment profile against its target without returning secret values: for kubernetes-helm the cluster fingerprint, namespace, Helm, StorageClasses, and Secret key names; for docker-compose the Docker endpoint fingerprint and the key names in each env file on the target host.",
    inputSchema: {
      profile: z.string(),
      projectDir: z.string().optional(),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  async ({ profile, projectDir }) => {
    const r = inProject(projectDir, (dir) => doctorAnyDeployment(dir, profile));
    return "content" in r ? r : text(JSON.stringify(r, null, 2));
  },
);

server.registerTool(
  "preview_deployment",
  {
    description:
      "Render and hash a deployment plan for an immutable shared release tag, using whichever driver the profile declares. This does not change the target.",
    inputSchema: {
      profile: z.string(),
      release: z.string().describe("Stable SemVer tag such as v1.2.3; latest is rejected"),
      projectDir: z.string().optional(),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  async ({ profile, release, projectDir }) => {
    const r = inProject(projectDir, (dir) => planAnyDeployment(dir, profile, release));
    return "content" in r ? r : text(JSON.stringify(r, null, 2));
  },
);

server.registerTool(
  "deployment_status",
  {
    description:
      "Read the deployed revision, workload images, running replicas, and restart totals for a deployment profile. " +
      "For the docker-compose driver it also reports syncDrift: containers running locally synced artifacts, " +
      "which means the release tag does not describe the code currently serving.",
    inputSchema: {
      profile: z.string(),
      projectDir: z.string().optional(),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  async ({ profile, projectDir }) => {
    const r = inProject(projectDir, (dir) => getAnyDeploymentStatus(dir, profile));
    return "content" in r ? r : text(JSON.stringify(r, null, 2));
  },
);

server.registerTool(
  "verify_deployment",
  {
    description:
      "Run the deployment profile's public HTTP verification checks. This reads external state and does not mutate it.",
    inputSchema: {
      profile: z.string(),
      projectDir: z.string().optional(),
    },
    annotations: {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  async ({ profile, projectDir }) => {
    const r = await inProjectAsync(projectDir, (dir) => verifyAnyDeployment(dir, profile));
    return "content" in r ? r : text(JSON.stringify(r, null, 2));
  },
);

server.registerTool(
  "add_module",
  {
    description:
      "Add a PodoKit feature module to the project — overlays files, merges dependencies, and wires it in (= `podo add <module>`). This edits files, and writes nothing when it cannot keep the application's own edits; run `list_modules` first.",
    inputSchema: {
      module: z.string().describe("Module name, e.g. auth, admin-dashboard, redis"),
      projectDir: z.string().optional(),
    },
  },
  async ({ module, projectDir }) => {
    const notices: string[] = [];
    const notify = (notice: string): void => void notices.push(notice);
    const withNotices = (result: ToolResult): ToolResult =>
      ({ ...result, content: [...result.content, ...notices.flatMap((notice) => text(notice).content)] });
    const r = inProject(projectDir, (dir) =>
      addModule({ projectRoot: dir, module, modulesDir: builtinModulesDir(), notify }));
    if ("content" in r) return withNotices(r);
    const apiPaths = describeApiPaths(r.apiPaths, "add");
    return withNotices(text(
      `Added ${r.module}. Also added: ${r.added.join(", ") || "(none)"}. Run bun install.` +
        (r.merged.length ? `\nEdited files merged with the module's version, to be checked: ${r.merged.join(", ")}` : "") +
        (r.keptValues.length ? `\nKept as the application sets it: ${r.keptValues.join("; ")}` : "") +
        (apiPaths.length ? `\nDirect API paths:\n${apiPaths.join("\n")}` : ""),
    ));
  },
);

server.registerTool(
  "search_docs",
  {
    description: "Search the PodoKit documentation and conventions for a keyword (returns matching sections).",
    inputSchema: { query: z.string().describe("Keyword or phrase, e.g. DataTable, error envelope, ports") },
  },
  async ({ query }) => {
    if (!existsSync(DOCS_DIR)) return fail("Docs not bundled in this build.");
    const q = query.toLowerCase();
    const hits: string[] = [];
    for (const file of readdirSync(DOCS_DIR).filter((f) => f.endsWith(".md"))) {
      const content = readFileSync(join(DOCS_DIR, file), "utf8");
      for (const section of content.split(/\n(?=#{1,3} )/)) {
        if (section.toLowerCase().includes(q)) {
          hits.push(`### ${file}\n${section.trim().slice(0, 800)}`);
          if (hits.length >= 8) break;
        }
      }
      if (hits.length >= 8) break;
    }
    return text(hits.length ? hits.join("\n\n---\n\n") : `No docs matched "${query}".`);
  },
);

const transport = new StdioServerTransport();
await server.connect(transport);
