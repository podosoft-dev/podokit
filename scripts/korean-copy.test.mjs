import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

// Korean copy follows a plain-language glossary. Words are joined with commas or
// "와/과", not a middle dot; " · " with spaces stays allowed as a separator between
// values (e.g. "PNG, JPEG · 최대 5MB"). The listed words have plainer replacements.
const JOINED_WITH_DOT = /\S·\S/;
const HARD_WORDS = ["증적", "반영", "대조", "롤백", "폴백"];

function koreanSources(dir, found = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "node_modules" || entry.name === "dist") continue;
    const path = join(dir, entry.name);
    if (entry.isDirectory()) koreanSources(path, found);
    else if (entry.name === "ko.json" && path.includes(`${join("i18n", "catalogs")}`)) found.push(path);
    else if (entry.name === "notify-locale.ts") found.push(path);
  }
  return found;
}

function strings(node, key = "", out = []) {
  if (typeof node === "string") out.push([key, node]);
  else if (Array.isArray(node)) node.forEach((value, index) => strings(value, `${key}[${index}]`, out));
  else if (node && typeof node === "object") {
    for (const [name, value] of Object.entries(node)) strings(value, key ? `${key}.${name}` : name, out);
  }
  return out;
}

function quoted(source) {
  return [...source.matchAll(/(["`])((?:\\.|(?!\1).)*)\1/g)]
    .map((match, index) => [`literal ${index}`, match[2]])
    .filter(([, text]) => /[가-힣]/.test(text));
}

test("Korean UI copy follows the plain-language glossary", () => {
  const files = [
    ...koreanSources(join(repoRoot, "templates")),
    ...koreanSources(join(repoRoot, "packages")),
  ];
  assert.ok(files.some((file) => file.endsWith("ko.json")), "no Korean catalog found");
  assert.ok(files.some((file) => file.endsWith("notify-locale.ts")), "notify-locale.ts not found");

  const problems = [];
  for (const file of files) {
    const source = readFileSync(file, "utf8");
    const entries = file.endsWith(".json") ? strings(JSON.parse(source)) : quoted(source);
    for (const [key, text] of entries) {
      const words = HARD_WORDS.filter((word) => text.includes(word));
      if (JOINED_WITH_DOT.test(text)) words.unshift("·");
      if (words.length) problems.push(`${relative(repoRoot, file)} ${key}: ${words.join(", ")} in "${text}"`);
    }
  }
  assert.deepEqual(problems, []);
});
