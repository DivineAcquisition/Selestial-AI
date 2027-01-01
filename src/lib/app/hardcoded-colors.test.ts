/**
 * No new hardcoded colors in the app. A color written as "#6838ef" can't follow the theme, and is how one app came to
 * have several looks. Use a token: `bg-card`, `text-strong`, `border-border`, `bg-primary` and the rest in
 * src/app/globals.css and src/app/violet-glass.css.
 *
 * The app already had some when this began. hardcoded-colors.json says how many each file may keep: a file can't gain any,
 * and a file that isn't listed can't have one. After taking some out, lower the numbers:
 *
 *   FEWER_COLORS=1 npx vitest run src/lib/app/hardcoded-colors.test.ts
 *
 * That never raises a number. A picture that needs its own colors is added to the list by hand, where a reviewer sees it.
 */
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { expect, it } from "vitest";

const LIST = "src/lib/app/hardcoded-colors.json";
/** Six or eight digits, or three or four with a letter or as CSS writes black and grey. "#0000" is no color at all, used in masks. */
const COLOR = /(?<![\w&/])#(?!0000\b)(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b/gi;
const colorsIn = (source: string) => source.match(COLOR)?.length ?? 0;

it("knows a color from what only looks like one", () => {
  expect(colorsIn('className="bg-[#6838ef] text-[#fff]/80" fill="#21CE99FF"')).toBe(3);
  expect(colorsIn('shadow-[0_0_#0000] href="/app#add" &#8217; "#abcdefg" see #thread')).toBe(0);
});

it("no file in the app has more hardcoded colors than it had", () => {
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "src/app/(product)/app", "src/components/app", "src/components/ui", "src/lib/app"], { encoding: "utf8" })
    .split("\n")
    .filter((file) => /\.(tsx?|css)$/.test(file) && !/\.test\.tsx?$/.test(file));
  expect(files.length).toBeGreaterThan(500);
  const allowed = JSON.parse(readFileSync(LIST, "utf8")) as Record<string, number>;
  const found = Object.fromEntries(files.flatMap((file) => [[file, colorsIn(readFileSync(file, "utf8"))] as const]).filter(([, count]) => count > 0));
  if (process.env.FEWER_COLORS) {
    const fewer = Object.entries(allowed).flatMap(([file, count]) => (found[file] ? [[file, Math.min(count, found[file])]] : []));
    writeFileSync(LIST, `${JSON.stringify(Object.fromEntries(fewer), null, 2)}\n`);
  }
  const more = Object.entries(found).filter(([file, count]) => count > (allowed[file] ?? 0)).map(([file, count]) => `${file}: ${count}, may have ${allowed[file] ?? 0}`);
  expect(more, "Use a color token instead of a new #hex (see the top of hardcoded-colors.test.ts)").toEqual([]);
});
