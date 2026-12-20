import { describe, expect, it } from "vitest";
import { parseArgs } from "./args";

describe("options a command does not have", () => {
  it.each([
    // The report that led here: an app with another cache than the one asked for.
    ["create app --cache memory", /^Unknown option "--cache" for podo create\. .*podo provider set cache <provider> --apply/],
    ["create app --add auth", /^Unknown option "--add" for podo create\. .*podo add <module>/],
    ["create app --databse sqlite", /^Unknown option "--databse" for podo create\. Did you mean --database\?/],
    ["create app --tempalte todo", /Did you mean --template\?/],
    ["create app --template=todo", /^Unknown option "--template=todo" for podo create\. Write the value as the next word: --template <template>\./],
    ["create app --yes=1", /--yes takes no value\./],
    ["--databse sqlite create app", /^Unknown option "--databse"\./],
    ["--databse=sqlite create app", /^Unknown option "--databse=sqlite" for podo create\. Did you mean --database\?/],
    // Known to another command only: this one wrote to the current folder.
    ["add auth --dir ./app", /^Unknown option "--dir" for podo add\./],
    ["add auth --adpot", /Did you mean --adopt\?/],
    ["provider set cache memory --aply", /Did you mean --apply\?/],
    ["remove auth --apply", /^Unknown option "--apply" for podo remove\./],
    ["status --verbose", /^Unknown option "--verbose" for podo status\./],
    ["diff --stat", /^Unknown option "--stat" for podo diff\./],
    ["doctor --fix", /^Unknown option "--fix" for podo doctor\./],
    ["deploy plan --profile p --relase v1", /^Unknown option "--relase" for podo deploy\. Did you mean --release\?/],
    ["locale add ko --title x", /^Unknown option "--title" for podo locale\./],
    ["update --aply", /^Unknown option "--aply" for podo update\. Did you mean --apply\?/],
    ["update -a", /^Unknown option "-a" for podo update\./],
    ["eject a.ts --force", /^Unknown option "--force" for podo eject\./],
    ["restore a.ts --force", /^Unknown option "--force" for podo restore\./],
    ["dev --build up", /^Unknown option "--build" for podo dev\. .*after the action/],
    ["--verbose", /^Unknown option "--verbose"\./],
  ])("stops podo %s", (line, message) => {
    expect(() => parseArgs(line.split(" "))).toThrow(message);
  });

  it("names the options the command has and says that nothing was done", () => {
    expect(() => parseArgs(["update", "--xyz"])).toThrow(
      /Options: --apply, --from, --yes, --json, --help\. Nothing was done\.$/,
    );
    // An option that only explains its own removal is not offered.
    expect(() => parseArgs(["create", "app", "--xyz"])).toThrow(/^((?!--pm).)*$/);
  });

  it("does not suggest an option that resembles nothing", () => {
    expect(() => parseArgs(["deploy", "plan", "--zzzzzz"])).toThrow(/^((?!Did you mean).)*$/);
  });

  it("leaves a wrong command, and help, to be answered first", () => {
    expect(parseArgs(["crate", "app", "--cache", "memory"]).command).toBe("crate");
    expect(parseArgs(["create", "app", "--cache", "--help"]).help).toBe(true);
    expect(parseArgs(["create", "--template", "--help"]).help).toBe(true);
  });
});

describe("options that take a value", () => {
  it.each([
    ["create app --template", /^--template needs a value: --template <template>\. Nothing was done\.$/],
    ["create app --database --yes", /^--database needs a value/],
    ["update --from --apply", /^--from needs a value/],
    ["locale add ar --direction up", /^--direction must be either "ltr" or "rtl"\.$/],
    ["deploy rollback --profile p --revision -1", /^--revision must be a positive integer\.$/],
    ["deploy init --profile p --driver swarm", /^--driver must be one of/],
  ])("stops podo %s", (line, message) => {
    expect(() => parseArgs(line.split(" "))).toThrow(message);
  });
});

describe("options a command has", () => {
  it("reads those of create, before and after the name", () => {
    expect(
      parseArgs("-y create --template todo app --dir ./x --runtime bun --database sqlite --no-ai".split(" ")),
    ).toMatchObject({
      command: "create", name: "app", template: "todo", dir: "./x", runtime: "bun", database: "sqlite", ai: false, yes: true,
    });
    expect(parseArgs(["--template", "todo", "create", "app"])).toMatchObject({ command: "create", name: "app", template: "todo" });
    expect(parseArgs(["create", "app", "--pm", "npm"]).pm).toBe("npm");
  });

  it("reads those of the other commands", () => {
    expect(parseArgs(["add", "blog", "--adopt", "--yes"])).toMatchObject({ name: "blog", adopt: true, yes: true });
    expect(parseArgs(["provider", "set", "cache", "memory", "--apply"])).toMatchObject({
      positionals: ["provider", "set", "cache", "memory"], apply: true,
    });
    expect(parseArgs(["status", "--json"]).json).toBe(true);
    expect(parseArgs(["update", "--apply", "--from", "./old"])).toMatchObject({ apply: true, from: "./old" });
    expect(parseArgs(["locale", "add", "ar", "--name", "العربية", "--direction", "rtl"])).toMatchObject({
      localeName: "العربية", localeDirection: "rtl",
    });
    expect(
      parseArgs(
        ("deploy init --profile p --driver docker-compose --context c --host h --secrets-dir s " +
          "--endpoint-fingerprint e --cluster-fingerprint f --release v1 --confirm x --revision 4 --build --clean --revert --json").split(" "),
      ),
    ).toMatchObject({
      profile: "p", driver: "docker-compose", context: "c", host: "h", secretsDir: "s", endpointFingerprint: "e",
      clusterFingerprint: "f", release: "v1", confirm: "x", revision: 4, build: true, clean: true, revert: true, json: true,
    });
  });

  it("answers --version without a command only", () => {
    expect(parseArgs(["--version"]).version).toBe(true);
    expect(() => parseArgs(["create", "app", "--version"])).toThrow(/^Unknown option "--version"/);
  });
});

describe("a command that takes one name", () => {
  it.each(["add auth logging", "remove auth logging", "create app other", "add auth --adopt logging rate-limit"])(
    "stops podo %s instead of ignoring a name",
    (line) => {
      expect(() => parseArgs(line.split(" "))).toThrow(
        /^podo (add|remove|create) takes one (module|project), not [23]: \S+ \S+.* Run it once for each\. Nothing was done\.$/,
      );
    },
  );

  it("leaves several paths to the commands that take them", () => {
    expect(parseArgs(["eject", "a.ts", "b.ts"]).positionals).toEqual(["eject", "a.ts", "b.ts"]);
    expect(parseArgs(["add", "auth", "logging", "--help"]).help).toBe(true);
  });
});

describe("podo dev", () => {
  it("hands every word after the action to docker compose", () => {
    const line = "dev exec -T api bun test --direction up --revision x --profile p --help -f";
    const args = parseArgs(line.split(" "));
    expect(args).toMatchObject({ command: "dev", name: "exec", help: false, devArgs: line.split(" ").slice(2) });
    expect(args.profile).toBeUndefined();
    expect(parseArgs(["dev", "up", "-d", "--profile", "x"]).devArgs).toEqual(["-d", "--profile", "x"]);
    expect(parseArgs(["dev", "url"]).devArgs).toEqual([]);
  });

  it.each(["dev --help", "dev up --help", "dev logs -h", "dev exec --help", "dev exec -T --help api"])(
    "shows podo's help for podo %s",
    (line) => {
      expect(parseArgs(line.split(" ")).help).toBe(true);
    },
  );
});
