import { describe, expect, test } from "bun:test";
import { createRequire } from "node:module";
import path from "node:path";

interface HtmlParser {
  fromHtml(input: string, options: { fragment: boolean }): unknown;
}

interface SimplePlist {
  parse(input: string): unknown;
  stringify(input: Record<string, unknown>): string;
}

describe("parser dependencies", () => {
  for (const directory of [".", "ui"]) {
    test(`${directory} parses malformed surrogate pairs without throwing`, () => {
      const load = createRequire(path.resolve(directory, "package.json"));
      const parser = load("hast-util-from-html") as HtmlParser;
      expect(parser.fromHtml("\udc00\udc00", { fragment: true })).toMatchObject({
        type: "root",
        children: [{ type: "text", value: "\udc00\udc00" }],
      });
      expect(parser.fromHtml("<p>hello</p>", { fragment: true })).toMatchObject({
        type: "root",
        children: [{ type: "element", tagName: "p" }],
      });
    });
  }

  test("mobile plist uses the patched release with a working consumer", () => {
    const load = createRequire(path.resolve("apps/mobile/package.json"));
    const version = load("plist/package.json") as { version: string };
    const plist = load("plist") as { parseBinary?: unknown };
    const simplePlist = load("simple-plist") as SimplePlist;
    const value = { CFBundleIdentifier: "com.example.app", enabled: true };
    expect(version.version).toBe("5.0.1");
    expect(plist.parseBinary).toBeTypeOf("function");
    expect(simplePlist.parse(simplePlist.stringify(value))).toEqual(value);
  });
});
