/**
 * Change classification: which checks and which deployments a set of changed files needs
 * (docs/foundation/10-delivery-pipeline.md). One rule set, used by:
 *
 *  - CI on pull requests (`node scripts/change-scope.mjs ci`), to skip work a change cannot affect;
 *  - Vercel's Ignored Build Step (scripts/vercel-ignore-build.mjs), to skip a build that would publish nothing new.
 *
 * Categories, from least to most validation:
 *
 *   docs      Internal documentation: docs/**, tutorial notes and media, the repository's own *.md files. Nothing
 *             the site or the backend builds from. Public documentation is code under src/ and is not "docs" here.
 *   frontend  The site: src/**, public/**, browser test fixtures.
 *   backend   The Convex backend: convex/**, backend test harnesses.
 *   critical  Authentication, tenant isolation and permissions, billing (Stripe, Autumn, credits, usage), SMS and
 *             email delivery, agent execution, schema and migrations, dependencies and lockfiles, deployment and
 *             build configuration, CI itself, and the contracts the site and backend share.
 *
 * Anything no rule recognises is critical: an unknown change always gets full validation. A rename counts under
 * both its old and its new path; a deletion counts like an edit.
 *
 * On `main` CI always runs everything (see `planFor`): a production build may carry changes from earlier
 * commits that were never deployed, so a commit's own diff is not enough to skip anything there.
 */

/** File extensions that are code wherever they live (linted, imported, or run). */
const CODE = /\.(?:[cm]?[jt]sx?|json5?)$/i;

/**
 * Critical areas, matched against each path segment and file name below src/, convex/ or tests/. The site's list
 * is the security-relevant one; the backend's adds delivery (SMS, email), agent execution, schema and HTTP entry
 * points. For CI the difference only shows in reports: a backend change already gets every check.
 */
const SITE_CRITICAL =
  /(?:^|[/._-])(?:auth\w*|clerk|sessions?|sign-?(?:in|up)|permissions?|roles?|access|tenants?|organi[sz]ations?|invit\w*|billing|stripe|autumn|credits?|usage|meter\w*|payments?|pay|invoices?|subscriptions?|checkout|wallet|ledger|webhooks?|security|migrations?|environment|secrets?|tokens?)(?=$|[/._-])/i;
const BACKEND_CRITICAL =
  /(?:^|[/._-])(?:auth\w*|clerk|sessions?|permissions?|roles?|access|tenants?|isolation|organi[sz]ations?|members?|invit\w*|billing|stripe|autumn|credits?|usage|meter\w*|payments?|invoices?|subscriptions?|checkout|wallet|ledger|sms|texting|telnyx|quo|messag\w*|emails?|resend|mailbox|gmail|notify|webhooks?|http|crons?|migrations?|schema|environment|secrets?|tokens?|security|trust|controls?|agents?|executions?|approvals?|builders?)(?=$|[/._-])/i;

/**
 * Documentation that code reads, so it is not "docs" here. A key ending in "/" covers everything under it. Kept
 * complete by scripts/change-scope.test.mjs, which fails when a file under src/, convex/, scripts/ or tests/ reads a
 * docs path that is not listed.
 */
export const DOCS_READ_BY_CODE = new Map([
  ["docs/billing/07-plan-simulation.md", "the billing simulation report, checked by convex/lib/billing/simulator.test.ts"],
  ["docs/economics/06-plan-margin-simulation.md", "the platform margin simulation report, checked by convex/lib/economics/platformSimulator.test.ts"],
  ["docs/operations/", "the runbooks, read and cross-checked by scripts/runbooks.test.mjs"],
  ["docs/releases/", "the release ledger, the drafting instruction and the evidence example, read by scripts/release-notes.mjs"],
  ["docs/ux/route-coverage.csv", "what kind of page each route is, checked by src/lib/app/route-coverage.test.ts"],
  ["docs/agents/capability-matrix.md", "the agent capability matrix, checked by convex/lib/controls/matrix.test.ts"],
]);
const readByCode = (p) => {
  for (const [key, why] of DOCS_READ_BY_CODE) if (key.endsWith("/") ? p.startsWith(key) : p === key) return why;
  return null;
};

