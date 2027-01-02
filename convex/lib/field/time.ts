/**
 * A cleaner's time on a visit: check-in opens a work session, check-out closes it, and breaks sit inside it.
 * Each cleaner keeps their own record: a crew lead's submission never writes a teammate's time.
 *
 * What is never done here: approve pay, deduct anything, or conclude anything about a cleaner from a position,
 * a short or long session, or a missing check-out. A missing check-out is a flag for a person and a request
 * for the cleaner to correct, never an invented end time. Time is a record; Team Pay reads it and the Owner
 * still approves every earning (lib/finance/teamPay.ts).
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { userError } from "../errors";
import { recordEvent, type Actor } from "../events";
import { clock } from "../time";
import { knownFirstName } from "../greeting";
import type { TimeVia } from "./schema";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** The longest a single session can be, start to end. Anything longer is a typo, not a shift. */
export const MAX_SESSION_HOURS = 16;
/** After the visit's end, an open session is flagged as a missing check-out after this long, by default. */
export const DEFAULT_CHECKOUT_GRACE_HOURS = 2;
/** A phone-reported time further than this from the server's receipt is kept as reported, but never trusted for ordering. */
const REPORTED_SKEW = 12 * HOUR;

type Ctx = QueryCtx | MutationCtx;
export type Position = { lat?: number; lng?: number; accuracyM?: number };
export type Entry = Doc<"timeEntries">;

function cleanPosition(position: Position | undefined): Entry["startPosition"] {
  if (!position) return undefined;
  const { lat, lng, accuracyM } = position;
  if (typeof lat !== "number" || typeof lng !== "number" || !Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) return undefined;
  return { lat, lng, ...(typeof accuracyM === "number" && Number.isFinite(accuracyM) && accuracyM >= 0 ? { accuracyM: Math.round(accuracyM) } : {}) };
}

function cleanReported(at: number | undefined, now: number): number | undefined {
  if (typeof at !== "number" || !Number.isFinite(at)) return undefined;
  if (Math.abs(at - now) > REPORTED_SKEW) return undefined;
  // Within a minute of receipt there is nothing to keep apart.
  return Math.abs(at - now) < MINUTE ? undefined : Math.round(at);
}

export async function assignmentEntries(ctx: Ctx, assignment: Pick<Doc<"assignments">, "_id" | "companyId">): Promise<Entry[]> {
  return ctx.db
    .query("timeEntries")
    .withIndex("by_company_assignment", (q) => q.eq("companyId", assignment.companyId).eq("assignmentId", assignment._id))
    .take(100);
}

/** The cleaner's open work session on any visit, newest first. */
export async function openWorkFor(ctx: Ctx, companyId: Id<"companies">, cleanerId: Id<"cleaners">): Promise<Entry | null> {
  const recent = await ctx.db
    .query("timeEntries")
    .withIndex("by_company_cleaner", (q) => q.eq("companyId", companyId).eq("cleanerId", cleanerId))
    .order("desc")
    .take(30);
  return recent.find((row) => row.kind === "work" && row.endedAt === undefined) ?? null;
}

export type TimeSummary = {
  workMinutes: number;
  breakMinutes: number;
  /** Work minus breaks. */
  netMinutes: number;
  openWork: boolean;
  openBreak: boolean;
  /** At least one work session, and every session and break is closed. */
  complete: boolean;
  sessions: number;
};

/** Pure: adds up a record. Open sessions count nothing, because their end is not known. */
export function summarize(entries: Pick<Entry, "kind" | "startedAt" | "endedAt">[]): TimeSummary {
  let work = 0;
  let rest = 0;
  for (const row of entries) {
    if (row.endedAt === undefined || row.endedAt <= row.startedAt) continue;
    const minutes = (row.endedAt - row.startedAt) / MINUTE;
    if (row.kind === "work") work += minutes;
    else rest += minutes;
  }
  const openWork = entries.some((row) => row.kind === "work" && row.endedAt === undefined);
  const openBreak = entries.some((row) => row.kind === "break" && row.endedAt === undefined);
  const sessions = entries.filter((row) => row.kind === "work").length;
  return { workMinutes: Math.round(work), breakMinutes: Math.round(rest), netMinutes: Math.max(0, Math.round(work - rest)), openWork, openBreak, complete: sessions > 0 && !openWork && !openBreak, sessions };
}

