#!/usr/bin/env node
/**
 * Every surface somebody or something can reach, counted from the code, and whether a test names it
 * (docs/reliability/44-stress-pass.md). It answers "how much is there, and what has no test at all", not "does it work":
 * a test that names a function may check very little, and one that reaches it through a page or a sweep may not name it.
 *
 *   node scripts/surface-inventory.mjs             the summary
 *   node scripts/surface-inventory.mjs --untested  the public functions and pages no test names
 *   node scripts/surface-inventory.mjs --json      everything
 */
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";

const HELPERS = /^(?:literals|v|new|defineTable|cronJobs)$/;
/** What a function's builder says about who may call it. Anything not listed here that is public shows as "other". */
const CALLERS = [
  [/^internal(?:Query|Mutation|Action)$/, "internal"],
  [/^staff/, "staff"],
  [/^(?:presenter|internalEnv|internalProbe)/, "presenter and internal tools"],
  [/^(?:booking|salesLink|link|pay|statement|invite|portal|cleaner|applicant|public|server)(?:Query|Mutation|Action)$/, "links and public pages"],
  [/^signedIn/, "signed in"],
  [/(?:Query|Mutation|Action)$/, "company members"],
  [/Route$|Webhook$|Callback$|Challenge$|Request$|Unsubscribe$/, "http"],
];
const callerOf = (builder) => CALLERS.find(([pattern]) => pattern.test(builder))?.[1] ?? null;