const DOCS = [
  { test: (p) => p.startsWith("docs/") && !CODE.test(p), why: "internal documentation" },
  { test: (p) => p.startsWith("tutorials/") && !CODE.test(p) && !p.endsWith(".html"), why: "tutorial notes and media" },
  { test: (p) => /^[^/]+\.md$/i.test(p), why: "repository notes" },
  { test: (p) => p === ".env.local.example", why: "the settings reference" },
];

const CRITICAL_FILES = new Map([
  ["package.json", "dependencies"],
  ["package-lock.json", "the lockfile"],
  [".npmrc", "the package manager"],
  [".nvmrc", "the Node version"],
  [".node-version", "the Node version"],
  ["vercel.json", "deployment configuration"],
  ["convex.json", "deployment configuration"],
  ["tsconfig.json", "compiler configuration"],
  ["convex/tsconfig.json", "compiler configuration"],
  ["vitest.config.ts", "test configuration"],
  ["eslint.config.mjs", "lint configuration"],
  ["postcss.config.mjs", "build configuration"],
  ["src/proxy.ts", "sign-in and host routing"],
  ["src/instrumentation.ts", "server start-up"],
  [".gitignore", "what the build sees"],
]);

const CRITICAL_PREFIXES = [
  [".github/", "CI and repository automation"],
  ["scripts/", "build, release and deployment scripts"],
  ["billing/", "billing catalog"],
  ["convex/_generated/", "the API contract the site and backend share"],
  ["convex/agents/", "agent execution and permissions"],
  ["src/lib/auth/", "authentication"],
  ["src/app/api/", "server routes"],
];

const FRONTEND_PREFIXES = ["src/", "public/", "tests/interaction/", "tests/objectives/", "tests/collab/", "tests/visual/", "tests/e2e/", "tests/presenter/", "tests/fixtures/"];
const BACKEND_PREFIXES = ["convex/", "tests/backend/", "tests/load/"];

export const ORDER = ["docs", "frontend", "backend", "critical"];