async function event(ctx: MutationCtx, entry: Entry, type: string, actor: Actor, data: Record<string, string | number | boolean | null> = {}) {
  await recordEvent(ctx, { companyId: entry.companyId, type, actor, subject: { table: "timeEntries", id: entry._id }, data: { jobId: entry.jobId, assignmentId: entry.assignmentId, cleanerId: entry.cleanerId, kind: entry.kind, ...data } });
}

/** Where a time action came from, read from who acted. */
export function viaOf(actor: Actor): TimeVia {
  return actor.kind === "cleaner" ? "link" : actor.kind === "cleaner_account" ? "my_work" : "office";
}

type Loaded = { assignment: Doc<"assignments">; job: Doc<"jobs">; company: Doc<"companies">; cleaner: Doc<"cleaners"> };

/**
 * Refuses a second running session elsewhere: a cleaner cannot be on the clock at two visits. The office can
 * correct the record if it was a mistake.
 */
async function refuseOverlap(ctx: MutationCtx, loaded: Loaded) {
  const open = await openWorkFor(ctx, loaded.company._id, loaded.cleaner._id);
  if (!open || open.assignmentId === loaded.assignment._id) return;
  const other = await ctx.db.get(open.jobId);
  const customer = other ? await ctx.db.get(other.customerId) : null;
  throw userError(
    `You are still checked in at ${customer ? `${knownFirstName(customer.name) ?? customer.name}'s` : "another"} visit since ${clock(open.startedAt, loaded.company.timezone)}. Check out there first, or ask the office to correct your time.`,
    "invalid",
  );
}

/** Opens a work session for this assignment. Called by check-in, and by "back on site" after a check-out. */
export async function startWork(ctx: MutationCtx, loaded: Loaded, input: { via: TimeVia; position?: Position; reportedAt?: number; actor: Actor }): Promise<Entry> {
  const entries = await assignmentEntries(ctx, loaded.assignment);
  const open = entries.find((row) => row.kind === "work" && row.endedAt === undefined);
  if (open) return open;
  await refuseOverlap(ctx, loaded);
  const now = Date.now();
  const entryId = await ctx.db.insert("timeEntries", {
    companyId: loaded.company._id,
    jobId: loaded.job._id,
    assignmentId: loaded.assignment._id,
    cleanerId: loaded.cleaner._id,
    kind: "work",
    startedAt: now,
    reportedStartAt: cleanReported(input.reportedAt, now),
    startVia: input.via,
    startPosition: cleanPosition(input.position),
    revision: 1,
    createdAt: now,
    updatedAt: now,
  });
  const entry = (await ctx.db.get(entryId))!;
  await event(ctx, entry, "time.work_started", input.actor, { withPosition: entry.startPosition !== undefined });
  return entry;
}

