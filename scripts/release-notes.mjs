#!/usr/bin/env node
/**
 * What shipped, for a person to turn into release notes (docs/releases/00-runbook.md). Reads this repository's history and
 * writes a private report. It uses no network and no key, sends nothing anywhere, and never touches the public changelog.
 *
 *   npm run release:notes                                        since the last reviewed release, or the last 7 days
 *   npm run release:notes -- --base <rev> --target <rev>         between two revisions
 *   npm run release:notes -- --since 2026-12-22 --until 2026-12-29
 *        --evidence <file>   what an operator saw in production (docs/releases/evidence.example.json)
 *        --out <file>        inside .release-notes/, which git ignores
 *
 *   npm run release:notes -- decide --item pr:552 --as hold --because "Flag is off in production"
 *   npm run release:notes -- decide --item pr:552 --as published --entry 2026-12-29-square
 *   npm run release:notes -- baseline --set <rev> --because "Production release checked by …"
 *
 * Drafting changes nothing that is kept: not the ledger (docs/releases/ledger.json), not the baseline. The same history,
 * ledger and evidence always give the same report, byte for byte. A merge, a passing test or a preview is never proof that
 * something is live, so without evidence every item is held.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = join(fileURLToPath(new URL(".", import.meta.url)), "..");
export const LEDGER = "docs/releases/ledger.json";
export const PRIVATE_DIR = ".release-notes";
const INSTRUCTION = "docs/releases/claude-instruction.md";

// ── What a change is, from the files it touched ──────────────────────────────────────────────────

const TEST = /\.test\.(ts|tsx|mjs)$|^tests\//;
const INTERNAL = /^(docs|\.github|scripts|films|videos|tutorials)\/|^[^/]+\.(md|json|mjs|ts|lock)$|^\.[a-z]/;
const STAFF = /^src\/components\/(hq|staff)\/|^src\/app\/\(product\)\/(staff|sales|releases)\/|^convex\/(lib\/)?(staff|growth|demo|releases?|release[A-Z]|acquisition|prospects?(\.|\/|Sync|Brief)|support(Desk|Metrics|Mail)|operations|testing|presenter|learningStaff|iclosed|ghlTracking|economics|platform(Economics|Metrics)|reliabilityOverview|signupAlerts|keyHealth)/;
const DEVELOPER = /^convex\/(lib\/)?developer|^src\/components\/developers\//;
const BACKEND = /^convex\//;
const STORED = /(^|\/)schema\.ts$/;
/** How this repository's commit messages name work nobody outside sees. */
const INTERNAL_WORDS = /^(test|tests|stress test|ci|build|docs?|refactor|chore|deploy|lint|types?)\b[^:]*:/i;
const STAFF_WORDS = /^(hq|staff|admin)\b[^:]*:/i;

export function kindOf(files, subjects) {
  const real = files.filter((file) => !TEST.test(file) && !INTERNAL.test(file));
  if (subjects.length && subjects.every((subject) => INTERNAL_WORDS.test(subject))) return { kind: "internal", why: "Tests, documentation or tooling, by its own title" };
  if (files.length && !real.length) return { kind: "internal", why: "Changes only tests, documentation or tooling" };
  if (subjects.length && subjects.every((subject) => STAFF_WORDS.test(subject))) return { kind: "staff", why: "For Selestial staff, by its own title" };
  if (real.length && real.every((file) => STAFF.test(file))) return { kind: "staff", why: "Changes only staff screens or Selestial’s own work" };
  if (real.length && real.every((file) => DEVELOPER.test(file) || STAFF.test(file))) return { kind: "developer", why: "Changes the Selestial API" };
  return { kind: "customer", why: "Changes something people using Selestial can meet" };
}

// ── History ──────────────────────────────────────────────────────────────────────────────────────

