import { isDeepStrictEqual } from "node:util";

/**
 * The 3-way merge of a package.json by its meaning. A merge of its lines leaves
 * conflict markers where both sides add an entry at the same place, and an entry
 * twice where the owner sorts a list, so it merges entry by entry. The text of the
 * owner's file stays as it is around the entries that change.
 */

type JsonValue = string | number | boolean | null | JsonValue[] | JsonObject;
interface JsonObject {
  [name: string]: JsonValue;
}

export interface JsonMerge {
  merged: string;
  /** The entries that both sides changed in different ways. The owner's value stays. */
  differences: string[];
}

/** One entry of an object, with the white space in front of it and the text up to its value. */
interface Member {
  name: string;
  lead: string;
  label: string;
  value: string;
}

interface Merging {
  /** One level of indentation. */
  indent: string;
  differences: string[];
}

interface Sides<T> {
  base: T | undefined;
  mine: T | undefined;
  theirs: T | undefined;
}

/** Merges the change from `base` to `next` into `current`, or returns null when one of them is not a JSON object. */
export function mergeJson(base: string, current: string, next: string): JsonMerge | null {
  const sides = { base: parseObject(base), mine: parseObject(current), theirs: parseObject(next) };
  if (!sides.base || !sides.mine || !sides.theirs) return null;
  const start = current.indexOf("{");
  const end = current.lastIndexOf("}") + 1;
  const text = current.slice(start, end);
  const merging: Merging = { indent: readMembers(text).members[0]?.lead.match(/\n([ \t]+)$/)?.[1] ?? "  ", differences: [] };
  const merged = mergeObject(sides, text, [], merging);
  const isSame = isDeepStrictEqual(JSON.parse(merged), sides.mine);
  return {
    merged: isSame ? current : current.slice(0, start) + merged + current.slice(end),
    differences: merging.differences,
  };
}

/** The text of a package.json with other entries. What the owner laid out in another way than PodoKit stays as it is. */
export function withEntries(text: string, next: object): string {
  const plain = (value: unknown): string => `${JSON.stringify(value, null, 2)}\n`;
  if (text === plain(JSON.parse(text))) return plain(next);
  const merged = mergeJson(text, text, plain(next))?.merged;
  return merged !== undefined && isDeepStrictEqual(JSON.parse(merged), next) ? merged : plain(next);
}