/** Ends the open break (if any) and the open work session. Refused when nothing is open. */
export async function checkOut(ctx: MutationCtx, loaded: Loaded, input: { via: TimeVia; position?: Position; reportedAt?: number; actor: Actor }): Promise<{ status: "checked_out" | "already_checked_out"; at: number }> {
  const entries = await assignmentEntries(ctx, loaded.assignment);
  const open = entries.find((row) => row.kind === "work" && row.endedAt === undefined);
  if (!open) {
    const last = entries.filter((row) => row.kind === "work").sort((a, b) => b.startedAt - a.startedAt)[0];
    if (last?.endedAt !== undefined) return { status: "already_checked_out", at: last.endedAt };
    throw userError("You are not checked in on this visit.");
  }
  const now = Date.now();
  const reported = cleanReported(input.reportedAt, now);
  for (const row of entries.filter((entry) => entry.kind === "break" && entry.endedAt === undefined)) {
    await ctx.db.patch(row._id, { endedAt: now, reportedEndAt: reported, endVia: input.via, revision: row.revision + 1, updatedAt: now });
    await event(ctx, row, "time.break_ended", input.actor, { byCheckOut: true });
  }
  await ctx.db.patch(open._id, { endedAt: now, reportedEndAt: reported, endVia: input.via, endPosition: cleanPosition(input.position), flag: open.flag === "checkout_missing" ? undefined : open.flag, revision: open.revision + 1, updatedAt: now });
  await event(ctx, open, "time.work_ended", input.actor, { minutes: Math.round((now - open.startedAt) / MINUTE) });
  return { status: "checked_out", at: now };
}

/**
 * Submitting the visit is the cleaner saying they are done: a session still open ends then, unless they
 * checked out earlier. Only this cleaner's own session; a teammate's record is never touched.
 */
export async function endByCompletion(ctx: MutationCtx, loaded: Loaded, actor: Actor): Promise<void> {
  const entries = await assignmentEntries(ctx, loaded.assignment);
  if (!entries.some((row) => row.endedAt === undefined)) return;
  const now = Date.now();
  for (const row of entries.filter((entry) => entry.endedAt === undefined)) {
    await ctx.db.patch(row._id, { endedAt: now, endVia: viaOf(actor), flag: row.flag === "checkout_missing" ? undefined : row.flag, revision: row.revision + 1, updatedAt: now });
    await event(ctx, row, row.kind === "work" ? "time.work_ended" : "time.break_ended", actor, { byCompletion: true });
  }
}

export async function startBreak(ctx: MutationCtx, loaded: Loaded, input: { via: TimeVia; reportedAt?: number; actor: Actor }): Promise<{ status: "on_break" | "already_on_break"; at: number }> {
  const entries = await assignmentEntries(ctx, loaded.assignment);
  const work = entries.find((row) => row.kind === "work" && row.endedAt === undefined);
  if (!work) throw userError("Check in before you start a break.");
  const already = entries.find((row) => row.kind === "break" && row.endedAt === undefined);
  if (already) return { status: "already_on_break", at: already.startedAt };
  const now = Date.now();
  const entryId = await ctx.db.insert("timeEntries", { companyId: loaded.company._id, jobId: loaded.job._id, assignmentId: loaded.assignment._id, cleanerId: loaded.cleaner._id, kind: "break", startedAt: now, reportedStartAt: cleanReported(input.reportedAt, now), startVia: input.via, revision: 1, createdAt: now, updatedAt: now });
  await event(ctx, (await ctx.db.get(entryId))!, "time.break_started", input.actor);
  return { status: "on_break", at: now };
}

export async function endBreak(ctx: MutationCtx, loaded: Loaded, input: { via: TimeVia; reportedAt?: number; actor: Actor }): Promise<{ status: "break_ended" | "not_on_break"; at: number }> {
  const entries = await assignmentEntries(ctx, loaded.assignment);
  const open = entries.find((row) => row.kind === "break" && row.endedAt === undefined);
  const now = Date.now();
  if (!open) return { status: "not_on_break", at: now };
  await ctx.db.patch(open._id, { endedAt: now, reportedEndAt: cleanReported(input.reportedAt, now), endVia: input.via, revision: open.revision + 1, updatedAt: now });
  await event(ctx, open, "time.break_ended", input.actor);
  return { status: "break_ended", at: now };
}

// ── Corrections ───────────────────────────────────────────────────────────────────────────────────

/** How far ahead of the server's clock a recorded time may be, for a cleaner and the office alike: a phone running fast. */
const FUTURE_LEEWAY = 5 * MINUTE;

