import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";

import { decideIgnore } from "./vercel-ignore-build.mjs";

const HEAD = "a".repeat(40);
const PREVIOUS = "b".repeat(40);
const BASE = "c".repeat(40);
const BUILD = 1;
const SKIP = 0;

const production = (extra = {}) => ({ VERCEL_ENV: "production", VERCEL_GIT_COMMIT_SHA: HEAD, VERCEL_GIT_PREVIOUS_SHA: PREVIOUS, VERCEL_GIT_REPO_OWNER: "o", VERCEL_GIT_REPO_SLUG: "r", ...extra });
const changes = (...paths) => () => paths.map((path) => ({ status: "M", path }));
const present = () => true;
const noNetwork = () => {
  throw new Error("no network in this test");
};

describe("Vercel's Ignored Build Step (exit 0 skips, anything else builds)", () => {
  it("skips a production build when everything since the live deployment is documentation", async () => {
    const decision = await decideIgnore(production(), { ensure: present, diff: changes("docs/launch/release-checks.md", "README.md"), fetchImpl: noNetwork });
    expect(decision.exit).toBe(SKIP);
    expect(decision.why).toMatch(/documentation only/);
    expect(decision.why).toContain(PREVIOUS.slice(0, 7));
  });

  it("builds a frontend-only, backend-only, mixed or dependency change", async () => {
    for (const paths of [["src/components/marketing/hero.tsx"], ["convex/leads.ts"], ["docs/a.md", "src/x.tsx"], ["package-lock.json"]]) {
      expect((await decideIgnore(production(), { ensure: present, diff: changes(...paths), fetchImpl: noNetwork })).exit).toBe(BUILD);
    }
  });

  it("compares with the last successful deployment, so docs after an undeployed code commit still build", async () => {
    let compared;
    const diff = (base, head) => {
      compared = [base, head];
      return [{ status: "M", path: "docs/a.md" }, { status: "M", path: "convex/leads.ts" }];
    };
    expect((await decideIgnore(production(), { ensure: present, diff, fetchImpl: noNetwork })).exit).toBe(BUILD);
    expect(compared).toEqual([PREVIOUS, HEAD]);
  });

  it("builds production when there is no previous successful deployment", async () => {
    const decision = await decideIgnore(production({ VERCEL_GIT_PREVIOUS_SHA: "" }), { ensure: present, diff: changes("docs/a.md"), fetchImpl: noNetwork });
    expect(decision).toMatchObject({ exit: BUILD });
    expect(decision.why).toMatch(/no previous successful deployment/);
  });

  it("builds when the commit to compare with cannot be fetched (shallow clone, force-push, outage)", async () => {
    const decision = await decideIgnore(production(), { ensure: () => false, diff: changes("docs/a.md"), fetchImpl: noNetwork });
    expect(decision.exit).toBe(BUILD);
    expect(decision.why).toMatch(/could not be fetched/);
  });

  it("builds when the diff cannot be read", async () => {
    expect((await decideIgnore(production(), { ensure: present, diff: () => null, fetchImpl: noNetwork })).exit).toBe(BUILD);
  });

  it("builds a redeploy of the same commit, and anything forced", async () => {
    expect((await decideIgnore(production({ VERCEL_GIT_PREVIOUS_SHA: HEAD }), { ensure: present, diff: changes("docs/a.md"), fetchImpl: noNetwork })).exit).toBe(BUILD);
    expect((await decideIgnore(production({ SELESTIAL_FORCE_BUILD: "1" }), { ensure: present, diff: changes("docs/a.md"), fetchImpl: noNetwork })).exit).toBe(BUILD);
  });

  it("never builds a preview on the demo project, whose site changes only by promotion", async () => {
    const decision = await decideIgnore({ NEXT_PUBLIC_PRESENTER_DEMO: "on", VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_SHA: "a".repeat(40) });
    expect(decision.exit).toBe(0);
    expect(decision.why).toMatch(/release branch/);
  });

  it("builds the demo only from release/demo, and nothing else builds release/demo", async () => {
    const sha = "a".repeat(40);
    const fromMain = await decideIgnore({ NEXT_PUBLIC_PRESENTER_DEMO: "on", VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: "main", VERCEL_GIT_COMMIT_SHA: sha });
    expect(fromMain.exit).toBe(0);
    expect(fromMain.why).toMatch(/only release\/demo, not main/);
    expect((await decideIgnore({ NEXT_PUBLIC_PRESENTER_DEMO: "on", VERCEL_ENV: "production", VERCEL_GIT_COMMIT_REF: "release/demo", VERCEL_GIT_COMMIT_SHA: sha })).exit).toBe(BUILD);
    const onMainProject = await decideIgnore({ VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "release/demo", VERCEL_GIT_COMMIT_SHA: sha });
    expect(onMainProject.exit).toBe(0);
    expect(onMainProject.why).toMatch(/selestial-demo project only/);
  });

  it("builds when the commit being built is unknown", async () => {
    expect((await decideIgnore(production({ VERCEL_GIT_COMMIT_SHA: "" }), { ensure: present, diff: changes("docs/a.md"), fetchImpl: noNetwork })).exit).toBe(BUILD);
  });

  it("compares a new branch's first preview with where it left main", async () => {
    let compared;
    const fetchImpl = async (url) => {
      expect(String(url)).toBe(`https://api.github.com/repos/o/r/compare/main...${HEAD}`);
      return { ok: true, json: async () => ({ merge_base_commit: { sha: BASE } }) };
    };
    const diff = (base) => {
      compared = base;
      return [{ status: "A", path: "docs/new.md" }];
    };
    const decision = await decideIgnore({ ...production({ VERCEL_GIT_PREVIOUS_SHA: "" }), VERCEL_ENV: "preview" }, { ensure: present, diff, fetchImpl });
    expect(decision.exit).toBe(SKIP);
    expect(compared).toBe(BASE);
  });

  it("builds a new branch's preview when GitHub cannot say where it left main", async () => {
    const fetchImpl = async () => ({ ok: false, status: 503, json: async () => ({}) });
    const decision = await decideIgnore({ ...production({ VERCEL_GIT_PREVIOUS_SHA: "" }), VERCEL_ENV: "preview" }, { ensure: present, diff: changes("docs/a.md"), fetchImpl });
    expect(decision.exit).toBe(BUILD);
  });
});