const PULL = /^Merge pull request #(\d+) from \S+?\/(\S+)/;
const SQUASHED = /\s\(#(\d+)\)$/;
const SYNC = /^Merge (remote-tracking )?branch /;
const plain = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const areaOf = (subject) => /^([A-Z][\w &,/-]{1,30}):\s/.exec(subject)?.[1] ?? "Other";

/** Every commit reachable from `from`, inside the given ones. */
function reach(from, byId, stop = new Set()) {
  const seen = new Set();
  const todo = [from];
  while (todo.length) {
    const id = todo.pop();
    if (seen.has(id) || stop.has(id) || !byId.has(id)) continue;
    seen.add(id);
    todo.push(...byId.get(id).parents);
  }
  return seen;
}

/**
 * Commits gathered into what a reader would call one change: a pull request's commits together, a commit with none by
 * itself. What was taken back inside the window is left out with what took it back. What came twice counts once.
 *
 * @param commits newest first: { id, parents, date, subject, body, files, settings? }
 */
export function group(commits) {
  const byId = new Map(commits.map((commit) => [commit.id, commit]));
  const oldestFirst = [...commits].reverse();
  const full = (short) => commits.find((commit) => commit.id.startsWith(short))?.id;

  const pullOf = new Map();
  const pulls = new Map();
  for (const commit of oldestFirst) {
    const merged = PULL.exec(commit.subject);
    const number = merged?.[1] ?? SQUASHED.exec(commit.subject)?.[1];
    if (!number) continue;
    const key = `pr:${number}`;
    const known = pulls.get(key);
    // The same pull request merged again is the same change.
    pulls.set(key, { branch: merged?.[2] ?? known?.branch ?? null, merges: [...(known?.merges ?? []), commit.id] });
    if (!merged) pullOf.set(commit.id, key);
    else for (const id of reach(commit.parents[1], byId, reach(commit.parents[0], byId))) if (!pullOf.has(id)) pullOf.set(id, key);
  }

  // What was taken back. A revert of a revert brings the first one back.
  const off = new Map();
  const undoes = new Map();
  const outside = [];
  for (const commit of oldestFirst) {
    if (!/^Revert\b/.test(commit.subject) && !/This reverts commit [0-9a-f]{7,40}/.test(commit.body)) continue;
    const target = full(/This reverts commit ([0-9a-f]{7,40})/.exec(commit.body)?.[1] ?? "none") ?? oldestFirst.find((row) => row.id !== commit.id && commit.subject === `Revert "${row.subject}"`)?.id;
    if (!target) {
      outside.push(commit.id);
      continue;
    }
    const before = undoes.get(target);
    const targets = before ?? (PULL.test(byId.get(target).subject) ? [...pullOf].filter(([, key]) => key === `pr:${PULL.exec(byId.get(target).subject)[1]}`).map(([id]) => id) : [target]);
    for (const id of targets) if (before) off.delete(id);
      else off.set(id, commit.id);
    undoes.set(commit.id, before ? [] : targets);
  }

  const groups = new Map();
  const seen = new Map();
  const repeats = [];
  for (const commit of oldestFirst) {
    if (commit.parents.length > 1 || SYNC.test(commit.subject) || undoes.has(commit.id)) continue;
    const key = pullOf.get(commit.id) ?? `commit:${commit.id.slice(0, 10)}`;
    const picked = full(/cherry picked from commit ([0-9a-f]{7,40})/.exec(commit.body)?.[1] ?? "none");
    const words = plain(commit.subject.replace(SQUASHED, ""));
    const twin = picked ?? seen.get(words);
    if (twin && twin !== commit.id) {
      repeats.push({ key, subject: commit.subject.replace(SQUASHED, ""), of: pullOf.get(twin) ?? `commit:${twin.slice(0, 10)}` });
      continue;
    }
    seen.set(words, commit.id);
    if (!groups.has(key)) groups.set(key, { key, branch: pulls.get(key)?.branch ?? null, merges: pulls.get(key)?.merges ?? [], commits: [] });
    groups.get(key).commits.push(commit);
  }

  const out = [];
  const reverted = [];
  for (const row of groups.values()) {
    const kept = row.commits.filter((commit) => !off.has(commit.id));
    if (!kept.length) {
      reverted.push({ key: row.key, subject: row.commits[0].subject.replace(SQUASHED, ""), by: off.get(row.commits[0].id) });
      continue;
    }
    const files = [...new Set(kept.flatMap((commit) => commit.files))].sort();
    const subjects = kept.map((commit) => commit.subject.replace(SQUASHED, ""));
    out.push({
      key: row.key,
      area: areaOf(subjects[0]),
      subjects,
      files,
      commits: kept.map((commit) => commit.id),
      merges: row.merges,
      date: [...kept.map((commit) => commit.date), ...row.merges.map((id) => byId.get(id).date)].sort().at(-1).slice(0, 10),
      settings: [...new Set(kept.flatMap((commit) => commit.settings ?? []))].sort(),
      partly: kept.length < row.commits.length,
      takesBack: kept.some((commit) => outside.includes(commit.id)),
      ...kindOf(files, subjects),
    });
  }
  // Newest first, and the same order every time.
  out.sort((a, b) => (a.date === b.date ? (a.key < b.key ? -1 : 1) : a.date < b.date ? 1 : -1));
  return { groups: out, reverted, repeats };
}

const COMMON = new Set("the a an and or of to in on for is are it its with your you from by at as that this can now not no be when who".split(" "));
const tokens = (text) => new Set(plain(text).split(" ").filter((word) => word.length > 2 && !COMMON.has(word)));

/** Published notes that may already say it. A guess by shared words, so it is always shown to a person and never acted on. */
export function possibleMatches(item, entries) {
  const mine = tokens(item.subjects.join(" "));
  return entries
    .map((entry) => {
      const theirs = tokens(`${entry.title} ${entry.body}`);
      const shared = [...mine].filter((word) => theirs.has(word)).length;
      return { id: entry.id, title: entry.title, score: mine.size ? shared / Math.min(mine.size, theirs.size) : 0, shared };
    })
    .filter((row) => row.shared >= 3 && row.score >= 0.4)
    .sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1))
    .slice(0, 2);
}