function checkTimes(job: Doc<"jobs">, startedAt: number | undefined, endedAt: number | undefined, now: number) {
  for (const at of [startedAt, endedAt]) {
    if (at === undefined) continue;
    if (!Number.isFinite(at)) throw userError("That time is not valid.");
    if (at > now + FUTURE_LEEWAY) throw userError("A time can't be in the future.");
    if (at < job.startsAt - 6 * HOUR || at > job.endsAt + 24 * HOUR) throw userError("That time is too far from the visit. Check the date.");
  }
  if (startedAt !== undefined && endedAt !== undefined) {
    if (endedAt <= startedAt) throw userError("The end has to be after the start.");
    if (endedAt - startedAt > MAX_SESSION_HOURS * HOUR) throw userError(`A session can't be longer than ${MAX_SESSION_HOURS} hours.`);
  }
}

/**
 * A session or break, added or given new times, may not overlap another of the same kind on this cleaner's record for
 * the visit: Team Pay would count the same minutes twice. Checked when it is asked for and again when it is approved,
 * against the record as it is then. An open session runs on, so anything after its start overlaps. `own` is the entry
 * being corrected, which never clashes with itself.
 */
async function refuseOverlapping(ctx: Ctx, assignment: Pick<Doc<"assignments">, "_id" | "companyId">, kind: "work" | "break", startedAt: number, endedAt: number | undefined, timezone: string, own?: Id<"timeEntries">) {
  const recorded = await assignmentEntries(ctx, assignment);
  const clash = recorded.find((row) => row._id !== own && row.kind === kind && row.startedAt < (endedAt ?? Infinity) && (row.endedAt === undefined || row.endedAt > startedAt));
  if (!clash) return;
  const what = kind === "work" ? "work session" : "break";
  const span = clash.endedAt === undefined ? `since ${clock(clash.startedAt, timezone)}, still open` : `${clock(clash.startedAt, timezone)} to ${clock(clash.endedAt, timezone)}`;
  throw userError(`That time overlaps a ${what} already recorded on this visit (${span}). Correct that ${what} instead, or give a time that doesn't overlap it.`);
}

/**
 * A cleaner asks to change their own time: an entry's start or end, or a session or break that was never
 * recorded. Nothing changes until a person approves it.
 */
export async function requestCorrection(
  ctx: MutationCtx,
  loaded: Pick<Loaded, "assignment" | "job" | "company" | "cleaner">,
  input: { entryId?: Id<"timeEntries">; kind: "work" | "break"; startedAt?: number; endedAt?: number; reason: string; via: TimeVia; actor: Actor },
): Promise<Doc<"timeCorrections">> {
  const reason = input.reason.trim().slice(0, 500);
  if (reason.length < 3) throw userError("Say what the right time is, and why.");
  const now = Date.now();
  let entry: Entry | null = null;
  if (input.entryId) {
    entry = await ctx.db.get(input.entryId);
    if (!entry || entry.companyId !== loaded.company._id || entry.assignmentId !== loaded.assignment._id) throw userError("That time entry is not part of this visit.", "not_found");
  } else if (input.startedAt === undefined || input.endedAt === undefined) {
    throw userError("For time that was never recorded, give both the start and the end.");
  }
  const startedAt = input.startedAt ?? entry?.startedAt;
  const endedAt = input.endedAt ?? entry?.endedAt;
  if (input.startedAt === undefined && input.endedAt === undefined) throw userError("Give the time that should change.");
  checkTimes(loaded.job, startedAt, endedAt, now);
  await refuseOverlapping(ctx, loaded.assignment, entry?.kind ?? input.kind, startedAt!, endedAt, loaded.company.timezone, entry?._id);
  const pending = (
    await ctx.db
      .query("timeCorrections")
      .withIndex("by_company_assignment", (q) => q.eq("companyId", loaded.company._id).eq("assignmentId", loaded.assignment._id))
      .take(50)
  ).find((row) => row.status === "pending" && (row.entryId ?? null) === (entry?._id ?? null) && row.kind === (entry?.kind ?? input.kind));
  if (pending) throw userError("A correction for this time is already waiting for the office. They will answer it first.");
  const correctionId = await ctx.db.insert("timeCorrections", {
    companyId: loaded.company._id,
    jobId: loaded.job._id,
    assignmentId: loaded.assignment._id,
    cleanerId: loaded.cleaner._id,
    entryId: entry?._id,
    entryRevision: entry?.revision,
    kind: entry?.kind ?? input.kind,
    requested: { startedAt: input.startedAt, endedAt: input.endedAt },
    reason,
    status: "pending",
    via: input.via,
    requestedAt: now,
  });
  await recordEvent(ctx, { companyId: loaded.company._id, type: "time.correction_requested", actor: input.actor, subject: { table: "timeCorrections", id: correctionId }, data: { jobId: loaded.job._id, assignmentId: loaded.assignment._id, entryId: entry?._id ?? null } });
  return (await ctx.db.get(correctionId))!;
}

