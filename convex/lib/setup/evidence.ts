/**
 * What setup's work actually left, read back from the records themselves. A task saying it finished is not evidence:
 * the draft may have been deleted, published, or changed since, or belong to someone who can't open it. Every output is
 * looked up in this company, and one that is gone is reported as gone, never counted.
 */
import type { Doc, Id, TableNames } from "../../_generated/dataModel";
import type { QueryCtx } from "../../_generated/server";
import { outputKey, outputRole, type OutputRole } from "../activation/outputs";
import type { Output } from "../activation/schema";
import type { Snapshot } from "../activation/plan";
import { memberMayUse, type Area } from "../areas";
import type { Role } from "../roles";
import { salesSettings } from "../sales/settings";
import { DECISION_FIX } from "./registry";

export type EvidenceState =
  /** A draft nobody has reviewed or published. */
  | "draft"
  /** A person reviewed, approved or confirmed it. */
  | "reviewed"
  /** Live: customers, applicants or visits see or use it. */
  | "published"
  /** A choice waiting for the Owner. */
  | "decision"
  /** A choice already made. */
  | "decided"
  /** What a check found. Shown, never counted as finished work. */
  | "info";

export type Evidence = {
  key: string;
  kind: string;
  role: OutputRole;
  label: string;
  href: string;
  state: EvidenceState;
  /** Whether setup made it, or found it already there and left it as it was. */
  made: "new" | "existing";
  /** Marks for the Owner: what is still open on it. */
  notes: string[];
  count: number | null;
  updatedAt: number | null;
  /** The direct fix for a decision, when there is one. */
  fix: { label: string; href: string } | null;
};

export type Viewer = { role: Role; member: Pick<Doc<"members">, "areas"> };

/** The part of the business a result belongs to: a member limited to other areas isn't given a link they would be refused. */
const AREA_OF: Record<string, Area | undefined> = { hiring_role: "recruiting", role_document: "recruiting", applicants: "recruiting" };

export const mayOpen = (viewer: Viewer, kind: string) => memberMayUse(viewer.member, viewer.role, AREA_OF[kind]);

async function own<T extends TableNames>(ctx: QueryCtx, companyId: Id<"companies">, table: T, id: string): Promise<Doc<T> | null> {
  const found = ctx.db.normalizeId(table, id);
  const row = found ? await ctx.db.get(found) : null;
  return row && (row as { companyId?: Id<"companies"> }).companyId === companyId ? (row as Doc<T>) : null;
}

type Read = { state: EvidenceState; label?: string; updatedAt?: number; count?: number } | null;

const REVIEWED_AGREEMENT = ["approved", "sent", "partially_signed", "signed"];

