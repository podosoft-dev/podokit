import { afterEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initLockfile, readManifest, writeManifest } from "./lockfile";
import {
  devTemplateVars,
  installedDevProfiles,
  readDevConfig,
  readDevLocalConfig,
  renderRoute,
  renderRuntimeCompose,
  resolveDevRuntime,
  runDevCommand,
  watchCommands,
  type CommandRunner,
  type ProcessStarter,
  warnUnignoredLocalConfig,
} from "./dev";

const created: string[] = [];
const originalDevHome = process.env.PODOKIT_DEV_HOME;

function temporaryDirectory(prefix: string): string {
  const directory = mkdtempSync(join(tmpdir(), prefix));
  created.push(directory);
  return directory;
}

function project(name = "example-app"): string {
  const root = temporaryDirectory("podokit-dev-project-");
  mkdirSync(join(root, "apps", "web"), { recursive: true });
  writeFileSync(join(root, "apps", "web", "placeholder.txt"), "web\n");
  initLockfile(root, {
    template: "fullstack",
    answers: { projectName: name },
    version: "0.11.2",
  });
  return root;
}

/**
 * Runs Watch through the test's runner and keeps `docker events` open until
 * podo stops it, so a test sees every docker command in one list.
 */
function starterFrom(runner: CommandRunner): ProcessStarter {
  return (command, args) => {
    if (args[0] === "events") {
      let finish: (status: number | null) => void = () => undefined;
      const exited = new Promise<number | null>((resolve) => {
        finish = resolve;
      });
      return { exited, stop: () => finish(143) };
    }
    const result = runner(command, args, { capture: false });
    return { exited: Promise.resolve(result.status), stop: () => undefined };
  };
}

afterEach(() => {
  if (originalDevHome === undefined) delete process.env.PODOKIT_DEV_HOME;
  else process.env.PODOKIT_DEV_HOME = originalDevHome;
  for (const directory of created.splice(0)) {
    rmSync(directory, { recursive: true, force: true });
  }
});