/** Applies a correction to its entry (or makes the missing entry), checking the entry has not changed since. */
async function apply(ctx: MutationCtx, correction: Doc<"timeCorrections">, now: number): Promise<{ before?: { startedAt: number; endedAt?: number }; after: { startedAt: number; endedAt?: number }; entryId: Id<"timeEntries"> }> {
  const record = { _id: correction.assignmentId, companyId: correction.companyId };
  const timezone = (await ctx.db.get(correction.companyId))?.timezone ?? "UTC";
  if (correction.entryId) {
    const entry = await ctx.db.get(correction.entryId);
    if (!entry) throw userError("The time entry no longer exists.");
    if (correction.entryRevision !== undefined && entry.revision !== correction.entryRevision) throw userError("The time entry changed after this request was made. Decline it and ask for a new one, or correct the time yourself.");
    const before = { startedAt: entry.startedAt, endedAt: entry.endedAt };
    const after = { startedAt: correction.requested.startedAt ?? entry.startedAt, endedAt: correction.requested.endedAt ?? entry.endedAt };
    if (after.endedAt !== undefined && after.endedAt <= after.startedAt) throw userError("The end has to be after the start.");
    await refuseOverlapping(ctx, record, entry.kind, after.startedAt, after.endedAt, timezone, entry._id);
    await ctx.db.patch(entry._id, { startedAt: after.startedAt, endedAt: after.endedAt, flag: after.endedAt !== undefined && entry.flag === "checkout_missing" ? undefined : entry.flag, revision: entry.revision + 1, updatedAt: now });
    return { before, after, entryId: entry._id };
  }
  const after = { startedAt: correction.requested.startedAt!, endedAt: correction.requested.endedAt! };
  await refuseOverlapping(ctx, record, correction.kind, after.startedAt, after.endedAt, timezone);
  const entryId = await ctx.db.insert("timeEntries", { companyId: correction.companyId, jobId: correction.jobId, assignmentId: correction.assignmentId, cleanerId: correction.cleanerId, kind: correction.kind, startedAt: after.startedAt, endedAt: after.endedAt, startVia: "office", endVia: "office", revision: 1, createdAt: now, updatedAt: now });
  return { after, entryId };
}

/** A person approves or declines a cleaner's correction. Approval changes the entry and keeps what it was. */
export async function decideCorrection(ctx: MutationCtx, correction: Doc<"timeCorrections">, input: { approve: boolean; note?: string; memberId: Id<"members"> }): Promise<void> {
  if (correction.status !== "pending") throw userError("This correction was already decided.");
  const now = Date.now();
  const note = input.note?.trim().slice(0, 500) || undefined;
  if (!input.approve) {
    if (!note) throw userError("Say why you are declining it, so the cleaner knows.");
    await ctx.db.patch(correction._id, { status: "declined", decision: { by: input.memberId, at: now, note } });
  } else {
    const applied = await apply(ctx, correction, now);
    await ctx.db.patch(correction._id, { status: "approved", decision: { by: input.memberId, at: now, note }, before: applied.before, after: applied.after, entryId: applied.entryId });
  }
  await recordEvent(ctx, { companyId: correction.companyId, type: input.approve ? "time.correction_approved" : "time.correction_declined", actor: { kind: "member", memberId: input.memberId }, subject: { table: "timeCorrections", id: correction._id }, data: { jobId: correction.jobId, assignmentId: correction.assignmentId } });
}