/** The record as it is now, or null when it is gone, archived, closed or another company's. */
async function readRecord(ctx: QueryCtx, company: Doc<"companies">, output: Output, snapshot: Snapshot): Promise<Read> {
  const { table, id } = output.ref;
  switch (table) {
    case "services": {
      const row = await own(ctx, company._id, "services", id);
      return !row || row.status === "archived" ? null : { state: row.status === "active" ? "published" : "draft", label: row.name };
    }
    case "bookingExperiences": {
      const row = await own(ctx, company._id, "bookingExperiences", id);
      return !row || row.status === "archived" ? null : { state: row.status === "published" ? "published" : "draft", label: row.name, updatedAt: row.updatedAt };
    }
    case "agreements": {
      const row = await own(ctx, company._id, "agreements", id);
      return !row || row.archivedAt !== undefined || row.workflow === "withdrawn" ? null : { state: REVIEWED_AGREEMENT.includes(row.workflow) ? "reviewed" : "draft", label: row.title, updatedAt: row.updatedAt };
    }
    case "hiringNeeds": {
      const row = await own(ctx, company._id, "hiringNeeds", id);
      return !row || row.status === "closed" ? null : { state: row.status === "open" ? "published" : "draft", label: `${row.title}: role and application form` };
    }
    case "marketingCampaigns": {
      const row = await own(ctx, company._id, "marketingCampaigns", id);
      return !row || row.state === "archived" ? null : { state: row.state === "launched" || row.state === "ended" ? "published" : row.state === "approved" ? "reviewed" : "draft", label: row.name, updatedAt: row.updatedAt };
    }
    case "prospectorSettings": {
      const row = await own(ctx, company._id, "prospectorSettings", id);
      return !row || row.status === "not_started" ? null : { state: row.status === "active" ? "reviewed" : "draft", updatedAt: row.updatedAt };
    }
    case "qualityStandards": {
      const row = await own(ctx, company._id, "qualityStandards", id);
      return !row || row.status === "superseded" || row.status === "retired" ? null : { state: row.status === "published" ? "published" : "draft", label: row.name, updatedAt: row.updatedAt };
    }
    case "tasks": {
      const row = await own(ctx, company._id, "tasks", id);
      return !row ? null : { state: row.status === "done" || row.status === "cancelled" ? "decided" : "decision", label: row.title };
    }
    case "salesActions": {
      const row = await own(ctx, company._id, "salesActions", id);
      return !row ? null : { state: output.kind === "follow_ups_sent" ? "info" : row.status === "prepared" || row.status === "awaiting_approval" ? "draft" : "decided" };
    }
    case "retentionCases": {
      const row = await own(ctx, company._id, "retentionCases", id);
      return !row ? null : { state: row.status === "needs_attention" || row.status === "needs_context" ? "decision" : "decided", label: row.title };
    }
    case "retentionSignals": {
      const row = await own(ctx, company._id, "retentionSignals", id);
      return !row ? null : { state: row.status === "open" ? "decision" : "decided" };
    }
    case "applications":
      return (await own(ctx, company._id, "applications", id)) ? { state: "info" } : null;
    case "jobs":
      // Counted again now: a visit covered since then is no longer something to act on.
      return { state: "info", count: snapshot.dispatch.uncoveredJobs };
    case "companies": {
      if (id !== company._id) return null;
      if (output.kind === "proposed_answers") {
        const sales = salesSettings(company);
        return sales.proposedAnswers.length ? { state: "draft", count: sales.proposedAnswers.length } : sales.answers.length ? { state: "reviewed", count: sales.answers.length } : null;
      }
      if (output.kind === "follow_up_plan") {
        const plan = company.retention?.followUpPlan;
        return plan ? { state: plan.reviewedAt !== undefined ? "reviewed" : "draft", updatedAt: plan.updatedAt, count: snapshot.recurring?.oneTimeCustomers ?? plan.eligible } : null;
      }
      return { state: "info" };
    }
    default:
      return null;
  }
}

/** One output, verified. Null when its record is gone. */
export async function verifyOutput(ctx: QueryCtx, company: Doc<"companies">, output: Output, snapshot: Snapshot, viewer: Viewer): Promise<Evidence | null> {
  const read = await readRecord(ctx, company, output, snapshot);
  if (!read) return null;
  if (!mayOpen(viewer, output.kind)) return null;
  const task = output.ref.table === "tasks" ? await own(ctx, company._id, "tasks", output.ref.id) : null;
  const count = read.count ?? output.count ?? null;
  return {
    key: outputKey(output),
    kind: output.kind,
    role: outputRole(output.kind),
    label: output.ref.table === "companies" || !read.label ? output.ref.label : read.label,
    href: output.ref.href,
    state: read.state,
    made: output.created ? "new" : "existing",
    notes: output.flags ?? [],
    count,
    updatedAt: read.updatedAt ?? null,
    fix: task?.key ? (DECISION_FIX[task.key] ?? null) : null,
  };
}

/** Something the Owner can open and act on now. A finding counts only when it names something to act on. */
export function isOpenWork(row: Pick<Evidence, "role" | "state" | "kind" | "count">): boolean {
  if (row.role === "finding") return (row.kind === "coverage_plan" || row.kind === "applicants") && (row.count ?? 0) > 0;
  return row.state === "draft" || row.state === "decision";
}
/** Work that exists and is dealt with: published, reviewed, or a decision already made. */
export const isSettled = (row: Pick<Evidence, "role" | "state">) => row.role !== "finding" && (row.state === "published" || row.state === "reviewed" || row.state === "decided");
