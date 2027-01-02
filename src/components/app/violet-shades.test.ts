/**
 * In the workspace the violet scale runs from its dark end: brand-950 is the pale background and brand-300 the violet that
 * reads on it, in both themes (src/app/globals.css). A chip written the usual way round, bg-brand-50 with text-brand-700,
 * was violet on near-black in the light theme and lavender on lavender in the dark one (Live Jobs, Knowledge).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = join(process.cwd(), "src/components/app");
const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(dir, entry.name)) : entry.name.endsWith(".tsx") && !entry.name.includes(".test.") ? [join(dir, entry.name)] : []));

describe("violet words on a violet background", () => {
  it("never pairs the scale's dark end with violet text", () => {
    const bad = files(ROOT).flatMap((file) =>
      readFileSync(file, "utf8")
        .split("\n")
        .flatMap((line, index) => ((line.match(/"[^"]*"|`[^`]*`/g) ?? []).some((classes) => /(?<![\w-])(?:[a-z-]+:)*bg-brand-(?:50|100|200)(?![\d])/.test(classes) && /text-brand-(?:300|600|700|800)(?!\d)/.test(classes)) ? [`${file.slice(ROOT.length + 1)}:${index + 1}`] : [])),
    );
    expect(bad, "use bg-brand-950 with text-brand-300").toEqual([]);
  });
});
