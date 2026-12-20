import { DEPLOY_DRIVERS, type DeployDriver } from "./deploy-driver";
import type { LocaleDirection } from "./locale";

export interface ParsedArgs {
  command?: string;
  name?: string;
  template?: string;
  dir?: string;
  pm?: string;
  runtime?: string;
  database?: string;
  from?: string;
  apply: boolean;
  adopt: boolean;
  yes: boolean;
  help: boolean;
  version: boolean;
  ai: boolean;
  positionals: string[];
  /** What follows `podo dev <action>`, handed to docker compose untouched. */
  devArgs: string[];
  localeName?: string;
  localeDirection?: LocaleDirection;
  profile?: string;
  release?: string;
  confirm?: string;
  revision?: number;
  context?: string;
  clusterFingerprint?: string;
  endpointFingerprint?: string;
  driver?: DeployDriver;
  secretsDir?: string;
  host?: string;
  json: boolean;
  build: boolean;
  clean: boolean;
  revert: boolean;
}

interface Option {
  /** Stores the option; `value` is the next word for one that takes a value. */
  set(parsed: ParsedArgs, value: string): void;
  /** What the value is, for an option that takes one. */
  value?: string;
  /** Accepted only to say why it no longer works, so it is never suggested. */
  retired?: boolean;
}

/** Options every command accepts. `--json` is documented as "when supported". */
const COMMON_OPTIONS: Record<string, Option> = {
  "--yes": { set: (parsed) => { parsed.yes = true; } },
  "--json": { set: (parsed) => { parsed.json = true; } },
  "--help": { set: (parsed) => { parsed.help = true; } },
};

const SHORT_OPTIONS: Record<string, string> = { "-y": "--yes", "-h": "--help" };

const APPLY: Option = { set: (parsed) => { parsed.apply = true; } };

/** The options of each command, next to the common ones. */
const COMMAND_OPTIONS: Record<string, Record<string, Option>> = {
  create: {
    "--template": { value: "<template>", set: (parsed, value) => { parsed.template = value; } },
    "--dir": { value: "<path>", set: (parsed, value) => { parsed.dir = value; } },
    "--runtime": { value: "bun", set: (parsed, value) => { parsed.runtime = value; } },
    "--database": { value: "<provider>", set: (parsed, value) => { parsed.database = value; } },
    "--no-ai": { set: (parsed) => { parsed.ai = false; } },
    "--pm": { value: "<manager>", retired: true, set: (parsed, value) => { parsed.pm = value; } },
  },
  add: { "--adopt": { set: (parsed) => { parsed.adopt = true; } } },
  provider: { "--apply": APPLY },
  remove: {},
  status: {},
  diff: {},
  doctor: {},
  dev: {},
  deploy: {
    "--profile": { value: "<name>", set: (parsed, value) => { parsed.profile = value; } },
    "--release": { value: "<tag>", set: (parsed, value) => { parsed.release = value; } },
    "--confirm": { value: "<plan-hash>", set: (parsed, value) => { parsed.confirm = value; } },
    "--revision": {
      value: "<number>",
      set: (parsed, value) => {
        const revision = Number(value);
        if (!Number.isInteger(revision) || revision < 1) {
          throw new Error("--revision must be a positive integer.");
        }
        parsed.revision = revision;
      },
    },
    "--driver": {
      value: "<driver>",
      set: (parsed, value) => {
        if (value !== "kubernetes-helm" && value !== "docker-compose") {
          throw new Error(`--driver must be one of: ${DEPLOY_DRIVERS.join(", ")}.`);
        }
        parsed.driver = value;
      },
    },
    "--context": { value: "<context>", set: (parsed, value) => { parsed.context = value; } },
    "--cluster-fingerprint": { value: "<sha256:...>", set: (parsed, value) => { parsed.clusterFingerprint = value; } },
    "--endpoint-fingerprint": { value: "<sha256:...>", set: (parsed, value) => { parsed.endpointFingerprint = value; } },
    "--host": { value: "<hostname>", set: (parsed, value) => { parsed.host = value; } },
    "--secrets-dir": { value: "<path>", set: (parsed, value) => { parsed.secretsDir = value; } },
    "--build": { set: (parsed) => { parsed.build = true; } },
    "--clean": { set: (parsed) => { parsed.clean = true; } },
    "--revert": { set: (parsed) => { parsed.revert = true; } },
  },
  locale: {
    "--name": { value: "<label>", set: (parsed, value) => { parsed.localeName = value; } },
    "--direction": {
      value: "ltr|rtl",
      set: (parsed, value) => {
        if (value !== "ltr" && value !== "rtl") {
          throw new Error('--direction must be either "ltr" or "rtl".');
        }
        parsed.localeDirection = value;
      },
    },
  },
  update: {
    "--apply": APPLY,
    "--from": { value: "<templates>", set: (parsed, value) => { parsed.from = value; } },
  },
  eject: {},
  restore: {},
};

/** The commands that take one name, and what it names. */
const ONE_NAME: Record<string, string> = { create: "project", add: "module", remove: "module" };

/** What people pass to `podo create` that another command does in the new project. */
const AFTER_CREATE: Record<string, string> = {
  "--cache": "podo provider set cache <provider> --apply",
  "--storage": "podo provider set object-storage <provider> --apply",
  "--object-storage": "podo provider set object-storage <provider> --apply",
  "--events": "podo provider set events <provider> --apply",
  "--jobs": "podo provider set jobs <provider> --apply",
  "--add": "podo add <module>",
};

