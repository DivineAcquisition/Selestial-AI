#!/usr/bin/env node
/**
 * Delivery timings, written to the GitHub Actions run summary (docs/foundation/10-delivery-pipeline.md). Uses only
 * GitHub's own API with the workflow's token: no outside monitoring service, nothing stored anywhere else.
 *
 *  - `node scripts/pipeline-report.mjs ci` (last job of .github/workflows/ci.yml): this run's stages (queue,
 *    dependencies, validation, tests, compilation), every job with its cache hits and skip reason, the slowest
 *    stage, and the median and P90 of recent successful CI runs on main.
 *  - `node scripts/pipeline-report.mjs deploy` (.github/workflows/deploy-report.yml, on a production deployment's
 *    success): merge → CI → aggregate passed → Vercel build → live for that commit, the time from CI passing to
 *    live, and the median and P90 merge-to-live of recent production deployments.
 *
 * The production build's own split (release-gate wait, site build, backend push) is printed in the Vercel build
 * log by scripts/build.mjs; GitHub cannot see inside a Vercel build, so it is not repeated here.
 * Everything here is informational: a failure to report never fails a check or a deployment.
 */
import { appendFileSync } from "node:fs";

const seconds = (from, to) => (from && to ? Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000)) : null);

/** Nearest-rank percentile of numbers (nulls ignored). */
export function percentile(values, p) {
  const sorted = values.filter((v) => typeof v === "number" && Number.isFinite(v)).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  return sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil(p * sorted.length) - 1))];
}

export function summaryStats(values) {
  const list = values.filter((v) => typeof v === "number" && Number.isFinite(v));
  return { count: list.length, median: percentile(list, 0.5), p90: percentile(list, 0.9), min: list.length ? Math.min(...list) : null, max: list.length ? Math.max(...list) : null };
}

export function formatDuration(value) {
  if (value === null || value === undefined) return "–";
  const s = Math.round(value);
  return s >= 60 ? `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s` : `${s}s`;
}

const SETUP_STEP = /actions\/setup$/;
const VALIDATION_JOBS = ["Lint", "Type-check the app", "Type-check the Convex backend"];
const longest = (rows) => rows.reduce((best, row) => (row.value !== null && (best === null || row.value > best.value) ? row : best), null);

/**
 * This CI run's stages from its job list (GET /actions/runs/{id}/jobs) and the `needs` context of the report job.
 * Jobs run in parallel, so each stage is its longest job and the total is the run's start to the aggregate check.
 */
