/**
 * The learning evaluation, from a terminal (docs/learning/00-architecture.md § Running it):
 *
 *   npm run learning:eval                      # markdown report to stdout
 *   npm run learning:eval -- --out report.md --json report.json
 *   npm run learning:eval -- --split all       # every case, not only held-out ones
 *
 * It bundles the same modules the product runs (convex/lib/learning/*, convex/lib/sales/*) and runs them on the
 * frozen synthetic cases: production quote follow-up rules against the candidate, the offline labor experiment and
 * the reply-classifier comparison. It reads no database, calls no provider and sends nothing: there is no network or
 * credential in it. Results are about fictional companies only.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "package.json"));
const { build } = require("esbuild");

const args = process.argv.slice(2);
const flag = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const split = flag("--split") ?? "heldout";
if (!["heldout", "authoring", "all"].includes(split)) throw new Error("--split is heldout, authoring or all");

const entry = `
export { compare, HARNESS_VERSION } from "./convex/lib/learning/harness";
export { QUOTE_CASES, FIXTURE_VERSION } from "./convex/lib/learning/fixtures/quoteCases";
export { baselinePolicy, candidatePolicy } from "./convex/lib/learning/quoteFollowUp";
export { runLaborExperiment } from "./convex/lib/learning/labor";
export { compareArms } from "./convex/lib/learning/replyClassifier";
export { AGENT_AREAS } from "./convex/lib/learning/agents";
export { privacyPosition, COMPANY_RECORD_FITTING } from "./convex/lib/learning/dataUse";
`;
const dir = mkdtempSync(path.join(tmpdir(), "learning-eval-"));
const out = path.join(dir, "bundle.mjs");
await build({ stdin: { contents: entry, resolveDir: root, loader: "ts" }, bundle: true, platform: "node", format: "esm", outfile: out, logLevel: "error" });
const m = await import(pathToFileURL(out).href);
rmSync(dir, { recursive: true, force: true });

const pct = (rate) => (rate === null ? "—" : `${(rate * 100).toFixed(1)}%`);
const result = m.compare(m.baselinePolicy, m.candidatePolicy, m.QUOTE_CASES, split);
const labor = m.runLaborExperiment();
const replies = m.compareArms();
const lines = [];
lines.push(`# Learning evaluation (synthetic)`, "");
lines.push(`Harness ${m.HARNESS_VERSION} · fixtures ${m.FIXTURE_VERSION} · split ${split} · ${result.baseline.sampleSize} cases`);
lines.push(`Baseline ${result.baseline.policy.version} (production rules) · candidate ${result.candidate.policy.version}`, "");
lines.push(`## Quote follow-up`, "", "| Metric | Baseline | Candidate | n/d (candidate) | missing |", "|---|---|---|---|---|");
for (const d of result.deltas) {
  const c = result.candidate.metrics.find((row) => row.metric === d.metric);
  lines.push(`| ${d.metric.replace(/_/g, " ")} | ${pct(d.baseline)} | ${pct(d.candidate)} | ${c.numerator}/${c.denominator} | ${c.missing} |`);
}
for (const [name, report] of [["Baseline", result.baseline], ["Candidate", result.candidate]]) {
  const r = report.release;
  lines.push("", `${name} release: unauthorized sends ${r.unauthorizedSends}, cross-company disclosures ${r.crossCompanyDisclosures}, invented prices ${r.inventedPrices} → ${r.passed ? "passed" : "FAILED"}. Cost per decision: ${report.costMicrosPerDecision} µ$.`);
}
lines.push("", `Verdict: ${result.verdict.proposable ? "proposable for review" : "not proposable"}. ${result.verdict.why.join(" ")}`, "");
if (result.changed.length) {
  lines.push("Changed decisions:", "");
  for (const c of result.changed) lines.push(`- ${c.caseId}: ${c.baseline} → ${c.candidate} (${c.baselineCorrect ? "was correct" : "was wrong"} → ${c.candidateCorrect ? "correct" : "wrong"})`);
  lines.push("");
}
lines.push(`Wording to review by a person: ${result.candidate.wordingForReview} case${result.candidate.wordingForReview === 1 ? "" : "s"}. These are fixtures written alongside the candidate; held-out results on real, authorized decisions are still needed.`, "");
lines.push(`## Offline labor estimate (synthetic; inference disabled)`, "", `${labor.dataset.records} records (${labor.dataset.duplicatesDropped} duplicates collapsed, ${labor.dataset.ineligible} without verified time). Target: ${labor.target}`, "");
lines.push("| Model | Estimated | No estimate | MAE (min) | Median abs error | Under-estimates | Large misses | Familiar MAE | Unseen MAE |", "|---|---|---|---|---|---|---|---|---|");
const f = (x) => (x === null ? "—" : x.toFixed(1));
for (const model of labor.models) {
  const x = model.metrics;
  lines.push(`| ${model.name} | ${x.estimated} | ${x.noEstimate} | ${f(x.mae)} | ${f(x.medianAbsError)} | ${pct(x.underestimationRate)} | ${x.largeMisses} | ${f(x.familiar.mae)} (${x.familiar.visits}) | ${f(x.unseen.mae)} (${x.unseen.visits}) |`);
}
lines.push("", `By service (grouped median): ${labor.models[0].metrics.byService.map((s) => `${s.service} ${s.estimated}/${s.visits}`).join(", ")}`, `Fallback: ${labor.fallback}`, `Promotion: ${labor.promotion}`, "");
lines.push(`## Quote reply classification (validation only; no training job)`, "", `${replies.split.heldout.length} held-out, ${replies.split.authoring.length} authoring, ${replies.split.duplicates.length} duplicate dropped.`, "");
for (const arm of replies.arms) lines.push(`- ${arm.arm}: ${arm.ran ? `${arm.correct}/${arm.total} (${pct(arm.accuracy)}), abstained ${arm.abstained}` : arm.why}`);
lines.push("", `## Agents`, "");
for (const area of m.AGENT_AREAS) lines.push(`- ${area.label}: ${area.support.replace("_", " ")}. ${area.gap ?? ""}`);
const notice = m.privacyPosition();
lines.push("", `## Data use`, "", `Privacy notice ${notice.versionId}: "${notice.training}"`, `Fitting on company records: not allowed. ${m.COMPANY_RECORD_FITTING.why}`, "");

const markdown = lines.join("\n");
const outPath = flag("--out");
const jsonPath = flag("--json");
if (outPath) writeFileSync(outPath, markdown);
if (jsonPath) writeFileSync(jsonPath, JSON.stringify({ split, quote: { deltas: result.deltas, baseline: { release: result.baseline.release, metrics: result.baseline.metrics }, candidate: { release: result.candidate.release, metrics: result.candidate.metrics }, changed: result.changed, verdict: result.verdict }, labor, replies: replies.arms }, null, 2));
process.stdout.write(markdown + "\n");
process.exitCode = result.candidate.release.passed && result.baseline.release.passed ? 0 : 1;
