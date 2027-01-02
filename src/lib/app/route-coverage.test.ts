/**
 * Every page under /app has a row in docs/ux/route-coverage.csv saying what kind of page it is and how it was checked, so a new
 * one is laid out on purpose. It reads names only; what a page looks like is for the browser checks.
 *
 * Added a page? Give it a row: its pattern from docs/ux/layout-system.md ("Five kinds of page"), what it is built with, and the
 * test that opens it. Removed one? Take its row out.
 */
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";

const ROOT = "src/app/(product)/app";
const PATTERNS = ["Overview", "List or schedule", "Full record", "Full record (settings)", "Full record (editor)", "Conversation", "Guided task", "Redirect"];
const BUILT = ["Migrated", "Unchanged, with reason", "Redirect", "Retired", "Blocked", "New"];
const CHECKED = ["Passed", "Failed", "Untested", "Blocked"];

/** One line of the file into its fields; a field in quotes may hold commas. */
const fields = (line: string) => [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((match) => (match[1] !== undefined ? match[1].replaceAll('""', '"') : match[2]!));

it("every page under /app is classified, and every row is a page", () => {
  const [head, ...lines] = readFileSync("docs/ux/route-coverage.csv", "utf8").trim().split("\n").map(fields);
  const rows = lines.map((line) => Object.fromEntries(head!.map((name, index) => [name, line[index] ?? ""])));
  const pages = readdirSync(ROOT, { recursive: true, encoding: "utf8" })
    .filter((file) => path.basename(file) === "page.tsx")
    .map((file) => `${ROOT}/${file.split(path.sep).join("/")}`);
  const known = new Set(rows.map((row) => row.source_path));
  expect(pages.filter((page) => !known.has(page)), "pages with no row in docs/ux/route-coverage.csv (see the top of this file)").toEqual([]);
  expect([...known].filter((page) => !pages.includes(page!)), "rows for pages that are gone").toEqual([]);
  const wrong = rows.filter((row) => !PATTERNS.includes(row.pattern!) || !BUILT.includes(row.implementation!) || !CHECKED.includes(row.verification!));
  expect(wrong.map((row) => `${row.route}: ${row.pattern} / ${row.implementation} / ${row.verification}`), "rows with a pattern or a status that isn't one").toEqual([]);
});