/** How many letters to insert, delete, replace, or swap with their neighbour to make `b` of `a`. */
function editDistance(a: string, b: string): number {
  const rows: number[][] = [Array.from({ length: b.length + 1 }, (_, index) => index)];
  const at = (i: number, j: number): number => rows[i]?.[j] ?? 0;
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    rows.push(row);
    for (let j = 1; j <= b.length; j += 1) {
      const swapped = i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1];
      row[j] = Math.min(
        at(i - 1, j) + 1,
        at(i, j - 1) + 1,
        at(i - 1, j - 1) + (a[i - 1] === b[j - 1] ? 0 : 1),
        swapped ? at(i - 2, j - 2) + 1 : Infinity,
      );
    }
  }
  return at(a.length, b.length);
}

/** The option most like `name`, or undefined when none resembles it. */
function nearestOption(name: string, options: string[]): string | undefined {
  const word = name.replace(/^-+/, "").toLowerCase();
  let nearest: string | undefined;
  let best = Infinity;
  for (const option of options) {
    const known = option.slice(2);
    const distance = word.length > 1 && (known.startsWith(word) || word.startsWith(known)) ? 1 : editDistance(word, known);
    if (distance < best && distance <= Math.max(1, Math.floor(known.length / 3))) {
      best = distance;
      nearest = option;
    }
  }
  return nearest;
}

function unknownOption(arg: string, command: string | undefined): Error {
  const name = arg.split("=", 1)[0] ?? arg;
  const own = command === undefined ? {} : (COMMAND_OPTIONS[command] ?? {});
  const options = { ...own, ...COMMON_OPTIONS };
  const known = Object.keys(options).filter((option) => !options[option]?.retired);
  const exact = options[name];
  const lines = [`Unknown option "${arg}"${command ? ` for podo ${command}` : ""}.`];
  if (exact) {
    lines.push(exact.value ? `Write the value as the next word: ${name} ${exact.value}.` : `${name} takes no value.`);
  } else if (command === "create" && AFTER_CREATE[name]) {
    lines.push(`Create the project first, then run this in it: ${AFTER_CREATE[name]}.`);
  } else if (command === "dev") {
    lines.push("Options for docker compose go after the action, as in podo dev up --no-build.");
  } else {
    const nearest = nearestOption(name, known);
    if (nearest) lines.push(`Did you mean ${nearest}?`);
  }
  lines.push(`Options: ${known.join(", ")}. Nothing was done.`);
  return new Error(lines.join(" "));
}

function isHelp(arg: string): boolean {
  return arg === "-h" || arg === "--help";
}

/** Whether an option of some command takes the next word as its value. */
function takesValue(arg: string | undefined): boolean {
  return arg !== undefined && Object.values(COMMAND_OPTIONS).some((options) => options[arg]?.value !== undefined);
}

/**
 * Whether `podo dev <action> ...` asks podo for help. After the service name of
 * `podo dev exec` every word belongs to the program it runs.
 */
function asksForDevHelp(action: string, args: string[]): boolean {
  const service = action === "exec" ? args.findIndex((arg) => !arg.startsWith("-")) : -1;
  const own = service === -1 ? args : args.slice(0, service);
  return own.some(isHelp);
}

/**
 * Read a podo command line. An option the command does not have stops it here,
 * before anything is read or written: ignored, `podo create app --cache memory`
 * created an app with another cache than the one it was asked for.
 */
export function parseArgs(argv: string[]): ParsedArgs {
  const parsed: ParsedArgs = {
    help: false,
    version: false,
    yes: false,
    apply: false,
    adopt: false,
    ai: true,
    json: false,
    build: false,
    clean: false,
    revert: false,
    positionals: [],
    devArgs: [],
  };
  const { positionals } = parsed;
  // The command may follow its options, so find it first. A word after an option
  // that takes a value in some command is that value, not the command.
  const command = argv.find((arg, index) => !arg.startsWith("-") && !takesValue(argv[index - 1]));
  const known = command !== undefined && Object.hasOwn(COMMAND_OPTIONS, command);
  const options: Record<string, Option> = { ...(known ? COMMAND_OPTIONS[command] : {}), ...COMMON_OPTIONS };
  let unknown: { arg: string; first: boolean } | undefined;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === undefined || arg === "--") continue;
    if (!arg.startsWith("-")) {
      positionals.push(arg);
      if (command === "dev" && positionals.length === 2) {
        parsed.devArgs = argv.slice(i + 1);
        if (asksForDevHelp(arg, parsed.devArgs)) parsed.help = true;
        break;
      }
      continue;
    }
    if (command === undefined && arg === "--version") {
      parsed.version = true;
      continue;
    }
    const name = SHORT_OPTIONS[arg] ?? arg;
    const option = Object.hasOwn(options, name) ? options[name] : undefined;
    if (!option) {
      unknown ??= { arg, first: positionals.length === 0 };
      continue;
    }
    if (!option.value) {
      option.set(parsed, "");
      continue;
    }
    const value = argv[i + 1];
    if (value === undefined || /^--?[a-z]/i.test(value)) {
      if (argv.some(isHelp)) continue;
      throw new Error(`${name} needs a value: ${name} ${option.value}. Nothing was done.`);
    }
    option.set(parsed, value);
    i += 1;
  }
  parsed.command = positionals[0];
  parsed.name = positionals[1];
  // Help answers a wrong option too. A wrong command is the first thing to say,
  // unless the word taken for it is the value of a wrong option before it.
  if (unknown && !parsed.help && (known || unknown.first)) {
    throw unknownOption(unknown.arg, known ? command : undefined);
  }
  if (!parsed.help && command !== undefined && Object.hasOwn(ONE_NAME, command) && positionals.length > 2) {
    const names = positionals.slice(1);
    throw new Error(
      `podo ${command} takes one ${ONE_NAME[command]}, not ${names.length}: ${names.join(" ")}. ` +
        `Run it once for each. Nothing was done.`,
    );
  }
  return parsed;
}