describe("against a real git history (isolated temporary repository)", () => {
  const dir = mkdtempSync(join(tmpdir(), "ignore-step-"));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => {
    const result = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    if (result.status !== 0) throw new Error(result.stderr);
    return result.stdout.trim();
  };
  const commit = (path, text) => {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
    git("add", "-A");
    git("-c", "user.email=test@example.invalid", "-c", "user.name=test", "commit", "-q", "-m", path);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q");
  const first = commit("src/page.tsx", "export default 1;\n");
  const docs = commit("docs/notes.md", "# notes\n");
  const code = commit("convex/leads.ts", "export const x = 1;\n");
  const renamed = (() => {
    git("mv", "docs/notes.md", "src/notes.ts");
    git("-c", "user.email=test@example.invalid", "-c", "user.name=test", "commit", "-q", "-m", "rename");
    return git("rev-parse", "HEAD");
  })();
  const run = (previous, head) => spawnSync("node", [join(process.cwd(), "scripts/vercel-ignore-build.mjs")], { cwd: dir, encoding: "utf8", env: { PATH: process.env.PATH, VERCEL_ENV: "production", VERCEL_GIT_COMMIT_SHA: head, VERCEL_GIT_PREVIOUS_SHA: previous } });

  it("skips a docs-only commit and builds code, a merge of both, and a rename out of docs", () => {
    expect(run(first, docs).status).toBe(SKIP);
    expect(run(docs, code).status).toBe(BUILD);
    expect(run(first, code).status).toBe(BUILD);
    expect(run(code, renamed).status).toBe(BUILD);
  });

  it("builds when the previous deployment's commit is not in the clone and cannot be fetched", () => {
    const result = run("d".repeat(40), docs);
    expect(result.status).toBe(BUILD);
    expect(result.stdout).toMatch(/could not be fetched/);
  });
});
