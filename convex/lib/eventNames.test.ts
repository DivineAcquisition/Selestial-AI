/**
 * @vitest-environment node
 *
 * Every event the product records has words for the company's activity: what was done, to what. A new kind of record fails here
 * until it is named, because "made a change" tells an Owner checking who did what nothing.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";

import { nameOf } from "./eventNames";

/** Kept for Selestial's own staff and partners; no company's activity shows them. */
const NOT_A_COMPANYS = /^(founding_program|growth|partner|partners|platform|prospect|release|staff|support_email|economics|status|internal|waitlist_offer)\./;

/** Worded one by one in eventWords.ts. */
const WORDED = /^(mcp|learning|webhook)\./;

const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? (entry.name === "_generated" ? [] : files(join(dir, entry.name))) : entry.name.endsWith(".ts") && !entry.name.includes(".test.") ? [join(dir, entry.name)] : []));
function recorded(): string[] {
  const types = new Set<string>();
  for (const file of files(join(process.cwd(), "convex"))) {
    const source = readFileSync(file, "utf8");
    for (const match of source.matchAll(/recordEvent\(/g)) {
      const type = /type: ((?:"[^"]+"|`[^`]+`|[^,{}])+)/.exec(source.slice(match.index, match.index + 600))?.[1] ?? "";
      for (const found of type.matchAll(/"([a-z_]+\.[a-z_.]+)"/g)) types.add(found[1]);
    }
  }
  return [...types].sort();
}

it("names everything a company's activity can show", () => {
  const types = recorded();
  expect(types.length).toBeGreaterThan(800);
  expect(types.filter((type) => !NOT_A_COMPANYS.test(type) && !WORDED.test(type) && nameOf(type) === null)).toEqual([]);
});

it("reads as a sentence after a name, with nothing from the code in it", () => {
  for (const type of recorded()) {
    const words = nameOf(type);
    if (words) expect(words, type).toMatch(/^[a-z][^_{}]*[^.]$/);
  }
  expect([nameOf("invoice.issued"), nameOf("payment.recorded"), nameOf("message.sent"), nameOf("cleaner.pay_changed"), nameOf("agreement.google_doc_exported")]).toEqual(["issued an invoice", "recorded a payment", "sent a message", "changed a cleaner's pay", "updated an agreement"]);
});