// ── Is it live? ──────────────────────────────────────────────────────────────────────────────────

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const realDay = (text) => DAY.test(text ?? "") && new Date(`${text}T00:00:00Z`).toISOString().slice(0, 10) === text;

/** What still has to be shown before this can be proposed as a public note. Empty means the operator showed all of it. */
export function missingProof(item, evidence, commits) {
  const byId = new Map(commits.map((commit) => [commit.id, commit]));
  const releases = (name) => (evidence?.[name] ?? []).filter((row) => !row.rolledBackOn);
  const inside = (name) =>
    releases(name).filter((row) => {
      const at = commits.find((commit) => commit.id.startsWith(row.sha))?.id;
      return at && [...item.commits].every((id) => reach(at, byId).has(id));
    });
  const own = evidence?.items?.[item.key];
  const missing = [];
  const taken = (evidence?.site ?? []).concat(evidence?.backend ?? []).filter((row) => row.rolledBackOn).length > 0;
  const needsSite = item.files.some((file) => !BACKEND.test(file) && !TEST.test(file) && !INTERNAL.test(file));
  const site = inside("site");
  const backend = inside("backend");
  if (needsSite && !site.length) missing.push(`a production release of the site that contains it${taken ? " and wasn’t rolled back" : ""}`);
  if (item.files.some((file) => BACKEND.test(file) && !TEST.test(file)) && !backend.length) missing.push(`a production release of the backend that contains it${taken ? " and wasn’t rolled back" : ""}`);
  if (item.settings.length && !own?.settingsChecked) missing.push(`that production has what it reads: ${item.settings.join(", ")}`);
  if (!own?.note) missing.push("that someone saw it working for a customer in production");
  if (!own?.audience) missing.push("who can use it: plan, role, and anything to connect or turn on first");
  if (!realDay(own?.availableOn)) missing.push("the day it became available to them");
  else {
    const first = [...(needsSite ? site : []), ...backend].map((row) => row.on).filter(realDay).sort().at(-1);
    if (first && own.availableOn < first) missing.push(`a date that fits: it says ${own.availableOn}, before the release that has it (${first})`);
  }
  if (own?.hold) missing.push(own.hold);
  return missing;
}