/** One path's category and the reason. Pure. */
export function classifyPath(path) {
  const p = String(path ?? "").replace(/^\.\//, "");
  if (!p) return { path: p, category: "critical", why: "an empty path (unknown change)" };
  const read = readByCode(p);
  if (read) return { path: p, category: "critical", why: read };
  for (const rule of DOCS) if (rule.test(p)) return { path: p, category: "docs", why: rule.why };
  if (CRITICAL_FILES.has(p)) return { path: p, category: "critical", why: CRITICAL_FILES.get(p) };
  if (/^next\.config\./.test(p)) return { path: p, category: "critical", why: "build configuration" };
  for (const [prefix, why] of CRITICAL_PREFIXES) if (p.startsWith(prefix)) return { path: p, category: "critical", why };
  // Test harnesses at the top of tests/ (fakes, network guard, billing setup) are shared by every backend test.
  if (/^tests\/[^/]+\.[cm]?[jt]sx?$/.test(p)) return { path: p, category: /networkGuard|setupBilling/.test(p) ? "critical" : "backend", why: "shared test harness" };
  const area = BACKEND_PREFIXES.some((prefix) => p.startsWith(prefix)) ? "backend" : FRONTEND_PREFIXES.some((prefix) => p.startsWith(prefix)) ? "frontend" : null;
  if (!area) return { path: p, category: "critical", why: "not recognised (unknown changes get full validation)" };
  const word = (area === "backend" ? BACKEND_CRITICAL : SITE_CRITICAL).exec(p.replace(/^(?:src|convex|tests)\//, ""));
  if (word) return { path: p, category: "critical", why: `touches ${word[0].replace(/^[/._-]/, "")} (critical area)` };
  return { path: p, category: area, why: area === "frontend" ? "site presentation" : "backend functionality" };
}

/**
 * Parses `git diff --name-status -M -z` output into { status, path, oldPath? } entries. A rename or copy
 * (R100 old new) keeps both paths.
 */
export function parseNameStatus(output) {
  const parts = String(output ?? "").split("\0").filter((part) => part.length > 0);
  const changes = [];
  for (let i = 0; i < parts.length; ) {
    const status = parts[i++];
    if (/^[RC]/.test(status)) {
      const oldPath = parts[i++];
      const path = parts[i++];
      if (path !== undefined) changes.push({ status: status[0], path, oldPath });
    } else {
      const path = parts[i++];
      if (path !== undefined) changes.push({ status: status[0], path });
    }
  }
  return changes;
}

/**
 * Classifies a whole change. `changes` is a list of { path, oldPath? } (or plain paths). `null` means the
 * changed files could not be determined: that is treated as critical, never as "nothing changed".
 */
export function classify(changes) {
  if (changes === null || changes === undefined) {
    return { category: "critical", known: false, files: [], counts: { docs: 0, frontend: 0, backend: 0, critical: 0 }, reasons: ["The changed files could not be determined, so everything is checked."] };
  }
  const files = [];
  for (const change of changes) {
    const entry = typeof change === "string" ? { path: change } : change;
    files.push(classifyPath(entry.path));
    if (entry.oldPath && entry.oldPath !== entry.path) files.push({ ...classifyPath(entry.oldPath), renamedTo: entry.path });
  }
  const counts = { docs: 0, frontend: 0, backend: 0, critical: 0 };
  for (const file of files) counts[file.category] += 1;
  if (files.length === 0) {
    return { category: "critical", known: true, files, counts, reasons: ["No changed files were found (an empty or unusual diff), so everything is checked."] };
  }
  let category = "docs";
  for (const file of files) if (ORDER.indexOf(file.category) > ORDER.indexOf(category)) category = file.category;
  // Frontend and backend together is a mixed change: it gets everything the backend gets.
  const reasons = [];
  const examples = (name) => files.filter((file) => file.category === name).slice(0, 5).map((file) => `${file.path} (${file.why})`);
  if (counts.critical) reasons.push(`Critical: ${examples("critical").join("; ")}${counts.critical > 5 ? `; and ${counts.critical - 5} more` : ""}.`);
  if (counts.backend) reasons.push(`Backend: ${counts.backend} file(s).`);
  if (counts.frontend) reasons.push(`Frontend: ${counts.frontend} file(s).`);
  if (counts.docs) reasons.push(`Documentation: ${counts.docs} file(s).`);
  return { category, known: true, files, counts, reasons };
}

/** Every validation job CI knows. The names are the `changes` job's outputs. */
// Backend journeys are not scoped: their own configuration job decides whether they run (scripts/journey-evidence.mjs).
export const JOBS = ["lint", "typecheck_app", "typecheck_convex", "tests", "build", "interactions", "browser_journeys"];

/**
 * Which CI jobs run for a classification. `mode` is "full" (push to main, manual runs, anything uncertain) or
 * "scoped" (pull requests). Returns { run: { job: boolean }, skipped: { job: reason } }.
 *
 * What a skip relies on, and the test that keeps it true:
 *  - docs: nothing under docs/, tutorials/ (non-code) or a root *.md is read by the site, the backend, the
 *    tests or the build, except DOCS_READ_BY_CODE, which is critical (scripts/change-scope.test.mjs,
 *    "documentation that code reads is never docs").
 *  - frontend: the backend compiles nothing from src/ or public/ (what `tsc -p convex` compiles reaches only
 *    convex/, billing/ and backend harnesses; scripts/change-scope.test.mjs, "the backend's compiled code imports
 *    nothing from the site"), so its type check cannot change outcome. Convex's own test
 *    files may import site code; they are type-checked by the app's check and run by the tests, which still run.
 */
export function planFor(classification, mode = "full") {
  const run = Object.fromEntries(JOBS.map((job) => [job, true]));
  const skipped = {};
  if (mode !== "scoped" || !classification?.known) return { run, skipped };
  if (classification.category === "docs") {
    for (const job of JOBS) {
      run[job] = false;
      skipped[job] = "documentation only: nothing the site, backend or tests read changed";
    }
  } else if (classification.category === "frontend") {
    run.typecheck_convex = false;
    skipped.typecheck_convex = "frontend only: the backend compiles nothing from src/ or public/";
  }
  return { run, skipped };
}

/**
 * Whether a build for this change would publish anything new (Vercel's Ignored Build Step). Only a change that
 * is documentation from end to end is skipped; anything else, including an unknown diff, builds.
 */
export function needsBuild(classification) {
  if (!classification?.known) return { build: true, why: "the changed files could not be determined" };
  if (classification.category === "docs") return { build: false, why: `documentation only (${classification.counts.docs} file(s)); the site and backend are unchanged` };
  return { build: true, why: `${classification.category} change` };
}

/** Markdown for a GitHub job summary. */
export function summaryMarkdown(classification, plan, mode) {
  const lines = [`### Change scope: ${classification.category}${mode === "scoped" ? "" : " (full validation)"}`, ""];
  for (const reason of classification.reasons) lines.push(`- ${reason}`);
  if (mode !== "scoped") lines.push("- Pushes to `main` and manual runs always run every check: a production build can carry earlier, undeployed commits.");
  const skips = Object.entries(plan.skipped);
  lines.push("", skips.length ? "| Skipped | Why |\n|---|---|" : "Nothing skipped.");
  for (const [job, why] of skips) lines.push(`| ${job} | ${why} |`);
  return lines.join("\n");
}

// CLI: `node scripts/change-scope.mjs ci` (in GitHub Actions) prints every job's plan to $GITHUB_OUTPUT and a summary;
// `node scripts/change-scope.mjs job <name>` prints run=true|false for one job.
// `node scripts/change-scope.mjs <base> [head]` prints the classification of a local diff.
async function main(argv) {
  const { spawnSync } = await import("node:child_process");
  const { appendFileSync } = await import("node:fs");
  const diff = (base, head) => {
    const result = spawnSync("git", ["diff", "--name-status", "-M", "-z", base, head], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    return result.status === 0 ? parseNameStatus(result.stdout) : null;
  };
  const scope = () => {
    const event = process.env.GITHUB_EVENT_NAME;
    const mode = event === "pull_request" ? "scoped" : "full";
    // A pull request is checked out as its merge commit: the first parent is the base branch, so this diff is
    // exactly what merging the pull request changes, across every commit in it. Anything unreadable is "critical".
    const classification = mode === "scoped" ? classify(diff("HEAD^1", "HEAD")) : { ...classify(null), reasons: ["Full validation."] };
    return { mode, classification, plan: planFor(classification, mode) };
  };
  const write = (file, text) => file && appendFileSync(file, `${text}\n`);
  if (argv[0] === "ci") {
    const { mode, classification, plan } = scope();
    const out = [`category=${classification.category}`, `mode=${mode}`, ...JOBS.map((job) => `${job}=${plan.run[job]}`), `skipped=${JSON.stringify(plan.skipped)}`];
    write(process.env.GITHUB_OUTPUT, out.join("\n"));
    write(process.env.GITHUB_STEP_SUMMARY, summaryMarkdown(classification, plan, mode));
    console.log(out.join("\n"));
    return 0;
  }
  if (argv[0] === "job") {
    if (!JOBS.includes(argv[1])) {
      console.error(`Unknown job "${argv[1]}". Known: ${JOBS.join(", ")}.`);
      return 2;
    }
    const { mode, classification, plan } = scope();
    const run = plan.run[argv[1]];
    write(process.env.GITHUB_OUTPUT, `run=${run}`);
    const line = run ? `${argv[1]}: runs (${classification.category} change, ${mode === "scoped" ? "pull request" : "full validation"}).` : `${argv[1]}: skipped: ${plan.skipped[argv[1]]}.`;
    write(process.env.GITHUB_STEP_SUMMARY, line);
    console.log(line);
    return 0;
  }
  if (!argv[0]) {
    console.error("Usage: node scripts/change-scope.mjs ci | job <name> | <base> [head]");
    return 2;
  }
  const classification = classify(diff(argv[0], argv[1] ?? "HEAD"));
  console.log(JSON.stringify({ category: classification.category, reasons: classification.reasons, scoped: planFor(classification, "scoped"), build: needsBuild(classification) }, null, 2));
  return 0;
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  process.exit(await main(process.argv.slice(2)));
}