export function ciReport({ run, jobs, needs = {}, history = [] }) {
  const finished = jobs.filter((job) => job.started_at);
  const byName = (pattern) => finished.filter((job) => (typeof pattern === "string" ? job.name === pattern : pattern.test(job.name)));
  const jobSeconds = (job) => seconds(job.started_at, job.completed_at);
  const release = jobs.find((job) => job.name === "Release readiness" || job.name === "Pull request readiness");
  const setupSteps = finished.flatMap((job) => (job.steps ?? []).filter((step) => SETUP_STEP.test(step.name) && step.conclusion === "success").map((step) => ({ job: job.name, value: seconds(step.started_at, step.completed_at) })));
  const stage = (name, rows, detail) => ({ stage: name, ...(longest(rows) ?? { value: null }), detail });
  const asRows = (list) => list.map((job) => ({ job: job.name, value: jobSeconds(job) }));
  const stages = [
    stage("Queue", finished.map((job) => ({ job: job.name, value: seconds(job.created_at, job.started_at) })), "longest wait for a runner"),
    stage("Dependencies", setupSteps, "longest Node + node_modules setup"),
    stage("Validation", asRows(VALIDATION_JOBS.flatMap((name) => byName(name))), "lint and both type checks, in parallel"),
    stage("Tests", asRows(byName(/^Tests \(\d+\/\d+\)$/)), "longest test shard"),
    stage("Browser journeys", asRows(byName(/^Browser journeys \(/)), "longest shard of the owner's and the customer's journeys"),
    stage("First day", asRows(byName(/^A new owner's first day/)), "the built app, sign-up and backend, start to finish"),
    stage("Compilation", asRows(byName("Build (deploys nothing) and smoke")), "site build and smoke"),
  ];
  const total = release ? seconds(run.run_started_at ?? run.created_at, release.completed_at) : null;
  const slowest = longest(stages.filter((row) => row.stage !== "Queue"));
  let skipped = {};
  try {
    skipped = JSON.parse(needs.changes?.outputs?.skipped || "{}");
  } catch {
    skipped = {};
  }
  const caches = [];
  for (const [job, outputs] of Object.entries(needs)) {
    for (const [key, value] of Object.entries(outputs?.outputs ?? {})) {
      if (/cache/.test(key) && value !== "") caches.push({ job, cache: key, hit: value === "true" });
    }
  }
  const jobRows = jobs
    .filter((job) => job.name !== "Pipeline timing")
    .map((job) => ({ name: job.name, conclusion: job.conclusion ?? job.status, queue: seconds(job.created_at, job.started_at), duration: jobSeconds(job) }));
  return {
    stages,
    total,
    aggregate: release?.conclusion ?? "not finished",
    slowest,
    jobs: jobRows,
    caches,
    category: needs.changes?.outputs?.category ?? "unknown",
    mode: needs.changes?.outputs?.mode ?? "unknown",
    skipped,
    notRun: Object.entries(needs).filter(([, value]) => value?.outputs?.ran === "false").map(([job]) => job),
    history: summaryStats(history),
  };
}

export function ciMarkdown(report) {
  const lines = [
    `### Pipeline timing: ${formatDuration(report.total)} to the aggregate check (${report.aggregate})`,
    "",
    `Change: **${report.category}** (${report.mode === "scoped" ? "pull request, scoped" : "full validation"}).`,
    "",
    "| Stage | Time | Longest job | What |",
    "|---|---|---|---|",
    ...report.stages.map((row) => `| ${row.stage} | ${formatDuration(row.value)} | ${row.job ?? "–"} | ${row.detail} |`),
    "| Release gate, Backend, Production | – | – | in the Vercel build log and the deploy report (Deploy report workflow) |",
    `| **Total** | **${formatDuration(report.total)}** | | run start to the aggregate check |`,
    "",
    report.slowest ? `Slowest stage: **${report.slowest.stage}** (${report.slowest.job}, ${formatDuration(report.slowest.value)}).` : "Slowest stage: not known.",
    "",
    "| Job | Result | Queue | Time |",
    "|---|---|---|---|",
    ...report.jobs.map((job) => `| ${job.name} | ${job.conclusion} | ${formatDuration(job.queue)} | ${formatDuration(job.duration)} |`),
  ];
  lines.push("", report.caches.length ? `Caches: ${report.caches.map((c) => `${c.job} ${c.cache} ${c.hit ? "hit" : "miss"}`).join("; ")}.` : "Caches: none reported.");
  const skips = Object.entries(report.skipped);
  if (report.notRun.length) lines.push("", `Jobs that did not run their checks: ${report.notRun.join(", ")}.`);
  if (skips.length) lines.push("", ...skips.map(([job, why]) => `- ${job} skipped: ${why}`));
  const h = report.history;
  lines.push("", h.count ? `Recent successful CI runs on main (n=${h.count}): median ${formatDuration(h.median)}, P90 ${formatDuration(h.p90)}, fastest ${formatDuration(h.min)}, slowest ${formatDuration(h.max)}.` : "No history of successful CI runs on main yet.");
  return lines.join("\n");
}

/**
 * One production deployment, merge to live. `commitDate` is when the commit landed on main (a squash or merge
 * commit's committer date), `ciRun` the push run for the commit, `releaseJob` its aggregate check, `vercelStatuses`
 * the commit statuses Vercel posted ("pending" when the deployment was created), `readyAt` the deployment's success.
 */
/**
 * Whether a commit status is the site's Vercel deployment: "Vercel" with one project connected, "Vercel – selestial-ai"
 * once the demo project is connected too. The demo's statuses ("Vercel – selestial-demo") are not the site's.
 */
export const isSiteStatus = (context) => /^vercel(?: – selestial-ai)?$/i.test(context ?? "");

export function deployReport({ sha, commitDate, ciRun, releaseJob, vercelStatuses = [], readyAt, history = [] }) {
  const vercelStart = vercelStatuses
    .filter((status) => isSiteStatus(status.context) && status.state === "pending")
    .map((status) => status.created_at)
    .sort()[0];
  const aggregatePassedAt = releaseJob?.conclusion === "success" ? releaseJob.completed_at : null;
  const rows = [
    { stage: "Queue (merge → CI running)", value: seconds(commitDate, ciRun?.run_started_at ?? ciRun?.created_at) },
    { stage: "CI (start → Release readiness)", value: seconds(ciRun?.run_started_at ?? ciRun?.created_at, aggregatePassedAt) },
    { stage: "Vercel pick-up (merge → build created)", value: seconds(commitDate, vercelStart) },
    { stage: "Vercel build (gate + site + backend + publish)", value: seconds(vercelStart, readyAt) },
    { stage: "After CI passed (gate detection + backend + publish)", value: aggregatePassedAt ? seconds(aggregatePassedAt, readyAt) : null },
  ];
  const total = seconds(commitDate, readyAt);
  // Live before the aggregate passed would mean the release gate let something through: say so loudly.
  const liveBeforeChecks = Boolean(aggregatePassedAt && readyAt && Date.parse(readyAt) < Date.parse(aggregatePassedAt));
  return { sha, rows, total, liveBeforeChecks, history: summaryStats(history) };
}

export function deployMarkdown(report) {
  const h = report.history;
  return [
    `### Production deployment of ${String(report.sha).slice(0, 12)}: ${formatDuration(report.total)} from merge to live`,
    "",
    "| Stage | Time |",
    "|---|---|",
    ...report.rows.map((row) => `| ${row.stage} | ${formatDuration(row.value)} |`),
    `| **Total (merge → live)** | **${formatDuration(report.total)}** |`,
    "",
    ...(report.liveBeforeChecks ? ["**Warning: this deployment went live before \"Release readiness\" succeeded. Check the release gate (docs/launch/release-checks.md).**", ""] : []),
    "Stages overlap: the Vercel build compiles the site while CI runs, then waits at the release gate. The Vercel build log has the split (scripts/build.mjs).",
    "",
    h.count ? `Recent production deployments (n=${h.count}), merge to live: median ${formatDuration(h.median)}, P90 ${formatDuration(h.p90)}, fastest ${formatDuration(h.min)}, slowest ${formatDuration(h.max)}.` : "No production deployment history yet.",
  ].join("\n");
}

function github(token, repo) {
  return async (path) => {
    const response = await fetch(`https://api.github.com/repos/${repo}/${path}`, {
      headers: { accept: "application/vnd.github+json", authorization: `Bearer ${token}`, "user-agent": "selestial-pipeline-report", "x-github-api-version": "2022-11-28" },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${path}`);
    return response.json();
  };
}

async function mergeToLive(get, deployment) {
  const statuses = await get(`deployments/${deployment.id}/statuses?per_page=100`);
  const success = statuses.filter((status) => status.state === "success").map((status) => status.created_at).sort()[0];
  if (!success) return null;
  const commit = await get(`commits/${deployment.sha}`);
  return seconds(commit.commit?.committer?.date, success);
}

async function main(mode) {
  const token = process.env.GITHUB_TOKEN;
  const repo = process.env.GITHUB_REPOSITORY;
  const write = (text) => {
    console.log(text);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  };
  if (!token || !repo) {
    console.error("GITHUB_TOKEN and GITHUB_REPOSITORY are needed.");
    return 0;
  }
  const get = github(token, repo);
  if (mode === "ci") {
    const runId = process.env.GITHUB_RUN_ID;
    const run = await get(`actions/runs/${runId}`);
    const { jobs } = await get(`actions/runs/${runId}/jobs?per_page=100&filter=latest`);
    let needs = {};
    try {
      needs = JSON.parse(process.env.NEEDS_JSON || "{}");
    } catch {
      needs = {};
    }
    const recent = await get(`actions/workflows/${encodeURIComponent(run.path.split("/").pop())}/runs?branch=main&event=push&status=success&per_page=30`).catch(() => ({ workflow_runs: [] }));
    const history = recent.workflow_runs.map((r) => seconds(r.run_started_at, r.updated_at));
    write(ciMarkdown(ciReport({ run, jobs, needs, history })));
    return 0;
  }
  if (mode === "deploy") {
    const sha = process.env.DEPLOY_SHA;
    const readyAt = process.env.DEPLOY_READY_AT;
    const commit = await get(`commits/${sha}`);
    const runs = await get(`actions/runs?head_sha=${sha}&event=push&per_page=20`);
    const ciRun = runs.workflow_runs.filter((r) => r.name === "CI").sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at))[0];
    const releaseJob = ciRun ? (await get(`actions/runs/${ciRun.id}/jobs?per_page=100&filter=latest`)).jobs.find((job) => job.name === "Release readiness") : null;
    const vercelStatuses = await get(`commits/${sha}/statuses?per_page=100`);
    // The same environment as this deployment's, so the history compares like with like.
    const deployments = await get(`deployments?environment=${encodeURIComponent(process.env.DEPLOY_ENVIRONMENT || "Production")}&per_page=20`);
    const history = [];
    for (const deployment of deployments) history.push(await mergeToLive(get, deployment).catch(() => null));
    write(deployMarkdown(deployReport({ sha, commitDate: commit.commit?.committer?.date, ciRun, releaseJob, vercelStatuses, readyAt, history })));
    return 0;
  }
  console.error("Usage: node scripts/pipeline-report.mjs ci | deploy");
  return 2;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  try {
    process.exit(await main(process.argv[2]));
  } catch (error) {
    // Informational only: say why there is no report, and never fail the run over it.
    console.error(`No timing report: ${error?.message ?? error}`);
    process.exit(0);
  }
}