// ── The report ───────────────────────────────────────────────────────────────────────────────────

const cell = (text) => String(text).replace(/\|/g, "\\|").replace(/\s+/g, " ");
const slug = (text) => plain(text).split(" ").slice(0, 5).join("-");

export function build({ commits, entries, ledger, evidence, range, warnings = [], instruction = "" }) {
  const { groups, reverted, repeats } = group(commits);
  const decided = ledger?.items ?? {};
  const open = [];
  const left = [];
  for (const item of groups) {
    const before = decided[item.key];
    if (before?.decision === "published" || before?.decision === "skip") left.push({ key: item.key, subject: item.subjects[0], why: before.decision === "published" ? `Published as ${before.entry}` : `Decided: ${before.reason}` });
    else if (item.kind === "internal" || item.kind === "staff") left.push({ key: item.key, subject: item.subjects[0], why: item.why });
    else open.push({ ...item, matches: possibleMatches(item, entries), missing: missingProof(item, evidence, commits), heldBefore: before?.decision === "hold" ? before.reason : null, own: evidence?.items?.[item.key] ?? null });
  }
  for (const row of reverted) left.push({ key: row.key, subject: row.subject, why: `Taken back by ${row.by.slice(0, 10)}` });
  for (const row of repeats) left.push({ key: row.key, subject: row.subject, why: `The same change as ${row.of}` });
  const here = new Set(groups.map((item) => item.key));
  const earlier = Object.entries(decided)
    .filter(([key, row]) => row.decision === "hold" && !here.has(key))
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, row]) => ({ key, ...row }));
  const ready = open.filter((item) => !item.missing.length);
  const held = open.filter((item) => item.missing.length);
  return { ready, held, earlier, left, text: render({ ready, held, earlier, left, range, warnings, entries, commits, instruction }) };
}

function details(item) {
  return [
    `### ${item.key} · ${item.area}`,
    "",
    ...item.subjects.map((subject) => `- ${subject}`),
    "",
    `- Private references: ${[...new Set([...item.merges.slice(-1), ...item.commits])].map((id) => id.slice(0, 10)).join(", ")}${item.branch ? ` (branch ${item.branch})` : ""}`,
    `- Merged by ${item.date}. That is not the day it became available.`,
    `- For: ${item.kind === "developer" ? "developers" : "people using Selestial"}. ${item.why}.`,
    ...(item.settings.length ? [`- Reads these settings, new or changed here: ${item.settings.join(", ")}`] : []),
    ...(item.files.some((file) => STORED.test(file)) ? ["- Changes what is stored, so an older backend may not have it."] : []),
    ...(item.partly ? ["- Part of it was taken back. Describe only what is left."] : []),
    ...(item.takesBack ? ["- Takes back something from before this window. Check whether a published note needs a correction."] : []),
    ...item.matches.map((match) => `- May already be said by “${match.title}” (${match.id}). Uncertain: compare them.`),
    ...(item.heldBefore ? [`- Held before: ${item.heldBefore}`] : []),
    ...(item.missing.length ? ["- Still to show:", ...item.missing.map((row) => `  - ${row}`)] : [`- Evidence: ${item.own.note}`, `- Available on ${item.own.availableOn} to ${item.own.audience}`]),
    `- Files: ${item.files.filter((file) => !TEST.test(file)).slice(0, 8).join(", ") || "none"}${item.files.filter((file) => !TEST.test(file)).length > 8 ? ", and more" : ""}`,
    "",
  ];
}