describe("PodoKit development gateway", () => {
  it("uses a project-name localhost default and validates an HTTPS public origin", async () => {
    const root = project();
    expect(readDevConfig(root)).toEqual({
      schemaVersion: 1,
      hostname: "example-app.localhost",
      webSocketPaths: [],
      apiPaths: [],
    });
    writeFileSync(
      join(root, ".podokit", "dev.json"),
      JSON.stringify({ schemaVersion: 1, hostname: "app.localhost", publicUrl: "https://dev.example.com" }),
    );
    expect(readDevConfig(root)).toEqual({
      schemaVersion: 1,
      hostname: "app.localhost",
      publicUrl: "https://dev.example.com",
      webSocketPaths: [],
      apiPaths: [],
    });
    const publicRoute = renderRoute(resolveDevRuntime(root));
    expect(publicRoute).toContain(
      "Host(`app.localhost`) || Host(`dev.example.com`)",
    );

    writeFileSync(
      join(root, ".podokit", "dev.json"),
      JSON.stringify({ schemaVersion: 1, hostname: "app.localhost:5080" }),
    );
    expect(() => readDevConfig(root)).toThrow("without a scheme or port");

    writeFileSync(
      join(root, ".podokit", "dev.json"),
      JSON.stringify({
        schemaVersion: 1,
        hostname: "app.localhost",
        publicUrl: "https://user:password@dev.example.com",
      }),
    );
    expect(() => readDevConfig(root)).toThrow("HTTPS origin without a path");
  });

  it("renders a socket-free shared route and disables the legacy proxy", async () => {
    const runtime = resolveDevRuntime(project());
    const route = renderRoute(runtime);
    const compose = renderRuntimeCompose(runtime);

    expect(route).toContain("Host(`example-app.localhost`)");
    expect(route).toContain(`http://${runtime.alias}:5001`);
    expect(route).not.toContain("docker.sock");
    expect(compose).toContain("profiles: [podokit-legacy-proxy]");
    expect(compose).toContain("external: true");
    expect(compose).toContain(`                - address: ${runtime.alias}-web:5001\n`);
    // Without WebSocket or API paths the link forwards nothing to the API.
    expect(compose).not.toContain("--entrypoints.api.address");
    expect(compose).not.toContain(`address: ${runtime.alias}-api`);
  });

  it("keeps web and api off the shared gateway network", async () => {
    const root = project();
    writeFileSync(
      join(root, ".podokit", "dev.json"),
      JSON.stringify({ schemaVersion: 1, hostname: "example-app.localhost", webSocketPaths: ["/events/ws"] }),
    );
    const runtime = resolveDevRuntime(root);
    const compose = renderRuntimeCompose(runtime);
    const service = (name: string): string => {
      const start = compose.indexOf(`\n  ${name}:\n`);
      const end = compose.slice(start + 1).search(/\n(?: {2}[^ ]|[^ ])/);
      return compose.slice(start + 1, start + 1 + end + 1);
    };

    // Compose adds each service's plain name as an alias on every network it
    // joins, so a web container on the gateway resolved `api` to any project's API.
    expect(service("web")).toContain(`    networks:\n      podokit:\n        aliases: [${runtime.alias}-web]\n`);
    expect(service("web")).not.toContain("podokit-dev-gateway");
    expect(service("api")).toContain(`    networks:\n      podokit:\n        aliases: [${runtime.alias}-api]\n`);
    expect(service("api")).not.toContain("podokit-dev-gateway");
    expect(service("web")).toContain(`    depends_on: [${runtime.alias}]\n`);
    // Only the link, named after the project's unique alias, joins the gateway.
    expect(compose.match(/podokit-dev-gateway\]/g)).toHaveLength(1);
    expect(service(runtime.alias)).toContain("    networks: [podokit, podokit-dev-gateway]\n");
    expect(service(runtime.alias)).toContain("    image: traefik:v3.5\n");
    expect(compose).toContain("            rule: HostSNI(`*`)\n");
    expect(compose).toContain(`                - address: ${runtime.alias}-web:5001\n`);
    expect(compose).toContain(`                - address: ${runtime.alias}-api:5002\n`);
    expect(compose).toContain("      - --entrypoints.api.address=:5002\n");
    // The gateway reaches both through the link.
    const route = renderRoute(runtime);
    expect(route).toContain(`url: http://${runtime.alias}:5001`);
    expect(route).toContain(`url: http://${runtime.alias}:5002`);
    expect(route).not.toContain(`${runtime.alias}-api`);
  });

  it("closes each connection the gateway link answers before it forwards", async () => {
    const root = project();
    writeFileSync(
      join(root, ".podokit", "dev.json"),
      JSON.stringify({ schemaVersion: 1, hostname: "example-app.localhost", webSocketPaths: ["/events/ws"] }),
    );
    const compose = renderRuntimeCompose(resolveDevRuntime(root));

    // A connection the link accepts before it loads its TCP routers is served
    // as HTTP 404 for its whole life, and the gateway would keep reusing it.
    for (const name of ["web", "api"]) {
      expect(compose).toContain(`      - --entrypoints.${name}.transport.keepAliveMaxRequests=1\n`);
    }
  });

  it("routes only configured exact WebSocket paths to the API", async () => {
    const root = project();
    writeFileSync(
      join(root, ".podokit", "dev.json"),
      JSON.stringify({
        schemaVersion: 1,
        hostname: "example-app.localhost",
        publicUrl: "https://ws.example.com",
        webSocketPaths: ["/events/ws", "/notifications/socket"],
      }),
    );
    const runtime = resolveDevRuntime(root);
    const route = renderRoute(runtime);
    const compose = renderRuntimeCompose(runtime);

    // Traefik v3 matchers take a single value, so each path is its own matcher.
    expect(route).toContain(
      "(Host(`example-app.localhost`) || Host(`ws.example.com`)) && (Path(`/events/ws`) || Path(`/notifications/socket`))",
    );
    expect(route).toContain("priority: 100");
    expect(route).toContain(`url: http://${runtime.alias}:5002`);
    expect(route).not.toContain("PathPrefix");
    expect(compose).toContain(`address: ${runtime.alias}-api:5002`);
  });

  it("routes configured API paths to the API without the /api prefix", async () => {
    const root = project();
    writeFileSync(
      join(root, ".podokit", "dev.json"),
      JSON.stringify({
        schemaVersion: 1,
        hostname: "example-app.localhost",
        webSocketPaths: ["/events/ws"],
        apiPaths: ["/api/files/uploads/", "/api/imports"],
      }),
    );
    const runtime = resolveDevRuntime(root);
    const route = renderRoute(runtime);
    const compose = renderRuntimeCompose(runtime);

    expect(runtime.config.apiPaths).toEqual(["/api/files/uploads/", "/api/imports"]);
    expect(route).toContain(
      `    ${runtime.routeId}-api-paths:\n      entryPoints: [web]\n      rule: Host(\`example-app.localhost\`) && (Path(\`/api/files/uploads\`) || PathPrefix(\`/api/files/uploads/\`) || Path(\`/api/imports\`) || PathPrefix(\`/api/imports/\`))\n      priority: 100\n      middlewares: [${runtime.routeId}-api-prefix]\n      service: ${runtime.routeId}-api\n`,
    );
    expect(route).toContain(
      `    ${runtime.routeId}-api-prefix:\n      stripPrefix:\n        prefixes: ["/api"]\n`,
    );
    expect(route).toContain("Path(`/events/ws`)");
    expect(route.match(new RegExp(`${runtime.routeId}-api:\n`, "g"))).toHaveLength(1);
    expect(route).toContain(`url: http://${runtime.alias}:5002`);
    // Everything else still reaches the web service, which proxies /api itself.
    expect(route).toContain(`url: http://${runtime.alias}:5001`);
    expect(compose).toContain(`address: ${runtime.alias}-api:5002`);
  });

  it("joins the API network for API paths without WebSocket paths", async () => {
    const root = project();
    writeFileSync(
      join(root, ".podokit", "dev.json"),
      JSON.stringify({ schemaVersion: 1, hostname: "app.localhost", apiPaths: ["/api/files/uploads/"] }),
    );
    const runtime = resolveDevRuntime(root);

    expect(renderRuntimeCompose(runtime)).toContain(`address: ${runtime.alias}-api:5002`);
    expect(renderRoute(runtime)).not.toContain("-websocket:");
  });

  it.each([
    ["a string", "must be an array"],
    [["/api/"], "static path prefixes under /api/"],
    [["/files/uploads/"], "static path prefixes under /api/"],
    [["/api/files/*"], "static path prefixes under /api/"],
    [["/api/files/uploads?x=1"], "static path prefixes under /api/"],
    [["/api/files/%2e%2e/admin"], "static path prefixes under /api/"],
    [["/api/files//uploads/"], "static path prefixes under /api/"],
    [["/api/files/../admin/"], "static path prefixes under /api/"],
    [["/api/auth/"], "authentication routes always go through the web proxy"],
    [["/api/auth/sign-in"], "authentication routes always go through the web proxy"],
    [["/api/files/", "/api/files/"], "duplicate path"],
    [["/api/files/", "/api/files/uploads/"], "overlapping paths"],
    [["/api/files", "/api/files/"], "overlapping paths"],
  ])("rejects unsafe API path configuration %#", (apiPaths, message) => {
    const root = project();
    writeFileSync(
      join(root, ".podokit", "dev.json"),
      JSON.stringify({ schemaVersion: 1, hostname: "app.localhost", apiPaths }),
    );

    expect(() => readDevConfig(root)).toThrow(message);
  });

  it("rejects an API path that covers a WebSocket path", async () => {
    const root = project();
    writeFileSync(
      join(root, ".podokit", "dev.json"),
      JSON.stringify({
        schemaVersion: 1,
        hostname: "app.localhost",
        webSocketPaths: ["/api/live/ws"],
        apiPaths: ["/api/live/"],
      }),
    );

    expect(() => readDevConfig(root)).toThrow('covers WebSocket path "/api/live/ws"');
  });

  it.each([
    ["a string", "must be an array"],
    [["/"], "only static absolute paths"],
    [["/events/*"], "only static absolute paths"],
    [["/events/ws?token=value"], "only static absolute paths"],
    [["/events/%2fadmin"], "only static absolute paths"],
    [["/events/../admin"], "only static absolute paths"],
    [["/events/ws", "/events/ws"], "duplicate path"],
  ])("rejects unsafe WebSocket path configuration %#", (webSocketPaths, message) => {
    const root = project();
    writeFileSync(
      join(root, ".podokit", "dev.json"),
      JSON.stringify({ schemaVersion: 1, hostname: "app.localhost", webSocketPaths }),
    );

    expect(() => readDevConfig(root)).toThrow(message);
  });

  it("keeps the API's local files in a volume when the app stores files locally", () => {
    const root = project();
    expect(renderRuntimeCompose(resolveDevRuntime(root))).not.toContain("volumes:");

    const manifest = readManifest(root)!;
    manifest.modules = [{ name: "object-storage-local", order: 0, addedWith: "1.8.3" }];
    writeManifest(root, manifest);
    const compose = renderRuntimeCompose(resolveDevRuntime(root));
    const api = compose.slice(compose.indexOf("\n  api:\n"), compose.indexOf("\n  podokit-"));
    expect(api).toContain("    volumes:\n      - podokit-api-data:/app/apps/api/data\n");
    expect(compose).toMatch(/\nvolumes:\n {2}podokit-api-data: \{\}\n$/);
  });

  it("activates profiles required by installed modules", async () => {
    const root = project();
    const manifest = readManifest(root)!;
    manifest.modules = [
      { name: "redis", order: 0, addedWith: "0.15.0" },
      { name: "object-storage-s3", order: 1, addedWith: "0.15.0" },
      { name: "bullmq", order: 2, addedWith: "0.15.0" },
      { name: "rate-limit", order: 3, addedWith: "0.15.0" },
    ];
    writeManifest(root, manifest);
    expect(installedDevProfiles(root)).toEqual([
      "cache",
      "storage",
      "queue",
    ]);

    const devHome = temporaryDirectory("podokit-dev-home-");
    process.env.PODOKIT_DEV_HOME = devHome;
    const calls: string[][] = [];
    const runner: CommandRunner = (_command, args) => {
      calls.push(args);
      if (args[0] === "info") {
        return { status: 0, stdout: "27.0.0\n", stderr: "" };
      }
      if (args[0] === "network" && args[1] === "inspect") {
        return { status: 0, stdout: "present\n", stderr: "" };
      }
      if (args[0] === "inspect") {
        return { status: 0, stdout: "1 true 2\n", stderr: "" };
      }
      return { status: 0, stdout: "", stderr: "" };
    };

    await runDevCommand(root, "watch", ["--profile=cache"], runner, starterFrom(runner));
    const watch = calls.find((args) => args.includes("watch"));
    expect(watch).toEqual(
      expect.arrayContaining([
        "--profile",
        "storage",
        "--profile",
        "queue",
        "--profile=cache",
        "watch",
      ]),
    );
    expect(
      watch?.filter(
        (value) => value === "cache" || value === "--profile=cache",
      ),
    ).toHaveLength(1);
  });

  it("starts one gateway, delegates compose commands, and removes the final route", async () => {
    const root = project();
    const devHome = temporaryDirectory("podokit-dev-home-");
    process.env.PODOKIT_DEV_HOME = devHome;
    const calls: Array<{ args: string[]; capture: boolean }> = [];
    let networkExists = false;
    let gatewayExists = false;
    const runner: CommandRunner = (_command, args, options) => {
      calls.push({ args, capture: options.capture });
      if (args[0] === "info") return { status: 0, stdout: "27.0.0\n", stderr: "" };
      if (args[0] === "network" && args[1] === "inspect") {
        return { status: networkExists ? 0 : 1, stdout: "", stderr: "" };
      }
      if (args[0] === "network" && args[1] === "create") {
        networkExists = true;
        return { status: 0, stdout: "created\n", stderr: "" };
      }
      if (args[0] === "inspect") {
        return {
          status: gatewayExists ? 0 : 1,
          stdout: gatewayExists ? "1 true 2\n" : "",
          stderr: "",
        };
      }
      if (args[0] === "run") gatewayExists = true;
      if (args[0] === "rm") gatewayExists = false;
      if (args[0] === "network" && args[1] === "rm") networkExists = false;
      return { status: 0, stdout: "", stderr: "" };
    };

    await runDevCommand(root, "watch", ["--profile", "cache"], runner, starterFrom(runner));
    const runtime = resolveDevRuntime(root);
    expect(existsSync(runtime.runtimeComposePath)).toBe(true);
    expect(readFileSync(runtime.runtimeComposePath, "utf8")).toContain(runtime.alias);
    expect(calls.some(({ args }) => args.includes("watch") && args.includes("cache"))).toBe(true);
    expect(calls.filter(({ args }) => args[0] === "run")).toHaveLength(1);
    expect(
      calls.some(({ args }) =>
        args.includes("--entrypoints.web.forwardedheaders.insecure=true"),
      ),
    ).toBe(true);

    await runDevCommand(root, "exec", ["api", "npm", "test"], runner);
    const execCall = calls.find(({ args }) => args.includes("exec"));
    expect(execCall?.args.slice(-4)).toEqual(["exec", "api", "npm", "test"]);

    await runDevCommand(root, "down", ["--profile", "cache", "--volumes"], runner);
    const downCall = calls.find(({ args }) => args.includes("down"));
    expect(downCall?.args.slice(-6)).toEqual(["--profile", "*", "--profile", "cache", "down", "--volumes"]);
    expect(existsSync(join(devHome, "projects", `${runtime.routeId}.json`))).toBe(false);
    expect(calls.some(({ args }) => args[0] === "rm" && args.includes("podokit-dev-gateway"))).toBe(true);
  });

  it("replaces an older managed gateway before starting the stack", async () => {
    const root = project();
    const devHome = temporaryDirectory("podokit-dev-home-");
    process.env.PODOKIT_DEV_HOME = devHome;
    const calls: string[][] = [];
    let gatewayExists = true;
    const runner: CommandRunner = (_command, args) => {
      calls.push(args);
      if (args[0] === "info") return { status: 0, stdout: "27.0.0\n", stderr: "" };
      if (args[0] === "network" && args[1] === "inspect") {
        return { status: 0, stdout: "present\n", stderr: "" };
      }
      if (args[0] === "inspect") {
        return {
          status: gatewayExists ? 0 : 1,
          stdout: gatewayExists ? "1 true 1\n" : "",
          stderr: "",
        };
      }
      if (args[0] === "rm") gatewayExists = false;
      if (args[0] === "run") gatewayExists = true;
      return { status: 0, stdout: "", stderr: "" };
    };

    await runDevCommand(root, "up", ["-d"], runner);

    expect(calls.some((args) => args.slice(0, 3).join(" ") === "rm --force podokit-dev-gateway"))
      .toBe(true);
    const run = calls.find((args) => args[0] === "run");
    expect(run).toEqual(
      expect.arrayContaining([
        "io.podosoft.podokit.dev-gateway.version=2",
        "--entrypoints.web.forwardedheaders.insecure=true",
      ]),
    );
  });

  it.each([
    ["keeps", "abc123\n", true],
    ["removes", "", false],
  ])("%s the gateway route when an attached up ends abnormally", async (_label, running, kept) => {
    const root = project();
    const devHome = temporaryDirectory("podokit-dev-home-");
    process.env.PODOKIT_DEV_HOME = devHome;
    let gatewayExists = false;
    const runner: CommandRunner = (_command, args) => {
      if (args[0] === "info") return { status: 0, stdout: "27.0.0\n", stderr: "" };
      if (args[0] === "inspect") return { status: gatewayExists ? 0 : 1, stdout: gatewayExists ? "1 true 2\n" : "", stderr: "" };
      if (args[0] === "run") gatewayExists = true;
      // The attached Compose client was killed (SIGKILL); the containers may still run.
      if (args[0] === "compose" && args.includes("up")) return { status: 137, stdout: "", stderr: "" };
      if (args[0] === "compose" && args.includes("ps")) return { status: 0, stdout: running, stderr: "" };
      return { status: 0, stdout: "", stderr: "" };
    };
    const runtime = resolveDevRuntime(root);
    const errors: string[] = [];
    const write = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((chunk: string) => (errors.push(String(chunk)), true)) as typeof process.stderr.write;
    try {
      await expect(runDevCommand(root, "up", [], runner)).rejects.toThrow(/status 137/);
    } finally {
      process.stderr.write = write;
    }
    expect(existsSync(join(devHome, "routes", `${runtime.routeId}.yml`))).toBe(kept);
    expect(existsSync(join(devHome, "projects", `${runtime.routeId}.json`))).toBe(kept);
    expect(errors.join("").includes("podo dev down")).toBe(kept);
  });

  it("starts a detached stack through the shared gateway", async () => {
    const root = project();
    const devHome = temporaryDirectory("podokit-dev-home-");
    process.env.PODOKIT_DEV_HOME = devHome;
    const calls: string[][] = [];
    let networkExists = false;
    let gatewayExists = false;
    const runner: CommandRunner = (_command, args) => {
      calls.push(args);
      if (args[0] === "info") return { status: 0, stdout: "27.0.0\n", stderr: "" };
      if (args[0] === "network" && args[1] === "inspect") {
        return { status: networkExists ? 0 : 1, stdout: "", stderr: "" };
      }
      if (args[0] === "network" && args[1] === "create") {
        networkExists = true;
        return { status: 0, stdout: "created\n", stderr: "" };
      }
      if (args[0] === "inspect") {
        return {
          status: gatewayExists ? 0 : 1,
          stdout: gatewayExists ? "1 true 2\n" : "",
          stderr: "",
        };
      }
      if (args[0] === "run") gatewayExists = true;
      return { status: 0, stdout: "", stderr: "" };
    };

    await runDevCommand(root, "up", ["-d", "--build"], runner);

    const upCall = calls.find((args) => args.includes("up"));
    expect(upCall?.slice(-3)).toEqual(["up", "-d", "--build"]);
    const originalRuntime = resolveDevRuntime(root);
    expect(readFileSync(originalRuntime.runtimeComposePath, "utf8")).toContain(
      "podokit-dev-gateway",
    );
    expect(calls.filter((args) => args[0] === "run")).toHaveLength(1);

    writeFileSync(
      join(root, ".podokit", "dev.json"),
      JSON.stringify({ schemaVersion: 1, hostname: "renamed.localhost" }),
    );
    await runDevCommand(root, "up", ["-d"], runner);
    const renamedRuntime = resolveDevRuntime(root);
    expect(existsSync(join(devHome, "projects", `${originalRuntime.routeId}.json`))).toBe(false);
    expect(existsSync(join(devHome, "routes", `${originalRuntime.routeId}.yml`))).toBe(false);
    expect(existsSync(join(devHome, "projects", `${renamedRuntime.routeId}.json`))).toBe(true);
  });

  it("rebuilds images on up so a recreated container runs the current source", async () => {
    const root = project();
    process.env.PODOKIT_DEV_HOME = temporaryDirectory("podokit-dev-home-");
    const calls: string[][] = [];
    const runner: CommandRunner = (_command, args) => {
      calls.push(args);
      if (args[0] === "info") return { status: 0, stdout: "27.0.0\n", stderr: "" };
      if (args[0] === "network" && args[1] === "inspect") return { status: 0, stdout: "present\n", stderr: "" };
      if (args[0] === "inspect") return { status: 0, stdout: "1 true 2\n", stderr: "" };
      return { status: 0, stdout: "", stderr: "" };
    };
    const upArgs = (): string[] | undefined => calls.filter((args) => args.includes("up")).at(-1);

    // Watch syncs edits into running containers only. A plain `up` that
    // recreates one (a changed limit or env file) used the image from the
    // last build and silently dropped every synced edit.
    await runDevCommand(root, "up", ["-d"], runner);
    expect(upArgs()?.slice(-3)).toEqual(["up", "--build", "-d"]);

    await runDevCommand(root, "up", ["-d", "--no-build"], runner);
    expect(upArgs()?.slice(-3)).toEqual(["up", "-d", "--no-build"]);
    expect(upArgs()).not.toContain("--build");

    await runDevCommand(root, "up", ["--build", "web"], runner);
    expect(upArgs()?.filter((value) => value === "--build")).toHaveLength(1);
  });

  it("starts watch from images built from the work tree, then watches without its own up", async () => {
    const root = project();
    process.env.PODOKIT_DEV_HOME = temporaryDirectory("podokit-dev-home-");
    const calls: string[][] = [];
    const runner: CommandRunner = (_command, args) => {
      calls.push(args);
      if (args[0] === "info") return { status: 0, stdout: "27.0.0\n", stderr: "" };
      if (args[0] === "network" && args[1] === "inspect") return { status: 0, stdout: "present\n", stderr: "" };
      if (args[0] === "inspect") return { status: 0, stdout: "1 true 2\n", stderr: "" };
      return { status: 0, stdout: "", stderr: "" };
    };

    // Watch's own `up` reused the last built image, and its first sync copies
    // nothing older, so a container it recreated ran the source of that build.
    await runDevCommand(root, "watch", [], runner, starterFrom(runner));
    const composeCalls = calls.filter((args) => args[0] === "compose");
    expect(
      composeCalls
        .map((args) => args.slice(args.indexOf("compose") + 5))
        .filter((args) => args[0] !== "config"),
    ).toEqual([
      ["up", "--build", "--detach"],
      ["watch", "--no-up"],
    ]);
  });

  it("rebuilds a service that something else recreated from an older image while watching", async () => {
    const root = project();
    process.env.PODOKIT_DEV_HOME = temporaryDirectory("podokit-dev-home-");
    const web = join(root, "apps", "web");
    const synced = join(web, "src");
    mkdirSync(synced, { recursive: true });
    writeFileSync(join(synced, "page.svelte"), "<p>current</p>\n");
    const fileTime = statSync(join(synced, "page.svelte")).mtimeMs;
    const config = JSON.stringify({
      name: "example-app-dev",
      services: {
        web: { develop: { watch: [{ action: "sync", path: synced }, { action: "rebuild", path: join(web, "package.json") }] } },
        api: { develop: { watch: [{ action: "sync+restart", path: join(root, "apps", "api", "src") }] } },
        postgres: {},
      },
    });
    const images: Record<string, number> = {
      restarted: fileTime - 60_000,
      oneoff: fileTime - 60_000,
      stale: fileTime - 60_000,
      rebuilt: fileTime + 60_000,
    };
    const calls: string[][] = [];
    const runner: CommandRunner = (_command, args) => {
      calls.push(args);
      if (args[0] === "info") return { status: 0, stdout: "27.0.0\n", stderr: "" };
      if (args[0] === "network" && args[1] === "inspect") return { status: 0, stdout: "present\n", stderr: "" };
      if (args[0] === "inspect" && args.includes("{{.Image}}")) return { status: 0, stdout: `${String(args.at(-1))}-image\n`, stderr: "" };
      if (args[0] === "inspect") return { status: 0, stdout: "1 true 2\n", stderr: "" };
      if (args[0] === "image") {
        const created = images[String(args.at(-1)).replace(/-image$/, "")] ?? 0;
        return { status: 0, stdout: `${new Date(created).toISOString()}\n`, stderr: "" };
      }
      if (args.includes("config")) return { status: 0, stdout: config, stderr: "" };
      if (args.includes("ps")) return { status: 0, stdout: "restarted\n", stderr: "" };
      return { status: 0, stdout: "", stderr: "" };
    };
    let finishWatch: (status: number | null) => void = () => undefined;
    let emit: (line: string) => void = () => undefined;
    const starter: ProcessStarter = (_command, args, onLine) => {
      calls.push(args);
      const exited = new Promise<number | null>((resolve) => {
        if (args[0] === "events") {
          emit = onLine ?? emit;
        } else {
          finishWatch = resolve;
        }
      });
      return { exited, stop: () => undefined };
    };

    const watching = runDevCommand(root, "watch", [], runner, starter);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const events = calls.find((args) => args[0] === "events");
    expect(events).toContain("label=com.docker.compose.project=example-app-dev");
    expect(events?.at(-1)).toContain('{{index .Actor.Attributes "com.docker.compose.oneoff"}}');
    const rebuilds = (): string[][] => calls.filter((args) => args.includes("--no-deps"));

    // A restart keeps the container and the files Watch synced into it.
    emit("restarted web");
    // A service without synced paths, and a new container built after the edits.
    emit("db postgres");
    emit("rebuilt web");
    // A `docker compose run web` container, which is not the service's container.
    emit("oneoff web True");
    expect(rebuilds()).toEqual([]);

    emit("stale web False");
    expect(rebuilds()).toHaveLength(1);
    expect(rebuilds()[0]?.slice(-5)).toEqual(["up", "--build", "--detach", "--no-deps", "web"]);
    emit("stale web");
    expect(rebuilds()).toHaveLength(1);

    finishWatch(143);
    await expect(watching).resolves.toBeUndefined();
  });

  it("starts a dependency that Watch recreated but left stopped while rebuilding its dependent", async () => {
    const root = project();
    process.env.PODOKIT_DEV_HOME = temporaryDirectory("podokit-dev-home-");
    const config = JSON.stringify({
      name: "example-app-dev",
      services: {
        web: { depends_on: { api: { condition: "service_started" } } },
        api: { depends_on: { postgres: { condition: "service_healthy" } } },
        postgres: {},
        worker: { depends_on: ["postgres"] },
      },
    });
    // Watch rebuilt web: it recreated api from the configuration it loaded and
    // started only web, as Compose does when api differs from that configuration.
    const states: Record<string, string> = { api: "created\n", postgres: "running\n" };
    const calls: string[][] = [];
    const runner: CommandRunner = (_command, args) => {
      calls.push(args);
      if (args[0] === "info") return { status: 0, stdout: "27.0.0\n", stderr: "" };
      if (args[0] === "network" && args[1] === "inspect") return { status: 0, stdout: "present\n", stderr: "" };
      if (args[0] === "inspect") return { status: 0, stdout: "1 true 2\n", stderr: "" };
      if (args.includes("config")) return { status: 0, stdout: config, stderr: "" };
      if (args[0] === "ps") {
        const service = args.find((value) => value.startsWith("label=com.docker.compose.service="))?.split("=").at(-1);
        return { status: 0, stdout: states[service ?? ""] ?? "", stderr: "" };
      }
      return { status: 0, stdout: "", stderr: "" };
    };
    let finishWatch: (status: number | null) => void = () => undefined;
    let emit: (line: string) => void = () => undefined;
    const starter: ProcessStarter = (_command, args, onLine) => {
      calls.push(args);
      const exited = new Promise<number | null>((resolve) => {
        if (args[0] === "events") emit = onLine ?? emit;
        else finishWatch = resolve;
      });
      return { exited, stop: () => undefined };
    };

    const watching = runDevCommand(root, "watch", ["--no-up"], runner, starter);
    await new Promise((resolve) => setTimeout(resolve, 0));
    const starts = (): string[][] => calls.filter((args) => args.includes("--wait"));

    // Only a dependency that exists but never started is started, and only
    // when a service that depends on it starts.
    emit("db postgres False");
    emit("oneoff web True");
    expect(starts()).toEqual([]);

    emit("rebuilt web False");
    expect(starts()).toHaveLength(1);
    expect(starts()[0]?.slice(-8)).toEqual(["up", "--detach", "--wait", "--wait-timeout", "120", "--no-build", "--no-deps", "api"]);
    const status = calls.filter((args) => args[0] === "ps" && args.includes("label=com.docker.compose.service=api"));
    expect(status[0]).toEqual(expect.arrayContaining(["label=com.docker.compose.project=example-app-dev", "label=com.docker.compose.oneoff=False"]));

    // A dependency stopped on purpose, or already running, is left alone; so
    // is a dependency that has another container running.
    states.api = "exited\n";
    emit("again web False");
    states.api = "created\nrunning\n";
    emit("third web False");
    emit("worker1 worker False");
    expect(starts()).toHaveLength(1);

    // Everything stopped below a rebuilt service starts, dependencies first.
    states.api = "created\n";
    states.postgres = "created\n";
    emit("fourth web False");
    expect(starts()).toHaveLength(2);
    expect(starts()[1]?.slice(-2)).toEqual(["postgres", "api"]);

    finishWatch(143);
    await expect(watching).resolves.toBeUndefined();
  });

  it("passes profiles, services, and build choices of podo dev watch to both commands", async () => {
    expect(watchCommands(["--profile", "cache", "web"], ["storage"])).toEqual({
      up: ["--profile", "storage", "--profile", "cache", "up", "--build", "--detach", "web"],
      watch: ["--profile", "storage", "--profile", "cache", "watch", "web", "--no-up"],
    });
    expect(watchCommands(["--no-build", "--quiet", "--dry-run"], [])).toEqual({
      up: ["up", "--dry-run", "--detach", "--no-build"],
      watch: ["watch", "--quiet", "--dry-run", "--no-up"],
    });
    expect(watchCommands(["--no-up"], ["cache"])).toEqual({
      watch: ["--profile", "cache", "watch", "--no-up"],
    });
    expect(() => watchCommands(["--no-up", "--no-build"], [])).toThrow("--no-build has no effect with --no-up");
  });

  it("stops quietly when the build before watch is interrupted", async () => {
    const root = project();
    const devHome = temporaryDirectory("podokit-dev-home-");
    process.env.PODOKIT_DEV_HOME = devHome;
    const calls: string[][] = [];
    const runner: CommandRunner = (_command, args) => {
      calls.push(args);
      if (args[0] === "info") return { status: 0, stdout: "27.0.0\n", stderr: "" };
      if (args[0] === "network" && args[1] === "inspect") return { status: 0, stdout: "present\n", stderr: "" };
      if (args[0] === "inspect") return { status: 0, stdout: "1 true 2\n", stderr: "" };
      if (args.includes("up")) return { status: 130, stdout: "", stderr: "" };
      return { status: 0, stdout: "", stderr: "" };
    };

    await expect(runDevCommand(root, "watch", [], runner, starterFrom(runner))).resolves.toBeUndefined();
    expect(calls.some((args) => args.includes("watch"))).toBe(false);
    expect(existsSync(join(devHome, "projects", `${resolveDevRuntime(root).routeId}.json`))).toBe(false);
  });

  it("fails podo dev watch when the build before it fails", async () => {
    const root = project();
    process.env.PODOKIT_DEV_HOME = temporaryDirectory("podokit-dev-home-");
    const runner: CommandRunner = (_command, args) => {
      if (args[0] === "info") return { status: 0, stdout: "27.0.0\n", stderr: "" };
      if (args[0] === "network" && args[1] === "inspect") return { status: 0, stdout: "present\n", stderr: "" };
      if (args[0] === "inspect") return { status: 0, stdout: "1 true 2\n", stderr: "" };
      if (args.includes("up")) return { status: 1, stdout: "", stderr: "" };
      return { status: 0, stdout: "", stderr: "" };
    };

    await expect(runDevCommand(root, "watch", [], runner, starterFrom(runner))).rejects.toThrow("up --build --detach exited with status 1");
  });

  it("creates the container environment from the committed example with local secrets", async () => {
    const root = project();
    process.env.PODOKIT_DEV_HOME = temporaryDirectory("podokit-dev-home-");
    writeFileSync(join(root, "compose.dev.yaml"), "services:\n  api:\n    env_file: .env.docker\n");
    writeFileSync(
      join(root, ".env.docker.example"),
      "# Container environment\nPORT=5002\nBETTER_AUTH_SECRET=\nJOB_SIGNING_SECRET=\nAPI_KEYS=dev-key-please-change\n",
    );
    const calls: string[][] = [];
    const runner: CommandRunner = (_command, args) => {
      calls.push(args);
      if (args[0] === "inspect") return { status: 0, stdout: "1 true 2\n", stderr: "" };
      return { status: 0, stdout: "27.0.0\n", stderr: "" };
    };

    // A fresh clone has no .env.docker because Git ignores it.
    await runDevCommand(root, "env", [], runner);
    expect(calls).toEqual([]);
    const env = readFileSync(join(root, ".env.docker"), "utf8");
    expect(env).toContain("PORT=5002\n");
    expect(env).toContain("API_KEYS=dev-key-please-change\n");
    const authSecret = env.match(/^BETTER_AUTH_SECRET=(.+)$/m)?.[1] ?? "";
    const jobSecret = env.match(/^JOB_SIGNING_SECRET=(.+)$/m)?.[1] ?? "";
    expect(authSecret.length).toBeGreaterThanOrEqual(32);
    expect(jobSecret.length).toBeGreaterThanOrEqual(32);
    expect(authSecret).not.toBe(jobSecret);

    // An existing file holds the developer's own values and is never replaced.
    writeFileSync(join(root, ".env.docker"), "BETTER_AUTH_SECRET=kept-local-value-with-32-characters\n");
    await runDevCommand(root, "down", [], runner);
    expect(readFileSync(join(root, ".env.docker"), "utf8")).toBe(
      "BETTER_AUTH_SECRET=kept-local-value-with-32-characters\n",
    );

    rmSync(join(root, ".env.docker"));
    await runDevCommand(root, "up", ["-d"], runner);
    expect(existsSync(join(root, ".env.docker"))).toBe(true);
  });

  it("explains how to restore a missing container environment", async () => {
    const root = project();
    writeFileSync(join(root, "compose.dev.yaml"), "services:\n  api:\n    env_file: .env.docker\n");
    const runner: CommandRunner = () => ({ status: 0, stdout: "", stderr: "" });

    await expect(runDevCommand(root, "up", ["-d"], runner)).rejects.toThrow("podo update --apply");
  });

  it("stops this project's Compose Watch before taking the stack down", async () => {
    const root = project();
    const other = project("other-app");
    process.env.PODOKIT_DEV_HOME = temporaryDirectory("podokit-dev-home-");
    const own = resolveDevRuntime(root).runtimeComposePath;
    const foreign = resolveDevRuntime(other).runtimeComposePath;
    const alive = new Set([4101, 4102, 4201, 4301]);
    const calls: string[][] = [];
    const runner: CommandRunner = (command, args) => {
      calls.push([command, ...args]);
      if (command === "ps") {
        return {
          status: 0,
          stdout: [
            `4101 docker compose -f compose.dev.yaml -f ${own} --profile cache watch`,
            `4102 /usr/libexec/docker/cli-plugins/docker-compose compose -f compose.dev.yaml -f ${own} --profile cache watch`,
            `4201 /usr/libexec/docker/cli-plugins/docker-compose compose -f compose.dev.yaml -f ${foreign} watch`,
            `4301 docker compose -f compose.dev.yaml -f ${own} logs -f`,
          ].join("\n"),
          stderr: "",
        };
      }
      if (command === "kill") {
        const pids = args.slice(1).map(Number);
        if (args[0] === "-0") return { status: pids.some((pid) => alive.has(pid)) ? 0 : 1, stdout: "", stderr: "" };
        for (const pid of pids) alive.delete(pid);
        return { status: 0, stdout: "", stderr: "" };
      }
      if (args[0] === "info") return { status: 0, stdout: "27.0.0\n", stderr: "" };
      return { status: 0, stdout: "", stderr: "" };
    };

    // A watch left running keeps Compose's project lock, so the next
    // `podo dev watch` failed with "cannot take exclusive lock".
    await runDevCommand(root, "down", [], runner);

    const signals = calls.filter(([command, flag]) => command === "kill" && flag === "-TERM");
    expect(signals).toEqual([["kill", "-TERM", "4101", "4102"]]);
    expect(alive).toEqual(new Set([4201, 4301]));
    const stopIndex = calls.findIndex(([command]) => command === "kill");
    const downIndex = calls.findIndex((call) => call.includes("down"));
    expect(stopIndex).toBeGreaterThan(-1);
    expect(stopIndex).toBeLessThan(downIndex);
  });

  it("ends a watch stopped by podo dev down without an error", async () => {
    const root = project();
    const devHome = temporaryDirectory("podokit-dev-home-");
    process.env.PODOKIT_DEV_HOME = devHome;
    const runner: CommandRunner = (_command, args) => {
      if (args[0] === "info") return { status: 0, stdout: "27.0.0\n", stderr: "" };
      if (args[0] === "network" && args[1] === "inspect") return { status: 0, stdout: "present\n", stderr: "" };
      if (args[0] === "inspect") return { status: 0, stdout: "1 true 2\n", stderr: "" };
      if (args.includes("watch")) return { status: 130, stdout: "", stderr: "" };
      return { status: 0, stdout: "", stderr: "" };
    };

    await expect(runDevCommand(root, "watch", [], runner, starterFrom(runner))).resolves.toBeUndefined();
    expect(existsSync(join(devHome, "projects", `${resolveDevRuntime(root).routeId}.json`))).toBe(false);
  });

  it("rejects a public host already registered by another project", async () => {
    const first = project("first-app");
    const second = project("second-app");
    for (const [root, hostname] of [
      [first, "first-app.localhost"],
      [second, "second-app.localhost"],
    ]) {
      writeFileSync(
        join(root, ".podokit", "dev.json"),
        JSON.stringify({
          schemaVersion: 1,
          hostname,
          publicUrl: "https://shared.example.com",
          webSocketPaths: [],
        }),
      );
    }
    const devHome = temporaryDirectory("podokit-dev-home-");
    process.env.PODOKIT_DEV_HOME = devHome;
    const runner: CommandRunner = (_command, args) => {
      if (args[0] === "info") return { status: 0, stdout: "27.0.0\n", stderr: "" };
      if (args[0] === "network" && args[1] === "inspect") {
        return { status: 0, stdout: "present\n", stderr: "" };
      }
      if (args[0] === "inspect") return { status: 0, stdout: "1 true 2\n", stderr: "" };
      return { status: 0, stdout: "", stderr: "" };
    };

    await runDevCommand(first, "up", ["-d"], runner);

    await expect(runDevCommand(second, "up", ["-d"], runner)).rejects.toThrow(
      `Development host shared.example.com is already registered by ${first}`,
    );
  });

  it("activates every compose profile when stopping a project", async () => {
    const root = project();
    const devHome = temporaryDirectory("podokit-dev-home-");
    process.env.PODOKIT_DEV_HOME = devHome;
    const calls: string[][] = [];
    const runner: CommandRunner = (_command, args) => {
      calls.push(args);
      if (args[0] === "info") return { status: 0, stdout: "27.0.0\n", stderr: "" };
      return { status: 0, stdout: "", stderr: "" };
    };

    await runDevCommand(root, "down", [], runner);

    const downCall = calls.find((args) => args.includes("down"));
    expect(downCall?.slice(-3)).toEqual(["--profile", "*", "down"]);
  });

  it("preserves the route when compose down fails", async () => {
    const root = project();
    const devHome = temporaryDirectory("podokit-dev-home-");
    process.env.PODOKIT_DEV_HOME = devHome;
    const runner: CommandRunner = (_command, args) => {
      if (args[0] === "info") return { status: 0, stdout: "27.0.0\n", stderr: "" };
      if (args[0] === "inspect") return { status: 1, stdout: "", stderr: "not found" };
      if (args.includes("down")) return { status: 1, stdout: "", stderr: "compose failed" };
      return { status: 0, stdout: "", stderr: "" };
    };

    await runDevCommand(root, "watch", [], runner, starterFrom(runner));
    const runtime = resolveDevRuntime(root);
    const registration = join(devHome, "projects", `${runtime.routeId}.json`);
    expect(existsSync(registration)).toBe(true);

    await expect(runDevCommand(root, "down", [], runner)).rejects.toThrow("exited with status 1");
    expect(existsSync(registration)).toBe(true);
  });
});

