/**
 * What an answer rests on, read from Selestial's own records (docs/agents/collaboration.md, "Evidence"). A model writes
 * the words of its reply; it never says how good they are:
 *
 *   - what was looked at comes from the run's own log (agentRunSteps) and the checks Selestial ran for the question;
 *   - a figure is verified only when a look-up or a check in that run gave the same figure under the same name. One that
 *     contradicts the check is refused, so an answer can't say 8 of 8 over a schedule that says 6;
 *   - what was done comes from the log too: "actions" are the steps really carried out, usually none;
 *   - a customer's or an applicant's words are a report, whatever record they were read from.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { recheckCoverage, sameCoverage, WEEKDAY_NAMES } from "../../lib/dispatch/recurring";
import { stableHash } from "../../lib/chat/fields";
import type { Agent } from "../../lib/statuses";
import { innerCall, stepWords } from "../runtime/stepWords";
import { metricWords } from "./metric";
import type { Check, Evidence, Finding } from "./schema";
import { messagesFor, type Request } from "./store";

type Ctx = QueryCtx | MutationCtx;

/** Look-ups that mostly carry what someone outside the company wrote. */
const REPORTS: ReadonlySet<string> = new Set(["read_care_request", "list_care_requests", "read_client_conversation", "read_client_history", "read_import_findings", "get_client_history", "list_google_reviews", "read_applicant_brief"]);
/** Reading memory, messages or other agents' work is not looking at a record. */
const NOT_EVIDENCE: ReadonlySet<string> = new Set(["recall", "get_agent_activity", "get_agent_status", "get_shared_context", "search_saved_drafts", "calculate"]);

/** Volatile facts older than this are said to be possibly out of date. */
export const STALE_EVIDENCE_MS = 60 * 60_000;

const okOutput = (output: string | undefined) => output !== undefined && output.startsWith('{"ok":true');

export async function runSteps(ctx: Ctx, run: Pick<Doc<"agentRuns">, "_id">): Promise<Doc<"agentRunSteps">[]> {
  return ctx.db
    .query("agentRunSteps")
    .withIndex("by_run_index", (q) => q.eq("runId", run._id))
    .take(300);
}

/** Every look-up in the run that found something, as evidence. */
export function evidenceOf(steps: readonly Doc<"agentRunSteps">[]): Evidence[] {
  const out: Evidence[] = [];
  const seen = new Set<string>();
  for (const step of steps) {
    if (step.kind !== "tool" || step.decision !== "read" || !okOutput(step.output)) continue;
    const call = innerCall(step.tool ?? "", parse(step.input));
    if (NOT_EVIDENCE.has(call.name)) continue;
    const words = stepWords({ tool: step.tool ?? null, decision: "read", why: null, input: step.input ?? null, output: step.output ?? null });
    const label = words.detail ? `${words.title}: ${words.detail}` : words.title;
    if (seen.has(label)) continue;
    seen.add(label);
    out.push({ kind: REPORTS.has(call.name) ? "reported" : "verified", label, ref: { table: "agentRunSteps", id: step._id }, asOf: step.at });
  }
  return out.slice(0, 12);
}

/** What the run carried out while answering. Its own replies and questions are the conversation, not an action. */
export function actionsOf(steps: readonly Doc<"agentRunSteps">[]): string[] {
  const quiet = new Set(["reply_to_agent", "request_clarification", "ask_agent", "share_context", "remember", "subscribe_to_event", "cancel_subscription"]);
  return steps
    .filter((step) => step.kind === "tool" && (step.decision === "executed" || step.decision === "executed_reported") && !quiet.has(step.tool ?? ""))
    .map((step) => {
      const words = stepWords({ tool: step.tool ?? null, decision: step.decision ?? null, why: null, input: step.input ?? null, output: step.output ?? null });
      return words.detail ? `${words.title}: ${words.detail}` : words.title;
    });
}

