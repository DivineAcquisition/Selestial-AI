/**
 * The release notes draft (scripts/release-notes.mjs), on made-up history. The last part runs the real command in a
 * throwaway repository, with no network and no key.
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { build, decide, group, kindOf, LEDGER, main, missingProof, possibleMatches, privatePath, readLedger } from "./release-notes.mjs";

const id = (n) => String(n).padStart(2, "0").repeat(20);
let clock = 0;
const commit = (n, subject, extra = {}) => ({ id: id(n), parents: [], date: `2030-01-0${1 + (clock++ % 7)}T10:00:00.000Z`, subject, body: "", files: ["src/components/app/thing.tsx"], settings: [], ...extra });
const merge = (n, pull, main, branch, extra = {}) => commit(n, `Merge pull request #${pull} from org/branch-${pull}`, { parents: [id(main), id(branch)], files: [], ...extra });
const newestFirst = (...oldestFirst) => oldestFirst.reverse();
const draft = (commits, extra = {}) => build({ commits, entries: [], ledger: { items: {} }, evidence: null, range: "a to b", ...extra });

beforeEach(() => {
  clock = 0;
});

describe("what counts as one change", () => {
  it("gathers a pull request's commits, and keeps a commit with none by itself", () => {
    const { groups } = group(newestFirst(commit(1, "Booking: base"), commit(2, "Booking: one", { parents: [id(1)] }), commit(3, "Booking: two", { parents: [id(2)] }), merge(4, 101, 1, 3)));
    expect(groups.map((row) => [row.key, row.subjects])).toEqual(expect.arrayContaining([["pr:101", ["Booking: one", "Booking: two"]], [`commit:${id(1).slice(0, 10)}`, ["Booking: base"]]]));
  });

  it("counts a pull request merged twice, a squashed one, and a cherry-pick once each", () => {
    const { groups, repeats } = group(
      newestFirst(
        commit(1, "Base"),
        commit(2, "Dispatch: a", { parents: [id(1)] }),
        merge(3, 101, 1, 2),
        commit(4, "Dispatch: b", { parents: [id(2)] }),
        merge(5, 101, 3, 4),
        commit(6, "Care: c (#102)", { parents: [id(5)] }),
        commit(7, "Care: c, for the release branch", { parents: [id(6)], body: `(cherry picked from commit ${id(6)})` }),
      ),
    );
    expect(groups.filter((row) => row.key === "pr:101")).toHaveLength(1);
    expect(groups.find((row) => row.key === "pr:101").subjects).toEqual(["Dispatch: a", "Dispatch: b"]);
    expect(groups.find((row) => row.key === "pr:102").subjects).toEqual(["Care: c"]);
    expect(repeats).toEqual([expect.objectContaining({ of: "pr:102" })]);
  });

  it("leaves out what was taken back, brings back what was put back, and flags what came from before", () => {
    const back = (n, what, of) => commit(n, `Revert "${what}"`, { body: `This reverts commit ${id(of)}.` });
    expect(group(newestFirst(commit(1, "Sales: x"), back(2, "Sales: x", 1)))).toMatchObject({ groups: [], reverted: [{ subject: "Sales: x" }] });
    expect(group(newestFirst(commit(1, "Sales: x"), back(2, "Sales: x", 1), back(3, 'Revert "Sales: x"', 2))).groups.map((row) => row.subjects[0])).toEqual(["Sales: x"]);
    // A whole pull request, taken back by its merge.
    expect(group(newestFirst(commit(1, "Base"), commit(2, "Sales: y", { parents: [id(1)] }), merge(3, 101, 1, 2), back(4, "Merge pull request #101 from org/branch-101", 3))).groups.map((row) => row.key)).toEqual([`commit:${id(1).slice(0, 10)}`]);
    const [old] = group(newestFirst(back(9, "Something older", 77))).groups;
    expect(old.takesBack).toBe(true);
  });

  it("tells customers' changes from staff's, developers' and tests", () => {
    expect(kindOf(["src/components/app/x.tsx", "convex/x.test.ts"], ["Booking: x"]).kind).toBe("customer");
    expect(kindOf(["src/components/hq/x.tsx", "convex/growth.ts"], ["Booked calls"]).kind).toBe("staff");
    expect(kindOf(["src/components/app/x.tsx"], ["HQ revenue: y"]).kind).toBe("staff");
    expect(kindOf(["convex/lib/developer/contract.ts"], ["API: z"]).kind).toBe("developer");
    expect(kindOf(["convex/x.test.ts", "docs/a.md"], ["Booking: more cases"]).kind).toBe("internal");
    expect(kindOf(["convex/dispatch.ts"], ["Stress test: finds a slot"]).kind).toBe("internal");
  });
});

describe("proof", () => {
  const commits = newestFirst(commit(1, "Base"), commit(2, "Booking: b", { parents: [id(1)], files: ["convex/bookingPublic.ts", "src/components/booking/x.tsx"] }), merge(3, 101, 1, 2), commit(4, "Later", { parents: [id(3)] }));
  const item = () => group(commits).groups.find((row) => row.key === "pr:101");
  const own = { availableOn: "2030-01-09", audience: "everyone", note: "Used it in production" };
  const all = { site: [{ sha: id(4), on: "2030-01-08" }], backend: [{ sha: id(3), on: "2030-01-09" }], items: { "pr:101": own } };

  it("a merge alone proves nothing", () => {
    expect(missingProof(item(), null, commits)).toHaveLength(5);
    expect(draft(commits)).toMatchObject({ ready: [] });
    expect(draft(commits).text).toContain("Nothing here may be announced yet");
  });

  it("needs the site, the backend, a person who saw it, who has it, and a day that fits", () => {
    expect(missingProof(item(), all, commits)).toEqual([]);
    expect(missingProof(item(), { ...all, backend: [] }, commits)[0]).toMatch(/backend/);
    // Released before it was merged: that release doesn't have it.
    expect(missingProof(item(), { ...all, backend: [{ sha: id(1), on: "2030-01-09" }] }, commits)[0]).toMatch(/backend/);
    expect(missingProof(item(), { ...all, site: [{ sha: id(4), on: "2030-01-08", rolledBackOn: "2030-01-08" }] }, commits)[0]).toMatch(/wasn’t rolled back/);
    expect(missingProof(item(), { ...all, items: { "pr:101": { ...own, availableOn: "2030-01-08" } } }, commits)[0]).toMatch(/before the release/);
    expect(missingProof(item(), { ...all, items: { "pr:101": { ...own, availableOn: "2030-02-30" } } }, commits)[0]).toMatch(/the day/);
    expect(missingProof(item(), { ...all, items: { "pr:101": { ...own, hold: "Pilot companies first" } } }, commits)).toEqual(["Pilot companies first"]);
  });

  it("asks about a setting the change starts to read, which can keep a deployed change off", () => {
    const flagged = commits.map((row) => (row.id === id(2) ? { ...row, settings: ["NEW_THING"] } : row));
    const one = group(flagged).groups.find((row) => row.key === "pr:101");
    expect(missingProof(one, all, flagged)).toEqual(["that production has what it reads: NEW_THING"]);
    expect(missingProof(one, { ...all, items: { "pr:101": { ...own, settingsChecked: true } } }, flagged)).toEqual([]);
  });
});

describe("what was decided before", () => {
  const commits = [commit(2, "Booking: b (#101)"), commit(1, "Care: a (#100)")];

  it("shows held items again, in and out of the window, and leaves out what is published or skipped", () => {
    const held = { decision: "hold", reason: "Flag is off", on: "2030-01-01" };
    const report = draft(commits, { ledger: { items: { "pr:101": held, "pr:44": { ...held, title: "An old one" }, "pr:100": { decision: "published", entry: "2030-01-01-care", on: "2030-01-02" } } } });
    expect(report.held.map((row) => [row.key, row.heldBefore])).toEqual([["pr:101", "Flag is off"]]);
    expect(report.earlier.map((row) => row.key)).toEqual(["pr:44"]);
    expect(report.left).toEqual([expect.objectContaining({ key: "pr:100", why: "Published as 2030-01-01-care" })]);
  });

  it("flags a note that may already say it, without deciding", () => {
    const entries = [{ id: "sq", date: "2030-01-01", title: "Book another visit after paying with Square", body: "Start a fresh booking after a Square payment." }, { id: "other", date: "2030-01-01", title: "Marketing is released", body: "Drafts campaigns." }];
    const item = group([commit(1, "Booking: another visit starts fresh after a Square payment (#101)")]).groups[0];
    expect(possibleMatches(item, entries).map((row) => row.id)).toEqual(["sq"]);
    const report = draft([commit(1, "Booking: another visit starts fresh after a Square payment (#101)")], { entries });
    expect(report.held).toHaveLength(1);
    expect(report.text).toContain("Uncertain: compare them");
  });

  it("needs a reason, a real item and a real note", () => {
    const ledger = { version: 1, baseline: null, items: {} };
    expect(() => decide(ledger, { item: "552", as: "hold", because: "x", on: "2030-01-01" })).toThrow(/pr:552/);
    expect(() => decide(ledger, { item: "pr:552", as: "hold", on: "2030-01-01" })).toThrow(/why/);
    expect(() => decide(ledger, { item: "pr:552", as: "published", on: "2030-01-01" })).toThrow(/published note/);
    expect(decide(ledger, { item: "pr:552", as: "hold", because: "Off", on: "2030-01-01" }).items["pr:552"]).toEqual({ decision: "hold", reason: "Off", on: "2030-01-01" });
  });
});

describe("the command, in a repository of its own", () => {
  let cwd;
  const git = (...args) => {
    const run = spawnSync("git", ["-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd, encoding: "utf8", env: { ...process.env, GIT_AUTHOR_DATE: "2030-01-05T10:00:00Z", GIT_COMMITTER_DATE: "2030-01-05T10:00:00Z" } });
    if (run.status !== 0) throw new Error(run.stderr);
    return run.stdout.trim();
  };
  const write = (path, text) => {
    mkdirSync(dirname(join(cwd, path)), { recursive: true });
    writeFileSync(join(cwd, path), text);
  };
  const save = (path, text, message) => {
    write(path, text);
    git("add", "-A");
    git("commit", "-qm", message);
    return git("rev-parse", "HEAD");
  };
  const entries = [{ id: "2030-01-01-old", date: "2030-01-01", audience: "product", title: "An older note", body: "Words.", links: [] }];
  const now = Date.parse("2030-01-06T12:00:00Z");
  const run = (...argv) => main(argv, { cwd, entries, now, log: () => undefined });
  const CHANGELOG = "convex/lib/docs/changelog.ts";

  beforeEach(() => {
    cwd = mkdtempSync(join(tmpdir(), "release-notes-"));
    git("init", "-q", "-b", "main");
    save(".gitignore", ".release-notes/\n", "Start");
    save(CHANGELOG, "export const CHANGELOG = [];\n", "Docs: a changelog");
  });
  afterEach(() => rmSync(cwd, { recursive: true, force: true }));

  it("writes the same private report twice, in the ignored folder, and touches nothing else", async () => {
    const base = git("rev-parse", "HEAD");
    git("checkout", "-qb", "feature");
    save("src/components/app/x.tsx", "one", "Booking: another visit starts fresh");
    save("convex/thing.ts", "export const on = process.env.NEW_THING;", "Booking: behind a setting");
    git("checkout", "-q", "main");
    git("merge", "-q", "--no-ff", "-m", "Merge pull request #101 from org/feature", "feature");
    const report = await run("--base", base, "--target", "HEAD");
    expect(report.held.map((row) => [row.key, row.settings])).toEqual([["pr:101", ["NEW_THING"]]]);
    const file = join(cwd, ".release-notes/drafts", `${base}-to-${git("rev-parse", "HEAD").slice(0, 10)}.md`);
    const first = readFileSync(file, "utf8");
    await run("--base", base, "--target", "HEAD");
    expect(readFileSync(file, "utf8")).toBe(first);
    expect(git("status", "--porcelain")).toBe("");
    expect(existsSync(join(cwd, LEDGER))).toBe(false);
    expect(readFileSync(join(cwd, CHANGELOG), "utf8")).toBe("export const CHANGELOG = [];\n");
  });

  it("proposes with an operator's evidence, as a frame to write and never as an entry added", async () => {
    const sha = save("src/components/app/x.tsx", "one", "Booking: another visit (#101)");
    write("evidence.json", JSON.stringify({ site: [{ sha, on: "2030-01-05" }], items: { "pr:101": { availableOn: "2030-01-05", audience: "everyone", note: "Used it" } } }));
    const report = await run("--since", "2030-01-01", "--evidence", "evidence.json");
    expect(report.ready.map((row) => row.key)).toEqual(["pr:101"]);
    expect(report.text).toContain('id: "2030-01-05-another-visit"');
    expect(readFileSync(join(cwd, CHANGELOG), "utf8")).toBe("export const CHANGELOG = [];\n");
  });

  it("with no baseline looks at 7 days and says what that leaves out; a baseline moves only when someone moves it", async () => {
    save("src/components/app/x.tsx", "one", "Booking: another visit (#101)");
    expect((await run()).text).toContain("No reviewed release is on record, so this is only the last 7 days, from 2029-12-30");
    await run("decide", "--item", "pr:101", "--as", "hold", "--because", "Flag is off");
    expect((await run()).held[0].heldBefore).toBe("Flag is off");
    expect(readLedger(join(cwd, LEDGER)).baseline).toBeNull();
    await expect(run("baseline", "--set", "HEAD")).rejects.toThrow(/how you know/);
    await run("baseline", "--set", "HEAD", "--because", "Checked production");
    const after = await run();
    expect(after.held).toEqual([]);
    expect(after.earlier.map((row) => row.key)).toEqual(["pr:101"]);
    await expect(run("decide", "--item", "pr:101", "--as", "published", "--entry", "nope")).rejects.toThrow(/No public note/);
  });

  it("refuses to write a report anywhere it could be published or committed, and odd input", async () => {
    for (const out of ["public/notes.md", "src/notes.md", "docs/notes.md", "../notes.md", ".release-notes/../public/x.md", ".release-notes"]) expect(() => privatePath(cwd, out), out).toThrow(/inside \.release-notes/);
    await expect(run("--base", "--output=x")).rejects.toThrow(/isn’t a revision/);
    await expect(run("--since", "2030-02-30")).rejects.toThrow(/needs a day/);
    await expect(run("--since", "2030-01-01", "--base", "HEAD")).rejects.toThrow(/not both/);
    await expect(run("publish")).rejects.toThrow(/There is no/);
  });

  it("doesn't let a title break the table or act as a heading", async () => {
    save("src/components/app/x.tsx", "one", "Booking: a | b ## Ready to propose (#101)");
    const { text } = await run();
    expect(text).toContain("Booking: a \\| b ## Ready to propose");
    expect(text.split("\n").filter((line) => line === "## Ready to propose")).toHaveLength(1);
  });
});

describe("the repository's own files", () => {
  it("git ignores drafts, and the ledger is one this command reads", () => {
    const root = join(import.meta.dirname, "..");
    expect(readFileSync(join(root, ".gitignore"), "utf8")).toMatch(/^\/\.release-notes\/$/m);
    expect(readLedger(join(root, LEDGER))).toMatchObject({ version: 1 });
    expect(() => JSON.parse(readFileSync(join(root, "docs/releases/evidence.example.json"), "utf8"))).not.toThrow();
  });
});