describe("development origins from .podokit/dev.json", () => {
  const originalAuthUrl = process.env.PODOKIT_DEV_AUTH_URL;
  afterEach(() => {
    if (originalAuthUrl === undefined) delete process.env.PODOKIT_DEV_AUTH_URL;
    else process.env.PODOKIT_DEV_AUTH_URL = originalAuthUrl;
  });

  function renamed(): string {
    const root = project();
    writeFileSync(
      join(root, ".podokit", "dev.json"),
      JSON.stringify({ schemaVersion: 1, hostname: "shop.localhost", publicUrl: "https://shop-dev.example.com" }),
    );
    return root;
  }

  it("sets CORS_ORIGIN and BETTER_AUTH_URL for web and api in the overlay", async () => {
    delete process.env.PODOKIT_DEV_AUTH_URL;
    const compose = renderRuntimeCompose(resolveDevRuntime(renamed()));
    const environment =
      '    environment:\n' +
      '      CORS_ORIGIN: "http://shop.localhost,https://shop-dev.example.com,http://localhost"\n' +
      '      BETTER_AUTH_URL: "http://shop.localhost"\n';
    expect(compose).toContain(`  web:\n${environment}    depends_on:`);
    expect(compose).toContain(`  api:\n${environment}`);
  });

  it("asks only the API container to apply pending migrations before it starts", async () => {
    const compose = renderRuntimeCompose(resolveDevRuntime(renamed()));
    const api = compose.slice(compose.indexOf("  api:\n"), compose.indexOf("\nconfigs:"));
    const web = compose.slice(compose.indexOf("  web:\n"), compose.indexOf("  api:\n"));
    expect(api).toContain('      PODOKIT_DEV_MIGRATE: "true"');
    expect(web).not.toContain("PODOKIT_DEV_MIGRATE");
  });

  it("uses the public origin for BETTER_AUTH_URL when PODOKIT_DEV_AUTH_URL names it", async () => {
    process.env.PODOKIT_DEV_AUTH_URL = "https://shop-dev.example.com";
    expect(renderRuntimeCompose(resolveDevRuntime(renamed()))).toContain(
      'BETTER_AUTH_URL: "https://shop-dev.example.com"',
    );
    process.env.PODOKIT_DEV_AUTH_URL = "https://elsewhere.example.com";
    expect(() => resolveDevRuntime(renamed())).toThrow(
      "PODOKIT_DEV_AUTH_URL must be http://shop.localhost or https://shop-dev.example.com",
    );
  });

  it("renders the container environment example from the declared hostname", async () => {
    const root = renamed();
    const vars = devTemplateVars("example-app", root);
    expect(vars).toEqual({
      devHostname: "shop.localhost",
      devCorsOrigin: "http://shop.localhost,https://shop-dev.example.com,http://localhost",
      devAuthUrl: "http://shop.localhost",
    });
    expect(devTemplateVars("example-app")).toEqual({
      devHostname: "example-app.localhost",
      devCorsOrigin: "http://example-app.localhost,http://localhost",
      devAuthUrl: "http://example-app.localhost",
    });
    writeFileSync(join(root, ".podokit", "dev.json"), "{ not json");
    expect(devTemplateVars("example-app", root).devHostname).toBe("example-app.localhost");
  });
});

