import { describe, expect, it } from "vitest";
import { mergeJson } from "./json-merge";

const json = (value: unknown, indent: string | number = 2): string => `${JSON.stringify(value, null, indent)}\n`;

/** The merge of three objects, with the owner's file written as `podo create` writes it. */
function merge(base: object, mine: object, theirs: object) {
  return mergeJson(json(base), json(mine), json(theirs))!;
}

describe("mergeJson", () => {
  it("brings the template's changes and keeps the owner's", () => {
    const base = { name: "api", scripts: { dev: "a", old: "b" }, dependencies: { elysia: "1", zod: "3" } };
    const mine = { ...base, scripts: { ...base.scripts, mine: "true" }, dependencies: { elysia: "1", zod: "4" } };
    const theirs = { name: "api", type: "module", scripts: { dev: "c" }, dependencies: { elysia: "2", pino: "9", zod: "3" } };
    expect(merge(base, mine, theirs)).toEqual({
      merged: json({
        name: "api",
        type: "module",
        scripts: { dev: "c", mine: "true" },
        dependencies: { elysia: "2", pino: "9", zod: "4" },
      }),
      differences: [],
    });
  });

  it.each([
    ["at the end", { b: "1", d: "1", nodemailer: "7" }],
    ["in a sorted list", { a: "1", b: "1", d: "1", nodemailer: "7" }],
    ["at the front", { nodemailer: "7", b: "1", d: "1" }],
  ])("has a package once that both sides added, the owner %s", (_where, dependencies) => {
    const theirs = { dependencies: { b: "1", nodemailer: "7", d: "1", types: "2" } };
    const { merged, differences } = merge({ dependencies: { b: "1", d: "1" } }, { dependencies }, theirs);
    expect(merged).toBe(json({ dependencies: { ...dependencies, types: "2" } }));
    expect(differences).toEqual([]);
  });

  it("keeps the owner's value where both sides changed an entry, and names it", () => {
    const base = { private: true, scripts: { dev: "a", gone: "a", kept: "a" }, packageManager: "bun@1" };
    const mine = { private: true, scripts: { dev: "b", kept: "b" }, packageManager: "npm@11", engines: "any" };
    const theirs = { private: true, scripts: { dev: "c", gone: "c" }, packageManager: "bun@2", engines: { bun: "1" } };
    expect(merge(base, mine, theirs)).toEqual({
      merged: json(mine),
      differences: [
        'scripts.dev: you have "b", the template has "c"',
        'scripts.kept: you have "b", the template removed it',
        'scripts.gone: you removed it, the template has "c"',
        'packageManager: you have "npm@11", the template has "bun@2"',
        'engines: you have "any", the template has {"bun":"1"}',
      ],
    });
  });

  it("puts a new entry by name in a sorted list, and next to its neighbor in another one", () => {
    const base = { dependencies: { b: "1", d: "1" } };
    const theirs = { dependencies: { b: "1", c: "1", d: "1" } };
    const keys = (mine: object): string[] =>
      Object.keys((JSON.parse(merge(base, { dependencies: mine }, theirs).merged) as typeof base).dependencies);
    expect(keys({ a: "1", b: "1", ba: "1", d: "1", e: "1" })).toEqual(["a", "b", "ba", "c", "d", "e"]);
    expect(keys({ z: "1", d: "1", b: "1" })).toEqual(["z", "d", "b", "c"]);
    expect(keys({ z: "1", d: "1" })).toEqual(["z", "c", "d"]);
  });

  it("does not sort the conditions of exports, whose order counts", () => {
    const mine = { exports: { default: "./c.js", import: "./i.js" } };
    const { merged } = merge({ exports: { default: "./b.js", import: "./i.js" } }, mine, {
      exports: { types: "./a.d.ts", default: "./b.js", import: "./i.js" },
    });
    expect(Object.keys((JSON.parse(merged) as typeof mine).exports)).toEqual(["types", "default", "import"]);
  });

  it("adds and removes the items of a list, and keeps the owner's", () => {
    const { merged, differences } = merge({ files: ["a", "b"] }, { files: ["mine", "a", "b"] }, { files: ["b", "c"] });
    expect(merged).toBe(json({ files: ["mine", "b", "c"] }));
    expect(differences).toEqual([]);
  });

  it("takes a section apart that one side does not have", () => {
    const left = merge({ dependencies: { a: "1" } }, { dependencies: { a: "1", mine: "1" } }, {});
    expect(left).toEqual({ merged: json({ dependencies: { mine: "1" } }), differences: [] });
    const back = merge({ dependencies: { a: "1" } }, {}, { dependencies: { a: "1", b: "1" } });
    expect(back).toEqual({ merged: json({ dependencies: { b: "1" } }), differences: [] });
    const gone = merge({ name: "x", dependencies: { a: "1", b: "1" } }, { name: "x", dependencies: { a: "1" } }, { name: "x" });
    expect(gone).toEqual({ merged: json({ name: "x" }), differences: [] });
  });

  it("leaves the text around a change as the owner wrote it", () => {
    const mine = [
      "{",
      '    "name" : "api",',
      '    "files": ["dist", "src"],',
      "",
      '    "scripts": {',
      '        "dev": "a \\"quoted, {text}\\"",',
      "",
      '        "also-mine": "true"',
      "    },",
      '    "config": { "deep": [ {"a":1}, 2 ] }, "empty": {}',
      "}",
    ].join("\n");
    const base = { name: "api", files: ["dist"], scripts: { dev: 'a "quoted, {text}"' }, config: { deep: [{ a: 1 }, 2] }, empty: {} };
    const theirs = { ...base, files: ["dist", "docs"], scripts: { ...base.scripts, build: "b" }, empty: { x: { y: 1 } } };
    expect(mergeJson(json(base), mine, json(theirs))).toEqual({
      merged: mine
        .replace('["dist", "src"]', '["dist", "src", "docs"]')
        .replace('{text}\\"",\n', '{text}\\"",\n        "build": "b",\n')
        .replace('"empty": {}', '"empty": {\n        "x": {\n            "y": 1\n        }\n    }'),
      differences: [],
    });
    expect(mergeJson(json(base), mine, json(base))?.merged).toBe(mine);
    const commasFirst = '{ "name": "api"\n, "private": true\n}';
    expect(mergeJson(json({ name: "api" }), commasFirst, json({ name: "api" }))?.merged).toBe(commasFirst);
  });

  it("leaves one of two entries with the same name, the one that counts", () => {
    const mine = '{\n  "dependencies": {\n    "a": "1",\n    "b": "1",\n    "a": "2"\n  }\n}\n';
    const { merged } = mergeJson(json({ dependencies: { b: "1" } }), mine, json({ dependencies: { b: "2" } }))!;
    expect(merged).toBe(json({ dependencies: { b: "2", a: "2" } }));
  });

  it("is not possible with something that is not a JSON object", () => {
    for (const text of ["{ broken", "[]", "<<<<<<< current\n{}\n", ""]) expect(mergeJson("{}", text, '{"a":1}')).toBeNull();
  });
});