function parseObject(text: string): JsonObject | undefined {
  try {
    const value = JSON.parse(text) as JsonValue;
    return isObject(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

function isObject(value: JsonValue | undefined): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The owner's object, given with its text, with the changes of the template. */
function mergeObject(sides: Sides<JsonObject>, text: string, path: string[], merging: Merging): string {
  const { members, tail } = readMembers(text);
  const order = Object.keys(sides.theirs ?? {});
  const isEmpty = !members.length;
  // Without the blank lines that may be in front of the first entry.
  const lead = members[0]?.lead.replace(/^[^]*(?=\n)/, "") ?? newLine(path.length + 1, merging);
  for (const name of new Set([...members.map((member) => member.name), ...Object.keys(sides.base ?? {}), ...order])) {
    const index = members.findIndex((member) => member.name === name);
    const entry = { base: own(sides.base, name), mine: own(sides.mine, name), theirs: own(sides.theirs, name) };
    const value = mergeValue(entry, members[index]?.value, [...path, name], merging);
    if (index === -1) {
      if (value === undefined) continue;
      const at = placeOf(name, members, order, SORTED_SECTION.test(path.join(".")));
      members.splice(at, 0, { name, lead, label: `${JSON.stringify(name)}: `, value });
    } else if (value === undefined) {
      members.splice(index, 1);
    } else {
      members[index]!.value = value;
    }
  }
  if (!members.length) return "{}";
  const body = members.map((member) => member.lead + member.label + member.value).join(",");
  return `{${body}${isEmpty ? newLine(path.length, merging) : tail}}`;
}

/** The text of the merged value, or undefined when the entry is not there. `text` is that of the owner's value. */
function mergeValue(
  sides: Sides<JsonValue>,
  text: string | undefined,
  path: string[],
  merging: Merging,
): string | undefined {
  const { base, mine, theirs } = sides;
  if (isDeepStrictEqual(mine, theirs) || isDeepStrictEqual(base, theirs)) return text;
  if (isDeepStrictEqual(base, mine)) return theirs === undefined ? undefined : textOf(theirs, path.length, merging);
  if (isSection(base) && isSection(mine) && isSection(theirs)) {
    const merged = mergeObject({ base, mine, theirs }, text ?? "{}", path, merging);
    return merged === "{}" && (mine === undefined || theirs === undefined) ? undefined : merged;
  }
  if (isList(mine) && isList(theirs) && (base === undefined || isList(base))) {
    const before = new Set(base);
    const items = mine.filter((item) => !before.has(item) || theirs.includes(item));
    items.push(...theirs.filter((item) => !before.has(item) && !mine.includes(item)));
    if (isDeepStrictEqual(items, mine)) return text;
    return text!.includes("\n")
      ? textOf(items, path.length, merging)
      : `[${items.map((item) => JSON.stringify(item)).join(", ")}]`;
  }
  merging.differences.push(describeDifference(path.join("."), mine, theirs));
  return text;
}

/** An object, or the place where a side has none. Its entries are merged one by one all the same. */
function isSection(value: JsonValue | undefined): value is JsonObject | undefined {
  return value === undefined || isObject(value);
}

function isList(value: JsonValue | undefined): value is (string | number | boolean | null)[] {
  return Array.isArray(value) && value.every((item) => typeof item !== "object" || item === null);
}

function describeDifference(name: string, mine: JsonValue | undefined, theirs: JsonValue | undefined): string {
  if (mine === undefined) return `${name}: you removed it, the template has ${JSON.stringify(theirs)}`;
  return `${name}: you have ${JSON.stringify(mine)}, the template ${
    theirs === undefined ? "removed it" : `has ${JSON.stringify(theirs)}`
  }`;
}

function own(object: JsonObject | undefined, name: string): JsonValue | undefined {
  return object && Object.hasOwn(object, name) ? object[name] : undefined;
}

/** The sections whose entries mean the same in any order, unlike those of `exports`. */
const SORTED_SECTION = /^(?:scripts|dependencies|\w+Dependencies)$/;

/** Where a new entry goes: by name in a list that is sorted, or else next to its neighbor in the template. */
function placeOf(name: string, members: Member[], order: string[], byName: boolean): number {
  const names = members.map((member) => member.name);
  if (byName && names.length > 1 && names.every((other, index) => index === 0 || names[index - 1]! < other)) {
    const after = names.findIndex((other) => other > name);
    return after === -1 ? names.length : after;
  }
  const at = order.indexOf(name);
  const previous = order.slice(0, at).reverse().find((other) => names.includes(other));
  if (previous !== undefined) return names.indexOf(previous) + 1;
  const next = order.slice(at + 1).find((other) => names.includes(other));
  return next === undefined ? names.length : names.indexOf(next);
}

function newLine(depth: number, { indent }: Merging): string {
  return `\n${indent.repeat(depth)}`;
}

function textOf(value: JsonValue, depth: number, merging: Merging): string {
  return JSON.stringify(value, null, merging.indent).replaceAll("\n", newLine(depth, merging));
}

/** Splits the text of an object into its entries. Of two with the same name the last one counts, as in JSON.parse. */
function readMembers(text: string): { members: Member[]; tail: string } {
  const members = new Map<string, Member>();
  let at = 1;
  for (;;) {
    const lead = match(/\s*/y, text, at);
    at += lead.length;
    if (text[at] !== '"') return { members: [...members.values()], tail: lead };
    const quoted = match(STRING, text, at);
    const label = quoted + match(/\s*:\s*/y, text, at + quoted.length);
    const value = valueAt(text, at + label.length);
    const name = JSON.parse(quoted) as string;
    members.delete(name);
    members.set(name, { name, lead, label, value });
    at += label.length + value.length;
    at += match(/\s*,/y, text, at).length;
  }
}

const STRING = /"(?:[^"\\]|\\.)*"/y;

function match(pattern: RegExp, text: string, at: number): string {
  pattern.lastIndex = at;
  return pattern.exec(text)?.[0] ?? "";
}

function valueAt(text: string, start: number): string {
  let depth = 0;
  let at = start;
  do {
    const token = match(STRING, text, at) || match(/[^\s",:[\]{}]+/y, text, at) || text[at]!;
    if (token === "{" || token === "[") depth += 1;
    if (token === "}" || token === "]") depth -= 1;
    at += token.length;
  } while (depth > 0);
  return text.slice(start, at);
}