/** An Owner or Manager corrects a time record directly. It is recorded as an approved correction with a reason. */
export async function officeCorrect(
  ctx: MutationCtx,
  loaded: Pick<Loaded, "assignment" | "job" | "company" | "cleaner">,
  input: { entryId?: Id<"timeEntries">; kind: "work" | "break"; startedAt?: number; endedAt?: number; reason: string; memberId: Id<"members"> },
): Promise<Doc<"timeCorrections">> {
  const reason = input.reason.trim().slice(0, 500);
  if (reason.length < 3) throw userError("Say why the time is being corrected.");
  const now = Date.now();
  let entry: Entry | null = null;
  if (input.entryId) {
    entry = await ctx.db.get(input.entryId);
    if (!entry || entry.companyId !== loaded.company._id || entry.assignmentId !== loaded.assignment._id) throw userError("That time entry is not part of this visit.", "not_found");
  } else if (input.startedAt === undefined || input.endedAt === undefined) throw userError("Give both the start and the end.");
  // The office is held to the cleaner's rule: nothing more than a few minutes ahead of now.
  checkTimes(loaded.job, input.startedAt ?? entry?.startedAt, input.endedAt ?? entry?.endedAt, now);
  const correctionId = await ctx.db.insert("timeCorrections", { companyId: loaded.company._id, jobId: loaded.job._id, assignmentId: loaded.assignment._id, cleanerId: loaded.cleaner._id, entryId: entry?._id, entryRevision: entry?.revision, kind: entry?.kind ?? input.kind, requested: { startedAt: input.startedAt, endedAt: input.endedAt }, reason, status: "pending", via: "office", byMember: input.memberId, requestedAt: now });
  const correction = (await ctx.db.get(correctionId))!;
  const applied = await apply(ctx, correction, now);
  await ctx.db.patch(correctionId, { status: "approved", decision: { by: input.memberId, at: now }, before: applied.before, after: applied.after, entryId: applied.entryId });
  await recordEvent(ctx, { companyId: loaded.company._id, type: "time.corrected_by_office", actor: { kind: "member", memberId: input.memberId }, subject: { table: "timeCorrections", id: correctionId }, data: { jobId: loaded.job._id, assignmentId: loaded.assignment._id } });
  return (await ctx.db.get(correctionId))!;
}

/**
 * Flags work sessions still open well after their visit ended: the cleaner probably forgot to check out. The
 * flag asks for a correction; it never closes the session with a guessed time. Paged, so it keeps up at any size.
 */
export async function flagMissingCheckouts(ctx: MutationCtx, now: number, limit = 200): Promise<number> {
  const rows = await ctx.db
    .query("timeEntries")
    .withIndex("by_kind_open", (q) => q.eq("kind", "work").eq("endedAt", undefined).eq("flag", undefined).lt("startedAt", now - HOUR))
    .take(limit);
  let flagged = 0;
  for (const row of rows) {
    const job = await ctx.db.get(row.jobId);
    const company = await ctx.db.get(row.companyId);
    if (!job || !company) continue;
    const grace = (company.fieldOps?.checkoutGraceHours ?? DEFAULT_CHECKOUT_GRACE_HOURS) * HOUR;
    if (now < job.endsAt + grace && now - row.startedAt < MAX_SESSION_HOURS * HOUR) continue;
    await ctx.db.patch(row._id, { flag: "checkout_missing", updatedAt: now });
    await event(ctx, row, "time.checkout_missing", { kind: "system" });
    flagged += 1;
  }
  return flagged;
}
