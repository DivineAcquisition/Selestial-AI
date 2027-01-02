/**
 * Every address written in the code opens a page. A button that leads to "page not found" passes every other check, so this
 * reads each file for in-app addresses and holds them against the pages there are (December 31, 2026: six didn't open, among
 * them the way to fix an ad launch and to let an agent do more).
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { forwardTo } from "./forward-to";

const ROOT = path.resolve(__dirname, "../../..");

function files(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "_generated" || name.startsWith(".")) continue;
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) files(full, out);
    else if (/\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)) out.push(full);
  }
  return out;
}

const escape = (text: string) => text.replace(/[.*+?^${}()|\\]/g, "\\$&");

/** The addresses the app directory serves, as patterns: "(groups)" are not in the address, "[id]" is any one part. */
function routePatterns(all: string[]): RegExp[] {
  const app = path.join(ROOT, "src/app");
  return all
    .filter((file) => file.startsWith(app) && /[/\\](page\.tsx|route\.ts)$/.test(file))
    .map((file) => path.relative(app, path.dirname(file)).split(path.sep).filter((part) => part && !/^\(.*\)$/.test(part)))
    .map((parts) => new RegExp(`^${parts.map((part) => (/^\[\[\.\.\./.test(part) ? "(/.*)?" : /^\[\.\.\./.test(part) ? "/.+" : /^\[/.test(part) ? "/[^/]+" : `/${escape(part)}`)).join("")}$`));
}

/** Addresses next.config.ts sends on. Its header rules also have a `source`, and aren't pages. */
function redirected(): RegExp[] {
  const config = readFileSync(path.join(ROOT, "next.config.ts"), "utf8");
  return [...config.matchAll(/source:\s*"([^"]+)",\s*destination/g)].map((match) => new RegExp(`^${match[1].replace(/\/:\w+\*/g, "(/.*)?").replace(/:\w+/g, "[^/]+")}$`));
}

/** In-app addresses in a file's text. A part filled in as it runs ("${agent}") counts as any one part. */
export function addressesIn(text: string): string[] {
  return [...text.matchAll(/["'`](\/(?:app|staff|sales|work|partners|releases)(?:\/(?:\$\{[^}]*\}|[^"'`\s?#)$])*)?)(?:[?#][^"'`]*)?["'`]/g)]
    // A name with something filled in right after it ("applicants${query}") is that name and its query.
    .map((match) => match[1].replace(/([\w-])\$\{[^}]*\}$/, "$1").replace(/\$\{[^}]*\}/g, "0").replace(/\/$/, ""))
    .filter((address) => address && !/[*:<>…|{}[\]]/.test(address));
}

/** Addresses written with a part decided as it runs, whose values are checked where they are made. */
const FILLED_IN = [
  /^\/app\/agents\/0$/, // An agent's own page: every agent has one (navigation.ts).
  /^\/app\/agents\/marketing\/0$/, // Campaigns or Results (convex/marketingExecution.ts).
  /^\/app\/agents\/retention\/0$/, // A case's page, one of Retention's own (lib/notify/compose.ts CASE_PAGE).
];

/** The beginnings of addresses, compared with where someone is (navigation-helpers.ts areaOfPath, isWorkPath). Nobody is sent to them. */
const BEGINNINGS = new Set(["/app/agents in src/lib/app/navigation-helpers.ts", "/app/recruiter-setup in src/lib/app/navigation-helpers.ts"]);

describe("in-app links", () => {
  const all = [...files(path.join(ROOT, "src")), ...files(path.join(ROOT, "convex"))];
  const known = [...routePatterns(all), ...redirected(), ...FILLED_IN];
  const opens = (address: string) => known.some((pattern) => pattern.test(address));

  it("notices an address that doesn't open", () => {
    expect(addressesIn('const a = "/app/clients"; const b = `/app/clientz?open=${id}`; const c = `/app/clients/${id}`;')).toEqual(["/app/clients", "/app/clientz", "/app/clients/0"]);
    expect([opens("/app/clients"), opens("/app/clients/0"), opens("/app/clientz"), opens("/app/settings/permissions")]).toEqual([true, true, false, false]);
  });

  it("every one opens a page", () => {
    const dead = all.flatMap((file) => addressesIn(readFileSync(file, "utf8")).filter((address) => !opens(address)).map((address) => `${address} in ${path.relative(ROOT, file)}`));
    expect([...new Set(dead)].filter((found) => !BEGINNINGS.has(found))).toEqual([]);
  });

  it("a page that moved keeps what the link named", () => {
    // "Open the visit" in an email is /app/schedule?open=job:…, and the schedule has moved.
    expect(forwardTo("/app/agents/dispatch/schedule", { open: "job:abc12345" })).toBe("/app/agents/dispatch/schedule?open=job%3Aabc12345");
    expect(forwardTo("/app/settings/billing?tab=usage#ai-features", { tab: "plan", from: ["a", "b"], none: undefined })).toBe("/app/settings/billing?tab=usage&from=a&from=b#ai-features");
    const drops = all.filter((file) => /src[/\\]app[/\\]\(product\)[/\\]app[/\\].*page\.tsx$/.test(file)).filter((file) => {
      const text = readFileSync(file, "utf8");
      return /\bredirect\(/.test(text) && !/searchParams|forward\(|params/.test(text);
    });
    expect(drops.map((file) => path.relative(ROOT, file))).toEqual([]);
  });
});