function render({ ready, held, earlier, left, range, warnings, entries, commits, instruction }) {
  const lines = [
    "# Release notes: private draft",
    "",
    "For Selestial staff. It holds internal references and must not be published, pasted into public copy, or committed.",
    "",
    `- Window: ${range}`,
    `- ${commits.length} commits read. ${ready.length} ready to propose, ${held.length} held, ${earlier.length} held earlier, ${left.length} left out.`,
    `- Newest public note: ${entries.length ? `${[...entries].sort((a, b) => (a.date < b.date ? 1 : -1))[0].date}. Its date doesn’t say which releases were reviewed.` : "none"}`,
    ...warnings.map((warning) => `- **Check:** ${warning}`),
    "",
    "| Item | What changed (technical words) | Say it? | Still to show |",
    "| --- | --- | --- | --- |",
    ...[...ready, ...held].map((item) => `| ${item.key} | ${cell(item.subjects[0])}${item.subjects.length > 1 ? ` (+${item.subjects.length - 1})` : ""} | ${item.missing.length ? "Hold" : "Propose"} | ${cell(item.missing[0] ?? "Nothing")}${item.missing.length > 1 ? ` (+${item.missing.length - 1})` : ""} |`),
    "",
    "## Ready to propose",
    "",
    ...(ready.length ? ready.flatMap(details) : ["Nothing has all of its evidence. Nothing here may be announced yet.", ""]),
    ...(ready.length ? ["## Entries to write", "", "A frame for each, for convex/lib/docs/changelog.ts. Write the title and body for the person doing the work, then have them reviewed. Nothing adds them for you.", "", "```ts", ...ready.map((item) => `{ id: "${item.own.availableOn}-${slug(item.own.title ?? item.subjects[0].replace(/^[^:]+:\s*/, ""))}", date: "${item.own.availableOn}", audience: "${item.kind === "developer" ? "developers" : "product"}", category: "", area: "", title: "", body: "", links: [] },`), "```", ""] : []),
    "## Held",
    "",
    ...(held.length ? held.flatMap(details) : ["None.", ""]),
    "## Held earlier: look again",
    "",
    ...(earlier.length ? earlier.map((row) => `- ${row.key}: ${row.title ?? "no title kept"}. Held ${row.on}: ${row.reason}`) : ["None."]),
    "",
    "## Left out",
    "",
    ...(left.length ? left.map((row) => `- ${row.key}: ${row.subject}. ${row.why}.`) : ["None."]),
    "",
    ...(instruction ? ["---", "", instruction.trim(), ""] : []),
  ];
  return lines.join("\n");
}

// ── Reading git ──────────────────────────────────────────────────────────────────────────────────

const git = (cwd, ...args) => {
  const run = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
  if (run.status !== 0) throw new Error((run.stderr || `git ${args[0]} failed`).trim().split("\n")[0]);
  return run.stdout;
};

/** A revision as it was typed must look like one: nothing that starts with a dash can become an option. */
function revision(cwd, text) {
  if (!/^[A-Za-z0-9][\w./@^~{}-]*$/.test(text)) throw new Error(`“${text}” isn’t a revision.`);
  return git(cwd, "rev-parse", "--verify", "--end-of-options", `${text}^{commit}`).trim();
}