/**
 * What earlier runs of the same piece of work already carried out. Each try is a fresh run with no memory of the last, so it
 * is told, and a hand-over is closed on what all of them did.
 */
export async function doneBefore(ctx: Ctx, work: { companyId: Id<"companies">; agent: Agent; entityKey: string; mine: (run: Doc<"agentRuns">) => boolean }): Promise<string[]> {
  const runs = await ctx.db
    .query("agentRuns")
    .withIndex("by_company_agent_entity", (q) => q.eq("companyId", work.companyId).eq("agent", work.agent).eq("entityKey", work.entityKey))
    .order("desc")
    .take(20);
  const out: string[] = [];
  for (const run of runs.reverse()) if (work.mine(run)) out.push(...actionsOf(await runSteps(ctx, run)));
  return [...new Set(out)].slice(0, 12);
}

function parse(json: string | undefined): unknown {
  try {
    return json ? JSON.parse(json) : null;
  } catch {
    return null;
  }
}

type Figure = { value: number | string; outOf?: number };

/** A check's figures by name: "fridaysFullyCovered" 6 of 8. */
export function figuresOf(check: Check): Map<string, Figure> {
  const out = new Map<string, Figure>();
  for (const option of check.options) {
    const day = WEEKDAY_NAMES[option.weekday]!.toLowerCase();
    out.set(`${day}sFullyCovered`, { value: option.covered, outOf: option.outOf });
    out.set(`${day}sUnverified`, { value: option.unverified, outOf: option.outOf });
    out.set(`${day}sSameLead`, { value: option.sameLead.length });
  }
  return out;
}

const DAY_NAMED = WEEKDAY_NAMES.map((name) => new RegExp(`\\b${name.slice(0, 3)}(?:${name.slice(3)})?s?\\b`, "i"));

/**
 * A figure of a check under whatever name the agent gave it: "Fridays 9:00 AM, crew of 2, fully covered" is fridaysFullyCovered.
 * Only when it can be no other: one weekday, counted out of the check's own dates. Then it is held to the check like any other.
 */
function figureNamed(metric: string, finding: { value: number | string; outOf?: number }, known: ReadonlyMap<string, Figure>): string | null {
  if (known.has(metric.toLowerCase())) return metric.toLowerCase();
  const days = WEEKDAY_NAMES.filter((_, index) => DAY_NAMED[index]!.test(metric));
  if (days.length !== 1 || typeof finding.value !== "number" || /gap|short|lead|every date|each date/i.test(metric)) return null;
  const kind = /not confirmed|unconfirmed|unverified|unknown/i.test(metric) ? "unverified" : /cover|full crew|crew .*free|free crew/i.test(metric) ? "fullycovered" : null;
  const name = kind ? `${days[0]!.toLowerCase()}s${kind}` : null;
  return name && known.has(name) && finding.outOf !== undefined && finding.outOf === known.get(name)!.outOf ? name : null;
}

/** Every number and short text a look-up's result carries, by its own key. */
function flat(value: unknown, out: Map<string, Set<string>>, key = "", depth = 0): void {
  if (depth > 5 || value === null || value === undefined) return;
  if (typeof value === "number" || typeof value === "string") {
    if (key && String(value).length <= 80) out.set(key, (out.get(key) ?? new Set()).add(String(value)));
    return;
  }
  if (Array.isArray(value)) for (const item of value.slice(0, 60)) flat(item, out, key, depth + 1);
  else if (typeof value === "object") for (const [name, inner] of Object.entries(value as Record<string, unknown>).slice(0, 80)) flat(inner, out, name, depth + 1);
}

