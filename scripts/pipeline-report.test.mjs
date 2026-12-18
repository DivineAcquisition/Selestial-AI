import { describe, expect, it } from "vitest";

import { ciMarkdown, ciReport, deployMarkdown, deployReport, formatDuration, isSiteStatus, percentile, summaryStats } from "./pipeline-report.mjs";

const at = (s) => new Date(Date.UTC(2026, 11, 14, 12, 0, s)).toISOString();
const job = (name, created, started, completed, conclusion = "success", steps = []) => ({ name, created_at: at(created), started_at: at(started), completed_at: at(completed), conclusion, status: "completed", steps });
const setup = (start, end) => ({ name: "Run ./.github/actions/setup", conclusion: "success", started_at: at(start), completed_at: at(end) });

describe("statistics", () => {
  it("takes the nearest-rank median and P90", () => {
    const values = [10, 20, 30, 40, 50, 60, 70, 80, 90, 100];
    expect(percentile(values, 0.5)).toBe(50);
    expect(percentile(values, 0.9)).toBe(90);
    expect(summaryStats([...values, null])).toMatchObject({ count: 10, median: 50, p90: 90, min: 10, max: 100 });
    expect(summaryStats([])).toMatchObject({ count: 0, median: null });
  });
  it("formats durations", () => {
    expect(formatDuration(59)).toBe("59s");
    expect(formatDuration(305)).toBe("5m 05s");
    expect(formatDuration(null)).toBe("–");
  });
});

describe("the CI timing summary", () => {
  const jobs = [
    job("Change scope", 0, 2, 10),
    job("Lint", 0, 3, 100, "success", [setup(5, 15)]),
    job("Type-check the app", 0, 3, 250, "success", [setup(5, 60)]),
    job("Type-check the Convex backend", 0, 4, 90),
    job("Tests (1/4)", 0, 5, 120),
    job("Tests (2/4)", 0, 25, 140),
    job("Build (deploys nothing) and smoke", 0, 3, 110),
    job("Interactions in a browser", 0, 3, 130),
    job("Release readiness", 250, 255, 262),
    job("Pipeline timing", 262, 265, 270),
  ];
  const needs = {
    changes: { result: "success", outputs: { category: "frontend", mode: "scoped", skipped: JSON.stringify({ typecheck_convex: "frontend only" }) } },
    lint: { result: "success", outputs: { ran: "true", "modules-cache": "true" } },
    "typecheck-app": { result: "success", outputs: { ran: "true", "modules-cache": "false", "compiler-cache": "true" } },
    "typecheck-convex": { result: "success", outputs: { ran: "false", "modules-cache": "" } },
  };
  const report = ciReport({ run: { run_started_at: at(0) }, jobs, needs, history: [600, 700, 800] });

  it("finds each stage's longest job, the total and the slowest stage", () => {
    const stage = (name) => report.stages.find((row) => row.stage === name);
    expect(stage("Queue")).toMatchObject({ value: 25, job: "Tests (2/4)" });
    expect(stage("Dependencies")).toMatchObject({ value: 55, job: "Type-check the app" });
    expect(stage("Validation")).toMatchObject({ value: 247, job: "Type-check the app" });
    expect(stage("Tests")).toMatchObject({ value: 115 });
    expect(stage("Compilation")).toMatchObject({ value: 107 });
    expect(report.total).toBe(262);
    expect(report.slowest).toMatchObject({ stage: "Validation" });
  });

  it("reports cache hits and misses, skips with their reasons, and history", () => {
    expect(report.caches).toEqual(expect.arrayContaining([{ job: "lint", cache: "modules-cache", hit: true }, { job: "typecheck-app", cache: "modules-cache", hit: false }, { job: "typecheck-app", cache: "compiler-cache", hit: true }]));
    expect(report.notRun).toEqual(["typecheck-convex"]);
    const markdown = ciMarkdown(report);
    expect(markdown).toContain("| Queue | 25s | Tests (2/4)");
    expect(markdown).toContain("typecheck_convex skipped: frontend only");
    expect(markdown).toContain("median 11m 40s");
    expect(markdown).toContain("Slowest stage: **Validation**");
    expect(markdown).not.toContain("| Pipeline timing |");
  });

  it("still reports while the aggregate has not finished", () => {
    const partial = ciReport({ run: { run_started_at: at(0) }, jobs: jobs.slice(0, 3), needs: {} });
    expect(partial.total).toBeNull();
    expect(ciMarkdown(partial)).toContain("not finished");
  });
});

describe("the production deployment summary", () => {
  const base = {
    sha: "f".repeat(40),
    commitDate: at(0),
    ciRun: { run_started_at: at(5) },
    releaseJob: { conclusion: "success", completed_at: at(300) },
    vercelStatuses: [{ context: "Vercel", state: "success", created_at: at(360) }, { context: "Vercel", state: "pending", created_at: at(8) }],
    readyAt: at(345),
    history: [900, 1000, 1100, 1300],
  };

  it("measures merge to live and what happened after CI passed", () => {
    const report = deployReport(base);
    expect(report.total).toBe(345);
    const row = (prefix) => report.rows.find((r) => r.stage.startsWith(prefix)).value;
    expect(row("Queue")).toBe(5);
    expect(row("CI")).toBe(295);
    expect(row("Vercel pick-up")).toBe(8);
    expect(row("Vercel build")).toBe(337);
    expect(row("After CI passed")).toBe(45);
    expect(report.liveBeforeChecks).toBe(false);
    expect(deployMarkdown(report)).toContain("5m 45s from merge to live");
  });

  it("times the site's Vercel build, not the demo project's", () => {
    const named = { ...base, vercelStatuses: [{ context: "Vercel – selestial-demo", state: "pending", created_at: at(2) }, { context: "Vercel – selestial-ai", state: "pending", created_at: at(8) }] };
    expect(deployReport(named).rows.find((r) => r.stage.startsWith("Vercel pick-up")).value).toBe(8);
    expect(isSiteStatus("Vercel")).toBe(true);
    expect(isSiteStatus("Vercel – selestial-ai")).toBe(true);
    expect(isSiteStatus("Vercel – selestial-demo")).toBe(false);
    expect(isSiteStatus("Vercel Preview Comments")).toBe(false);
  });

  it("warns loudly if production went live before the aggregate check passed", () => {
    const report = deployReport({ ...base, readyAt: at(200) });
    expect(report.liveBeforeChecks).toBe(true);
    expect(deployMarkdown(report)).toContain("Warning");
  });

  it("copes with a commit that has no CI run", () => {
    const report = deployReport({ ...base, ciRun: undefined, releaseJob: undefined });
    expect(report.rows.find((r) => r.stage.startsWith("After CI")).value).toBeNull();
  });
});