export function readHistory(cwd, { base, target = "HEAD", since, until }) {
  const to = revision(cwd, target);
  const window = base ? [`${revision(cwd, base)}..${to}`] : [`--since=${since}T00:00:00Z`, ...(until ? [`--until=${until}T23:59:59Z`] : []), to];
  const commits = git(cwd, "log", "--topo-order", "--format=%H%x1f%P%x1f%cI%x1f%s%x1f%b%x1e", ...window)
    .split("\x1e")
    .map((row) => row.replace(/^\n/, ""))
    .filter(Boolean)
    .map((row) => {
      const [id, parents, date, subject, body] = row.split("\x1f");
      return { id, parents: parents.split(" ").filter(Boolean), date: new Date(date).toISOString(), subject, body: body ?? "", files: [], settings: [] };
    });
  const byId = new Map(commits.map((commit) => [commit.id, commit]));
  for (const block of git(cwd, "log", "--no-merges", "--name-only", "--format=%x1e%H", ...window).split("\x1e").filter(Boolean)) {
    const [id, ...files] = block.split("\n").filter(Boolean);
    if (byId.has(id)) byId.get(id).files = files;
  }
  // Settings a change starts to read: it can be merged and deployed and still do nothing until they are set.
  for (const block of git(cwd, "log", "--no-merges", "-p", "-U0", "-Gprocess\\.env\\.", "--format=%x1e%H", ...window, "--", "convex", "src", ":(exclude)*.test.ts", ":(exclude)*.test.tsx").split("\x1e").filter(Boolean)) {
    const id = block.slice(0, 40);
    if (byId.has(id)) byId.get(id).settings = [...new Set([...block.matchAll(/^\+.*?process\.env\.([A-Z][A-Z0-9_]+)/gm)].map((match) => match[1]))];
  }
  const warnings = [];
  if (git(cwd, "rev-parse", "--is-shallow-repository").trim() === "true") {
    const ends = new Set(readFileSync(resolve(cwd, git(cwd, "rev-parse", "--git-path", "shallow").trim()), "utf8").split("\n").filter(Boolean));
    if (commits.some((commit) => ends.has(commit.id))) warnings.push("This checkout’s history is cut short inside the window, so older changes are missing and some may be listed under the wrong item. Run git fetch --unshallow, then draft again.");
  }
  return { commits, target: to, warnings };
}

async function publishedEntries() {
  const { createJiti } = await import("jiti");
  const { CHANGELOG } = await createJiti(import.meta.url).import(pathToFileURL(join(ROOT, "convex/lib/docs/changelog.ts")).href);
  return CHANGELOG;
}

export function readLedger(file) {
  if (!existsSync(file)) return { version: 1, baseline: null, items: {} };
  const ledger = JSON.parse(readFileSync(file, "utf8"));
  if (ledger.version !== 1 || typeof ledger.items !== "object") throw new Error(`${file} isn’t a release ledger this command knows.`);
  return ledger;
}
const writeLedger = (file, ledger) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `${JSON.stringify({ version: 1, baseline: ledger.baseline, items: Object.fromEntries(Object.entries(ledger.items).sort(([a], [b]) => (a < b ? -1 : 1))) }, null, 2)}\n`);
};

/** Reports hold internal references, so they go in the ignored folder and nowhere else. */
export function privatePath(cwd, out) {
  const file = resolve(cwd, out);
  const inside = relative(join(cwd, PRIVATE_DIR), file);
  if (!inside || inside.startsWith("..") || resolve(inside) === inside) throw new Error(`A draft goes inside ${PRIVATE_DIR}/, which git ignores.`);
  return file;
}

export function decide(ledger, { item, as, because, entry, title, on }) {
  if (!/^(pr:\d+|commit:[0-9a-f]{10})$/.test(item ?? "")) throw new Error("Name the item as the report does: --item pr:552");
  if (!["hold", "published", "skip"].includes(as)) throw new Error("Say --as hold, --as published or --as skip");
  if (as === "published" && !entry) throw new Error("Name the published note: --entry <its id>");
  if (as !== "published" && !because?.trim()) throw new Error("Say why: --because \"…\"");
  if (!realDay(on)) throw new Error("--on needs a day, YYYY-MM-DD");
  return { ...ledger, items: { ...ledger.items, [item]: { decision: as, ...(entry ? { entry } : {}), ...(because ? { reason: because.trim() } : {}), ...(title ? { title } : ledger.items[item]?.title ? { title: ledger.items[item].title } : {}), on } } };
}