describe("machine-local origins from .podokit/dev.local.json", () => {
  const originalAuthUrl = process.env.PODOKIT_DEV_AUTH_URL;
  afterEach(() => {
    if (originalAuthUrl === undefined) delete process.env.PODOKIT_DEV_AUTH_URL;
    else process.env.PODOKIT_DEV_AUTH_URL = originalAuthUrl;
  });

  function shop(): string {
    const root = project();
    writeFileSync(
      join(root, ".podokit", "dev.json"),
      JSON.stringify({ schemaVersion: 1, hostname: "shop.localhost", publicUrl: "https://shop-dev.example.com" }),
    );
    return root;
  }

  function writeLocal(root: string, value: unknown): void {
    writeFileSync(join(root, ".podokit", "dev.local.json"), JSON.stringify(value));
  }

  /** Every file under the project except the local file itself and podo dev's ignored output. */
  function committedFiles(root: string, dir = root): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return path.endsWith(join(".podokit", "runtime")) ? [] : committedFiles(root, path);
      return path.endsWith("dev.local.json") ? [] : [path];
    });
  }

  it("renders exactly what it did before when the file is absent", () => {
    delete process.env.PODOKIT_DEV_AUTH_URL;
    const root = shop();
    const runtime = resolveDevRuntime(root);
    expect(runtime.localPublicUrls).toEqual([]);
    expect(runtime.origins).toEqual(["http://shop.localhost", "https://shop-dev.example.com", "http://localhost"]);
    expect(renderRuntimeCompose(runtime)).toContain(
      'CORS_ORIGIN: "http://shop.localhost,https://shop-dev.example.com,http://localhost"\n',
    );
    expect(renderRoute(runtime)).toContain("rule: Host(`shop.localhost`) || Host(`shop-dev.example.com`)\n");
  });

  it("adds this machine's tunnel origins to CORS_ORIGIN and the route, keeping the committed ones", () => {
    delete process.env.PODOKIT_DEV_AUTH_URL;
    const root = shop();
    writeLocal(root, { publicUrls: ["https://shop.tunnel.example.com/", "https://shop-dev.example.com"] });
    const runtime = resolveDevRuntime(root);
    expect(runtime.config.publicUrl).toBe("https://shop-dev.example.com");
    expect(runtime.localPublicUrls).toEqual(["https://shop.tunnel.example.com", "https://shop-dev.example.com"]);
    expect(renderRuntimeCompose(runtime)).toContain(
      'CORS_ORIGIN: "http://shop.localhost,https://shop-dev.example.com,https://shop.tunnel.example.com,http://localhost"\n',
    );
    expect(renderRuntimeCompose(runtime)).toContain('BETTER_AUTH_URL: "http://shop.localhost"');
    expect(renderRoute(runtime)).toContain(
      "rule: Host(`shop.localhost`) || Host(`shop-dev.example.com`) || Host(`shop.tunnel.example.com`)\n",
    );

    process.env.PODOKIT_DEV_AUTH_URL = "https://shop.tunnel.example.com";
    expect(resolveDevRuntime(root).authUrl).toBe("https://shop.tunnel.example.com");
    process.env.PODOKIT_DEV_AUTH_URL = "https://elsewhere.example.com";
    expect(() => resolveDevRuntime(root)).toThrow(
      "PODOKIT_DEV_AUTH_URL must be http://shop.localhost or https://shop-dev.example.com or https://shop.tunnel.example.com (from .podokit/dev.json and .podokit/dev.local.json)",
    );
  });

  it("never writes the local origin into a file the project commits", async () => {
    delete process.env.PODOKIT_DEV_AUTH_URL;
    const root = shop();
    writeLocal(root, { publicUrls: ["https://shop.tunnel.example.com"] });
    writeFileSync(join(root, ".env.docker.example"), "BETTER_AUTH_SECRET=\n");
    process.env.PODOKIT_DEV_HOME = temporaryDirectory("podokit-dev-home-");
    const runner: CommandRunner = (_command, args) => {
      if (args[0] === "info") return { status: 0, stdout: "27.0.0\n", stderr: "" };
      if (args[0] === "network" && args[1] === "inspect") return { status: 0, stdout: "present\n", stderr: "" };
      if (args[0] === "inspect") return { status: 0, stdout: "1 true 2\n", stderr: "" };
      return { status: 0, stdout: "", stderr: "" };
    };

    await runDevCommand(root, "up", ["-d"], runner);

    expect(devTemplateVars("example-app", root).devCorsOrigin).toBe(
      "http://shop.localhost,https://shop-dev.example.com,http://localhost",
    );
    for (const path of committedFiles(root)) {
      expect(readFileSync(path, "utf8"), path).not.toContain("tunnel.example.com");
    }
    expect(readFileSync(join(root, ".podokit", "runtime", "dev.compose.yaml"), "utf8")).toContain(
      "https://shop.tunnel.example.com",
    );
  });

  it("rejects a value it would otherwise drop", () => {
    const root = shop();
    writeLocal(root, { publicUrl: "https://shop.tunnel.example.com" });
    expect(() => readDevLocalConfig(root)).toThrow("Unknown key in .podokit/dev.local.json: publicUrl. Supported: publicUrls.");
    writeLocal(root, { publicUrls: "https://shop.tunnel.example.com" });
    expect(() => readDevLocalConfig(root)).toThrow("publicUrls must be an array of HTTPS origins");
    writeLocal(root, { publicUrls: ["http://shop.tunnel.example.com"] });
    expect(() => resolveDevRuntime(root)).toThrow("Use an HTTPS origin without a path");
    writeLocal(root, []);
    expect(() => readDevLocalConfig(root)).toThrow("must be a JSON object");
  });

  it("refuses a local host another project already routes", async () => {
    const first = shop();
    const second = project("second-app");
    writeLocal(second, { publicUrls: ["https://shop-dev.example.com"] });
    process.env.PODOKIT_DEV_HOME = temporaryDirectory("podokit-dev-home-");
    const runner: CommandRunner = (_command, args) => {
      if (args[0] === "info") return { status: 0, stdout: "27.0.0\n", stderr: "" };
      if (args[0] === "network" && args[1] === "inspect") return { status: 0, stdout: "present\n", stderr: "" };
      if (args[0] === "inspect") return { status: 0, stdout: "1 true 2\n", stderr: "" };
      return { status: 0, stdout: "", stderr: "" };
    };
    await runDevCommand(first, "up", ["-d"], runner);
    await expect(runDevCommand(second, "up", ["-d"], runner)).rejects.toThrow(
      `Development host shop-dev.example.com is already registered by ${first}`,
    );
  });

  it("is ignored by a new project's .gitignore", () => {
    const gitignore = readFileSync(join(process.cwd(), "..", "..", "templates", "fullstack", "dot-gitignore"), "utf8");
    expect(gitignore.split("\n")).toContain(".podokit/dev.local.json");
  });

  it("warns when Git would commit the local file", () => {
    const root = shop();
    // Without the variables a Git hook exports, which would point at this repository.
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith("GIT_")));
    expect(spawnSync("git", ["init", "--quiet"], { cwd: root, env }).status).toBe(0);
    writeLocal(root, { publicUrls: ["https://shop.tunnel.example.com"] });
    const writes: string[] = [];
    const original = process.stderr.write.bind(process.stderr);
    process.stderr.write = ((chunk: string) => {
      writes.push(String(chunk));
      return true;
    }) as typeof process.stderr.write;
    try {
      warnUnignoredLocalConfig(root);
      expect(writes.join("")).toContain("Git does not ignore .podokit/dev.local.json");
      writes.length = 0;
      writeFileSync(join(root, ".gitignore"), ".podokit/dev.local.json\n");
      warnUnignoredLocalConfig(root);
      expect(writes).toEqual([]);
    } finally {
      process.stderr.write = original;
    }
  });
});