/** The Convex functions a file exports: { module, name, builder, caller }. */
export function functionsIn(file, source) {
  const name = file.replace(/^convex\//, "").replace(/\.ts$/, "").split("/").join(".");
  const found = [];
  for (const match of source.matchAll(/^export const ([A-Za-z0-9_]+)(?::[^=\n]+)? = ([A-Za-z0-9_.]+)(?:<[^(\n]*>)?\(/gm)) {
    const builder = match[2].split(".").pop();
    if (HELPERS.test(builder)) continue;
    const caller = callerOf(builder);
    if (caller) found.push({ module: name, name: match[1], builder, caller });
  }
  return found;
}

/** The address a Next.js page answers at: route groups drop out, "[id]" stays. */
export function addressOf(file) {
  const parts = file.replace(/^src\/app\//, "").split("/").slice(0, -1).filter((part) => !/^\(.*\)$/.test(part) && !part.startsWith("@"));
  return `/${parts.join("/")}`;
}

/**
 * What the tests' text names, read once: functions by their generated reference ("api.jobs.create") or by the "jobs:create"
 * the browser bridge uses, and every address written in quotes.
 */
export function namedIn(text) {
  const functions = new Set();
  for (const match of text.matchAll(/\b(?:api|internal)((?:\s*\.\s*[A-Za-z0-9_]+)+)/g)) {
    const parts = match[1].split(".").map((part) => part.trim()).filter(Boolean);
    for (let end = 2; end <= parts.length; end += 1) functions.add(parts.slice(0, end).join("."));
  }
  for (const match of text.matchAll(/\b([A-Za-z0-9_/]+):([A-Za-z0-9_]+)\b/g)) functions.add(`${match[1].split("/").join(".")}.${match[2]}`);
  const addresses = new Set();
  for (const match of text.matchAll(/["'`}*](\/[^"'`\s]*)/g)) addresses.add(match[1].split(/[?#]/)[0].replace(/\$\{[^}]*\}?/g, "X").replace(/\/$/, "") || "/");
  return { functions, addresses: [...addresses].join("\n") };
}

/** Whether a test opens the page: its address, with any value in place of each "[id]". */
export function opensPage(named, address) {
  const pattern = address.split("/").map((part) => (part.startsWith("[") ? "[^/\\n]+" : part.replace(/[.*+?^${}()|\\]/g, "\\$&"))).join("/");
  return new RegExp(`^${pattern}$`, "m").test(named.addresses);
}

export function inventory(read, files) {
  const isTest = (file) => /\.test\.(?:tsx?|mjs)$/.test(file) || file.startsWith("tests/");
  const code = (file) => /\.(?:tsx?|mjs)$/.test(file);
  const tests = files.filter((file) => isTest(file) && code(file));
  const text = tests.map(read).join("\n");
  const named = namedIn(text);
  const names = (fn) => named.functions.has(`${fn.module}.${fn.name}`);
  const backend = files.filter((file) => file.startsWith("convex/") && file.endsWith(".ts") && !isTest(file) && !file.startsWith("convex/_generated/") && !file.startsWith("convex/lib/"));
  const functions = backend.flatMap((file) => functionsIn(file, read(file))).filter((fn) => fn.caller !== "http").map((fn) => ({ ...fn, named: names(fn) }));
  const pages = files.filter((file) => /^src\/app\/.*page\.tsx$/.test(file)).map((file) => ({ file, address: addressOf(file) })).map((page) => ({ ...page, named: opensPage(named, page.address) || text.includes(page.file.replace(/^src\//, "").replace(/\.tsx$/, "")) }));
  const http = [...read("convex/http.ts").matchAll(/path(?:Prefix)?:\s*("[^"]+"|[A-Z_]+)/g)].map((match) => match[1].replaceAll('"', ""));
  const crons = [...read("convex/crons.ts").matchAll(/^crons\.(?:interval|daily|weekly|hourly|monthly|cron)\([\s\S]*?internal\.([A-Za-z0-9_.]+)/gm)].map((match) => match[1]).map((address) => {
    const parts = address.split(".");
    const fn = { module: parts.slice(0, -1).join("."), name: parts.at(-1) };
    return { address, named: names(fn) };
  });
  const routes = files.filter((file) => /^src\/app\/.*route\.tsx?$/.test(file)).map((file) => ({ file, address: addressOf(file), named: opensPage(named, addressOf(file)) || text.includes(file.replace(/^src\//, "").replace(/\.tsx?$/, "")) }));
  return { tests: tests.length, functions, pages, routes, http: [...new Set(http)], crons };
}

const isMain = import.meta.url === `file://${process.argv[1]}`;
if (isMain) {
  const files = execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\n").filter(Boolean);
  const cache = new Map();
  const read = (file) => {
    if (!cache.has(file)) cache.set(file, readFileSync(path.resolve(file), "utf8"));
    return cache.get(file);
  };
  const found = inventory(read, files);
  if (process.argv.includes("--json")) console.log(JSON.stringify(found, null, 2));
  else {
    const line = (label, rows) => console.log(`| ${label} | ${rows.length} | ${rows.filter((row) => row.named).length} | ${rows.filter((row) => !row.named).length} |`);
    console.log("| Surface | Total | Named by a test | Not named |\n|---|---|---|---|");
    const callers = [...new Set(found.functions.map((fn) => fn.caller))].sort();
    for (const caller of callers) line(`Backend functions: ${caller}`, found.functions.filter((fn) => fn.caller === caller));
    line("Pages", found.pages);
    line("Site server routes", found.routes);
    line("Scheduled jobs", found.crons);
    console.log(`\nWebhook, sign-in-return and file addresses on the backend: ${found.http.length}. Test files read: ${found.tests}.`);
    if (process.argv.includes("--untested")) {
      const by = new Map();
      for (const fn of found.functions.filter((row) => !row.named && row.caller !== "internal")) by.set(fn.module, [...(by.get(fn.module) ?? []), fn.name]);
      console.log("\nPublic functions no test names:");
      for (const [module, names] of [...by].sort((a, b) => b[1].length - a[1].length)) console.log(`- ${module} (${names.length}): ${names.join(", ")}`);
      console.log(`\nPages no test names:\n${found.pages.filter((page) => !page.named).map((page) => `- ${page.address}`).join("\n")}`);
      console.log(`\nScheduled jobs no test names:\n${found.crons.filter((cron) => !cron.named).map((cron) => `- ${cron.address}`).join("\n")}`);
    }
  }
}