function options(argv) {
  const out = {};
  for (let at = 0; at < argv.length; at += 1) {
    const name = /^--([a-z]+)$/.exec(argv[at])?.[1];
    if (!name || argv[at + 1] === undefined) throw new Error(`I don’t understand “${argv[at]}”.`);
    out[name] = argv[(at += 1)];
  }
  return out;
}

export async function main(argv, { cwd = ROOT, now = Date.now(), entries, log = console.log } = {}) {
  const command = argv[0] && !argv[0].startsWith("--") ? argv[0] : "draft";
  const opts = options(argv[0] === command ? argv.slice(1) : argv);
  const today = new Date(now).toISOString().slice(0, 10);
  const ledgerFile = join(cwd, LEDGER);
  const ledger = readLedger(ledgerFile);

  if (command === "decide") {
    const known = entries ?? (await publishedEntries());
    if (opts.as === "published" && opts.entry && !known.some((entry) => entry.id === opts.entry)) throw new Error(`No public note is called ${opts.entry}. Publish it with a reviewed release first.`);
    writeLedger(ledgerFile, decide(ledger, { on: today, ...opts }));
    log(`Kept: ${opts.item} is ${opts.as}. Commit ${LEDGER} with your review.`);
    return;
  }
  if (command === "baseline") {
    if (!opts.set || !opts.because?.trim()) throw new Error("Say which production release was reviewed, and how you know: baseline --set <rev> --because \"…\"");
    writeLedger(ledgerFile, { ...ledger, baseline: { rev: revision(cwd, opts.set), on: today, because: opts.because.trim() } });
    log(`The next draft starts after ${opts.set}. Commit ${LEDGER} with your review.`);
    return;
  }
  if (command !== "draft") throw new Error(`There is no “${command}”. Use draft, decide or baseline.`);

  if ((opts.base || opts.target) && (opts.since || opts.until)) throw new Error("Give two revisions or a range of dates, not both.");
  for (const name of ["since", "until"]) if (opts[name] && !realDay(opts[name])) throw new Error(`--${name} needs a day, YYYY-MM-DD`);
  const warnings = [];
  const span = { base: opts.base, target: opts.target, since: opts.since, until: opts.until };
  if (!opts.base && !opts.since) {
    if (ledger.baseline && !opts.until) span.base = ledger.baseline.rev;
    else {
      span.since = new Date(Date.parse(opts.until ?? today) - 7 * 86_400_000).toISOString().slice(0, 10);
      warnings.push(`No reviewed release is on record, so this is only the last 7 days, from ${span.since}. Anything older hasn’t been looked at. Record one with the baseline command.`);
    }
  }
  const history = readHistory(cwd, span);
  const evidence = opts.evidence ? JSON.parse(readFileSync(resolve(cwd, opts.evidence), "utf8")) : null;
  if (!evidence) warnings.push("No production evidence was given, so everything is held.");
  const range = span.base ? `${span.base} to ${history.target.slice(0, 10)}` : `${span.since} to ${span.until ?? history.target.slice(0, 10)}`;
  const file = privatePath(cwd, opts.out ?? join(PRIVATE_DIR, "drafts", `${range.replace(/[^\w.-]+/g, "-").slice(0, 80)}.md`));
  const report = build({ commits: history.commits, entries: entries ?? (await publishedEntries()), ledger, evidence, range, warnings: [...warnings, ...history.warnings], instruction: existsSync(join(cwd, INSTRUCTION)) ? readFileSync(join(cwd, INSTRUCTION), "utf8") : "" });
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, report.text);
  log(`${relative(cwd, file)}: ${report.ready.length} ready to propose, ${report.held.length + report.earlier.length} held, ${report.left.length} left out. Private: don’t publish or commit it.`);
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