/** The figures as the records support them, and any that contradict a check Selestial ran. */
export function judgeFindings(findings: readonly { metric: string; value: number | string; outOf?: number }[], checks: readonly Check[], steps: readonly Doc<"agentRunSteps">[]): { findings: Finding[]; wrong: string[] } {
  const known = new Map<string, Figure>();
  const names = new Map<string, string>();
  for (const check of checks)
    for (const [name, figure] of figuresOf(check)) {
      known.set(name.toLowerCase(), figure);
      names.set(name.toLowerCase(), name);
    }
  const read = new Map<string, Set<string>>();
  for (const step of steps) if (step.decision === "read" && okOutput(step.output)) flat(parse(step.output), read);
  const wrong: string[] = [];
  const judged = findings.slice(0, 20).map((finding): Finding => {
    const given = finding.metric.trim().slice(0, 80);
    const own = figureNamed(given, finding, known);
    const metric = own ? names.get(own)! : given;
    const checked = own ? known.get(own) : undefined;
    if (checked) {
      if (String(checked.value) !== String(finding.value) || (finding.outOf !== undefined && checked.outOf !== undefined && finding.outOf !== checked.outOf)) wrong.push(`${metric}: the check says ${checked.value}${checked.outOf !== undefined ? ` of ${checked.outOf}` : ""}, not ${finding.value}${finding.outOf !== undefined ? ` of ${finding.outOf}` : ""}`);
      return { metric, value: checked.value, ...(checked.outOf !== undefined ? { outOf: checked.outOf } : {}), support: "verified" };
    }
    const seen = read.get(metric)?.has(String(finding.value)) === true;
    return { metric, value: finding.value, ...(finding.outOf !== undefined ? { outOf: finding.outOf } : {}), support: seen ? "verified" : "suggestion" };
  });
  // Beside a check, what isn't a figure is words: they are in the answer and in the check's own dates, not a figure nobody checked.
  const kept = checks.length ? judged.filter((row) => row.support === "verified" || typeof row.value === "number") : judged;
  return { findings: kept.filter((row, index) => row.support !== "verified" || kept.findIndex((one) => one.metric === row.metric) === index), wrong };
}

/** The checks Selestial ran for this revision of the question, newest last. */
export async function checksFor(ctx: Ctx, request: Request): Promise<{ check: Check; at: number; id: Doc<"agentConversationMessages">["_id"] }[]> {
  const rows = await messagesFor(ctx, request, "check");
  return rows.filter((row) => row.check !== undefined && row.revision === request.revision && !row.outdated).map((row) => ({ check: row.check!, at: row.at, id: row._id }));
}

/** What changed under a check since it was run, or null when it still holds. Read only. */
export async function checkChanged(ctx: Ctx, company: Doc<"companies">, check: Check, now: number): Promise<{ words: string; check: Check } | null> {
  const again = await recheckCoverage(ctx, company, check.ask, now);
  if (again.fingerprint === check.fingerprint) return null;
  return { words: sameCoverage(check.options, again.options) ? "Who is free changed, and the totals did not." : describeChange(check, again), check: again };
}

function describeChange(before: Check, after: Check): string {
  const parts: string[] = [];
  for (const option of after.options) {
    const was = before.options.find((row) => row.weekday === option.weekday);
    if (was && was.covered !== option.covered) parts.push(`${option.label}: ${was.covered} of ${was.outOf} dates were covered, now ${option.covered}`);
  }
  return parts.length ? `${parts.join("; ")}.` : "Who can lead every visit changed.";
}

/** The same figure named by two answers with different values: said, never averaged. */
export function disagreements(answers: readonly { from: string; findings: readonly Finding[] }[]): string[] {
  const by = new Map<string, { from: string; value: string }[]>();
  for (const answer of answers) for (const finding of answer.findings) by.set(finding.metric, [...(by.get(finding.metric) ?? []), { from: answer.from, value: `${finding.value}${finding.outOf !== undefined ? ` of ${finding.outOf}` : ""}` }]);
  const out: string[] = [];
  for (const [metric, rows] of by) if (new Set(rows.map((row) => row.value)).size > 1) out.push(`${metricWords(metric).toLowerCase()} (${rows.map((row) => `${row.from} says ${row.value}`).join(", ")})`);
  return out;
}

export const evidenceKey = (evidence: Evidence) => stableHash([evidence.label, evidence.ref ?? null]);
