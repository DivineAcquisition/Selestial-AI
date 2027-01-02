/**
 * What a cleaner sees and does on one visit, shared by the two ways in: a task link (convex/links.ts, the token
 * is the authorization) and My Work (convex/myWork.ts, the signed-in cleaner's own binding). Both reach the
 * same records through the same functions, so a check made for one is made for the other.
 *
 * The caller has already proved who is acting and which assignment they may act on. Everything here re-reads
 * the assignment and the visit as they are now: a link says who may ask, the record says whether it can be done.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { type AreaOutcome, missingPair, MIN_REASON, photoRefusal, totalsOf } from "../checklist/areas";
import { areaNames, jobAreas, reopenArea } from "../checklist/records";
import { bookedExtras } from "../checklist/customerScope";
import { atSiteClock, facilityOf, shiftWords } from "../commercial/facilities";
import { requiredCrew } from "../dispatch/crew";
import { jobAssignments } from "../dispatch/facts";
import { handOff } from "../dispatch/handoffs";
import { arrivalEndsAt, completionGapList, confirmsAreas, EARLY_CHECK_IN_MINUTES, EARLY_DEPARTURE_MINUTES, jobChecklist, jobEvidence, liveAssignment } from "../dispatch/live";
import { money } from "../dispatch/pay";
import { signedPhotoUrl, signingTime } from "../dispatch/photoLinks";
import { dispatchPolicy } from "../dispatch/policy";
import { forVisit } from "../dispatch/residential";
import { lockoutDraft, roleWords } from "../dispatch/sms";
import { agentSender } from "../messaging/sender";
import { whenWords } from "../dispatch/workflow";
import { notFound, userError } from "../errors";
import { recordEvent, type Actor } from "../events";
import { running } from "../notices/settings";
import { placeLines } from "../properties/requirements";
import { isPreserved } from "../quality/cases";
import { qualityOnEvidence } from "../quality/hooks";
import { agentState } from "../quality/runs";
import { onConcern } from "../quality/workflow";
import { openTask, setTaskState } from "../taskState";
import { discardUpload, freshUpload } from "../uploads";
import { DEFAULT_EMERGENCY, ISSUE_RULES, OWNER_WORDS, responseWords, type IssueOwner } from "./issues";
import type { IssueCategory, IssueUrgency } from "./schema";
import { assignmentEntries, checkOut, endBreak, requestCorrection, startBreak, startWork, summarize, viaOf, type Position } from "./time";
import { admitFile, fileUrl } from "../files/intake";

type Ctx = QueryCtx | MutationCtx;
export type PhotoKind = Doc<"evidence">["kind"];

const MAX_PHOTO_BYTES = 15 * 1024 * 1024;
const MINUTE = 60_000;

/** Who is acting on which assignment, already authorized by the caller. */
export type VisitCaller = {
  company: Doc<"companies">;
  companyId: Id<"companies">;
  assignmentId: Id<"assignments">;
  cleanerId: Id<"cleaners">;
  actor: Actor;
};

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name;

/** The caller's assignment, job and cleaner, all in the caller's company. Anything else is treated as nothing. */
export async function visitRecords(ctx: Ctx, caller: Pick<VisitCaller, "companyId" | "assignmentId" | "cleanerId">) {
  const assignment = await ctx.db.get(caller.assignmentId);
  const job = assignment ? await ctx.db.get(assignment.jobId) : null;
  const cleaner = await ctx.db.get(caller.cleanerId);
  if (!assignment || !job || !cleaner || assignment.companyId !== caller.companyId || job.companyId !== caller.companyId || cleaner.companyId !== caller.companyId || assignment.cleanerId !== cleaner._id) notFound();
  return { assignment, job, cleaner };
}

export type VisitPageState = "active" | "submitted" | "ended" | "expired" | "job_cancelled" | "closed";

/** The page's state from the record. A closed link is the caller's to report ("expired"). */
export function visitState(assignment: Doc<"assignments">, job: Doc<"jobs">): VisitPageState {
  if (job.status === "cancelled") return "job_cancelled";
  if (assignment.status !== "accepted") return "ended";
  if (job.status === "completed") return "closed";
  if (assignment.completion) return "submitted";
  return "active";
}

/**
 * Everything the cleaner needs for the visit. `focused` (a checklist or photos link) leaves out the way in, the
 * pay and the reports. Only ever called while the cleaner is the accepted cleaner and the way in is theirs.
 */
export async function visitDetail(ctx: Ctx, input: { company: Doc<"companies">; assignment: Doc<"assignments">; job: Doc<"jobs">; cleaner: Doc<"cleaners">; focused: boolean; /** A focused link's own task: the checklist, or one kind of photo. It gets that task's photos and no other. */ focus?: { purpose: string; kinds: PhotoKind[] }; asOf?: number }) {
  const { assignment, job: jobDoc, focused, focus } = input;
  const company = await forVisit(ctx, input.company, jobDoc);
  const site = await atSiteClock(ctx, company, jobDoc);
  const policy = dispatchPolicy(company);
  const property = await ctx.db.get(jobDoc.propertyId);
  const customer = await ctx.db.get(jobDoc.customerId);
  const facility = await facilityOf(ctx, jobDoc.companyId, jobDoc.propertyId);
  const crewRows = (await jobAssignments(ctx, jobDoc)).filter((row) => row.status === "accepted");
  const names = new Map<string, string>();
  for (const row of crewRows) names.set(row.cleanerId, firstName((await ctx.db.get(row.cleanerId))?.name ?? "A cleaner"));
  const items = await jobChecklist(ctx, jobDoc);
  const evidence = await jobEvidence(ctx, jobDoc);
  const at = signingTime(input.asOf);
  const areas = await jobAreas(ctx, jobDoc);
  const photosOf = (key: string, kind: "before" | "after") => evidence.filter((row) => row.kind === kind && row.areaKey === key).length;
  const photo = async (row: Doc<"evidence">) => ({ id: row._id, url: (await signedPhotoUrl(row._id, at)) ?? (await fileUrl(ctx, row.storageId)), mine: row.assignmentId === assignment._id, by: names.get(row.cleanerId) ?? "A cleaner", itemId: row.checklistItemId ?? null, areaKey: row.areaKey ?? null, uploadedAt: row.uploadedAt });
  const photos = { before: [] as Awaited<ReturnType<typeof photo>>[], after: [] as Awaited<ReturnType<typeof photo>>[], item: [] as Awaited<ReturnType<typeof photo>>[], issue: [] as Awaited<ReturnType<typeof photo>>[] };
  for (const row of evidence) if (!focus || focus.kinds.includes(row.kind)) photos[row.kind].push(await photo(row));
  const reports = await ctx.db
    .query("jobReports")
    .withIndex("by_company_job", (q) => q.eq("companyId", company._id).eq("jobId", jobDoc._id))
    .take(100);
  const crew = requiredCrew(jobDoc);
  const entries = (await assignmentEntries(ctx, assignment)).sort((a, b) => a.startedAt - b.startedAt);
  const time = summarize(entries);
  const corrections = await ctx.db
    .query("timeCorrections")
    .withIndex("by_company_assignment", (q) => q.eq("companyId", company._id).eq("assignmentId", assignment._id))
    .take(50);
  const lead = crewRows.find((row) => (row.role ?? "lead") === "lead");
  // A photos link opens its photos only: the crew's answers are the checklist's.
  const showsChecklist = !focus || focus.purpose === "checklist";
  const gaps = await completionGapList(ctx, { assignment, job: jobDoc, company });
  // Asked for by Dispatch, or needed by the client's "on the way" notice, which only a cleaner's own word can start.
  const saysLeft = policy.departureLeadMinutes > 0 || (await running(ctx, company._id, "on_the_way")) !== null;
  return {
    serviceType: jobDoc.serviceType,
    /** The clock this visit runs on: the building's, or the company's. Every time on the page is said on it. */
    timezone: site.timezone,
    /** Extras the customer added to this visit, by name. Never what they cost. */
    extras: await bookedExtras(ctx, jobDoc),
    scope: assignment.scope,
    // The visit's instructions carry the way in (access notes and answers), so a focused link leaves them out too.
    instructions: focused ? null : (jobDoc.instructions ?? null),
    ...(await shiftWords(ctx, company, jobDoc)),
    mustFinishBy: jobDoc.hardDeadlineAt ? `${whenWords(jobDoc.hardDeadlineAt, site.timezone)}${site.zone ? ` ${site.zone}` : ""}` : null,
    place: placeLines(jobDoc.placeDetails ?? property?.details),
    startsAt: jobDoc.startsAt,
    arrivalEndsAt: arrivalEndsAt(jobDoc),
    checkInOpensAt: jobDoc.startsAt - EARLY_CHECK_IN_MINUTES * MINUTE,
    customerFirstName: customer ? firstName(customer.name) : null,
    address: property ? { ...property.address, label: property.label ?? null } : null,
    accessInstructions: focused ? null : (property?.accessInstructions ?? null),
    /** What the customer sent from their visit link about getting in. */
    customerAccess: focused ? null : (jobDoc.customerAccess?.text ?? null),
    parking: property?.parking ?? null,
    /** What the building asks of anyone working there (convex/commercialFacilities.ts). Never a code. */
    site: focused || !facility ? null : { entryRules: facility.entryRules ?? null, storage: facility.storage ?? null, equipment: facility.equipment ?? null, safety: facility.safety ?? null },
    crewNotes: focused ? null : (property?.crewNotes ?? null),
    role: roleWords(assignment.role, crew),
    /** On a team, the lead submits the visit's checklist with everyone; each cleaner records their own time. */
    isLead: (assignment.role ?? "lead") === "lead",
    leadName: lead && lead._id !== assignment._id ? (names.get(lead.cleanerId) ?? null) : null,
    crewSize: crew,
    crew: crewRows.map((row) => ({ name: names.get(row.cleanerId) ?? "A cleaner", role: row.role ?? "lead", you: row._id === assignment._id, checkedIn: row.checkIn !== undefined, submitted: row.completion !== undefined })),
    estimatedPay: focused ? null : money(assignment.payCents),
    checkedInAt: assignment.checkIn?.at ?? null,
    late: assignment.late ?? null,
    /** What this cleaner said before arriving, and whether each can be said now. Never a teammate's. */
    before: {
      reconfirmedAt: assignment.reconfirmed?.at ?? null,
      onTheWayAt: assignment.departed?.at ?? null,
      /** The company asks for a reconfirmation the day before, so the page offers it from then. */
      canReconfirm: policy.reconfirmLeadMinutes > 0 && !assignment.checkIn && !assignment.reconfirmed && !assignment.departed && !assignment.late && jobDoc.startsAt > Date.now(),
      /** The company asks if they are on the way, or tells the client when they are, so the page offers it from a few hours before. */
      canSayOnTheWay: saysLeft && !assignment.checkIn && !assignment.departed && jobDoc.startsAt - EARLY_DEPARTURE_MINUTES * MINUTE <= Date.now(),
    },
    completion: assignment.completion ?? null,
    // The office's note when it sent the report back, until this cleaner reports again.
    returned: !assignment.completion && jobDoc.completionReturn ? jobDoc.completionReturn : null,
    checklist: (showsChecklist ? items : []).map((item) => ({ id: item._id, section: item.section ?? null, areaKey: item.areaKey ?? null, label: item.label, instruction: item.instruction ?? null, requiresPhoto: item.requiresPhoto, state: item.state, revision: item.revision ?? 0, skipReason: item.skipReason ?? null, by: item.byCleanerId ? (names.get(item.byCleanerId) ?? "A cleaner") : null, at: item.at ?? null })),
    /** Areas with a rule of their own, with how many photos each has. Empty on an ordinary visit. */
    areas: areas.map((area) => ({
      key: area.key,
      name: area.name,
      photos: area.photos,
      confirm: area.confirm,
      before: photosOf(area.key, "before"),
      after: photosOf(area.key, "after"),
      revision: area.revision ?? 0,
      outcome: showsChecklist && area.outcome ? { status: area.outcome.status, note: area.outcome.note ?? null, by: names.get(area.outcome.byCleanerId) ?? "A cleaner", at: area.outcome.at } : null,
    })),
    confirmsAreas: confirmsAreas(assignment, crewRows),
    photos,
    /** `each`: this many from every cleaner on the visit. Otherwise from the crew together. */
    required: { before: policy.beforePhotosRequired, after: policy.afterPhotosRequired, each: policy.photosPerCleaner && crew > 1 },
    /** Requests and reports, with whether a person has decided. A request alone changes no scope and no price. */
    reports: (focused ? [] : reports).map((row) => {
      const owner = (row.owner ?? (row.category ? ISSUE_RULES[row.category].owner : undefined)) as IssueOwner | undefined;
      return {
        id: row._id,
        kind: row.kind,
        category: row.category ?? null,
        categoryLabel: row.category ? ISSUE_RULES[row.category].label : null,
        urgency: row.urgency ?? null,
        text: row.text,
        status: row.status,
        statusWords: responseWords(row.status, owner),
        owner: owner ? OWNER_WORDS[owner] : null,
        meanwhile: row.category ? ISSUE_RULES[row.category].meanwhile : null,
        decisionNote: row.decisionNote ?? null,
        mine: row.assignmentId === assignment._id,
        at: row.createdAt,
      };
    }),
    /** This cleaner's own time on the visit. Never a teammate's, never pay. */
    time: {
      entries: entries.map((row) => ({ id: row._id, kind: row.kind, startedAt: row.startedAt, endedAt: row.endedAt ?? null, flag: row.flag ?? null })),
      ...time,
      corrections: corrections
        .sort((a, b) => b.requestedAt - a.requestedAt)
        .slice(0, 10)
        .map((row) => ({ id: row._id, kind: row.kind, entryId: row.entryId ?? null, requested: row.requested, reason: row.reason, status: row.status, note: row.decision?.note ?? null, at: row.requestedAt })),
    },
    safety: { phone: company.fieldOps?.safetyPhone ?? null, guidance: company.fieldOps?.emergencyGuidance?.trim() || DEFAULT_EMERGENCY },
    /** What still has to be done before the job can be submitted as complete, in words and by what it is about. */
    beforeSubmit: gaps.map((gap) => gap.text),
    gaps: gaps.map((gap) => ({ code: gap.code, text: gap.text })),
  };
}

export type VisitDetail = Awaited<ReturnType<typeof visitDetail>>;

// ── Actions ───────────────────────────────────────────────────────────────────────────────────────

type ItemState = Doc<"checklistItems">["state"];
const STATE_WORDS: Record<ItemState, string> = { pending: "not done", done: "done", skipped: "skipped" };

/**
 * Marks one checklist item done, skipped with a reason, or not done. Whoever marks it is recorded on it.
 *
 * The first answer stands. `revision` (or, from pages that don't send it, `expected`, the state shown) is what the
 * cleaner's screen had. When the item was answered since, the change is refused and they are told who by, so a
 * teammate's answer, reason and name are never replaced by an older screen. The same answer again changes nothing.
 */
export async function setChecklistItem(ctx: MutationCtx, caller: VisitCaller, args: { itemId: Id<"checklistItems">; state: ItemState; skipReason?: string; expected?: ItemState; revision?: number }) {
  const { assignment, job } = await liveAssignment(ctx, caller.assignmentId);
  if (!assignment.checkIn) throw userError("Check in before you start the checklist.");
  if (assignment.completion) throw userError("You have already submitted this job.");
  const item = await ctx.db.get(args.itemId);
  // An item from another job, or another company, is not this caller's to touch.
  if (!item || item.companyId !== caller.companyId || item.jobId !== job._id) notFound();
  const reason = args.skipReason?.trim().slice(0, 300);
  if (item.state === args.state && (args.state !== "skipped" || item.skipReason === reason)) return null;
  const revision = item.revision ?? 0;
  // A page that says neither may still answer, but never over a teammate's skip and its reason.
  const seen = args.revision !== undefined ? args.revision === revision : args.expected !== undefined ? args.expected === item.state : item.state !== "skipped" || item.byCleanerId === caller.cleanerId;
  if (!seen) {
    const by = item.byCleanerId ? await ctx.db.get(item.byCleanerId) : null;
    throw userError(`${by ? firstName(by.name) : "Someone"} already marked “${item.label}” ${STATE_WORDS[item.state]}${item.state === "skipped" && item.skipReason ? ` (“${item.skipReason}”)` : ""}. Nothing was changed. Your screen is up to date now; check it and try again.`, "conflict");
  }
  if (args.state === "skipped" && (!reason || reason.length < MIN_REASON)) throw userError("Say why this item is skipped.");
  if (args.state === "done" && item.requiresPhoto) {
    const has = (await jobEvidence(ctx, job)).some((row) => row.checklistItemId === item._id);
    if (!has) throw userError("Add the photo for this item first.");
  }
  await ctx.db.patch(item._id, {
    state: args.state,
    skipReason: args.state === "skipped" ? reason : undefined,
    byCleanerId: args.state === "pending" ? undefined : caller.cleanerId,
    at: args.state === "pending" ? undefined : Date.now(),
    revision: revision + 1,
  });
  if (args.state === "pending") await reopenArea(ctx, job, item.areaKey);
  await recordEvent(ctx, { companyId: caller.companyId, type: "job.checklist_item_set", actor: caller.actor, subject: { table: "jobs", id: job._id }, data: { itemId: item._id, state: args.state } });
  await qualityOnEvidence(ctx, job);
  return null;
}

/**
 * The crew lead says how an area was left: complete, partial or not done. Complete needs the area's tasks answered and
 * a before and an after photo of that area; anything else needs a note. Only areas the service's checklist set up this
 * way can be confirmed, and each keeps the first answer the same way a task does.
 */
export async function confirmArea(ctx: MutationCtx, caller: VisitCaller, args: { areaKey: string; status: AreaOutcome; note?: string; revision?: number }) {
  const { assignment, job } = await liveAssignment(ctx, caller.assignmentId);
  if (!assignment.checkIn) throw userError("Check in before you confirm an area.");
  if (assignment.completion) throw userError("You have already submitted this job.");
  const area = (await jobAreas(ctx, job)).find((row) => row.key === args.areaKey && row.confirm);
  if (!area) notFound();
  if (!confirmsAreas(assignment, await jobAssignments(ctx, job))) throw userError("The crew lead confirms each area.", "not_allowed");
  const name = areaNames(await jobChecklist(ctx, job), await jobAreas(ctx, job))(area);
  const note = args.note?.trim().slice(0, 500) || undefined;
  if (area.outcome && area.outcome.status === args.status && area.outcome.note === note) return null;
  if (args.revision !== undefined && args.revision !== (area.revision ?? 0)) throw userError(`“${name}” was confirmed since your screen loaded. Nothing was changed. Your screen is up to date now; check it and try again.`, "conflict");
  if (args.status !== "complete" && (!note || note.length < MIN_REASON)) throw userError(`Say what was left in “${name}”.`);
  if (args.status === "complete") {
    const evidence = await jobEvidence(ctx, job);
    const count = (kind: "before" | "after") => evidence.filter((row) => row.kind === kind && row.areaKey === area.key).length;
    const missing = missingPair(count("before"), count("after"));
    if (missing) throw userError(`Add ${missing} of “${name}” before you mark it complete.`);
    const left = totalsOf((await jobChecklist(ctx, job)).filter((item) => item.areaKey === area.key)).left;
    if (left > 0) throw userError(`${left} ${left === 1 ? "task" : "tasks"} in “${name}” ${left === 1 ? "isn't" : "aren't"} done or skipped yet.`);
  }
  await ctx.db.patch(area._id, { outcome: { status: args.status, ...(note ? { note } : {}), byCleanerId: caller.cleanerId, at: Date.now() }, revision: (area.revision ?? 0) + 1 });
  await recordEvent(ctx, { companyId: caller.companyId, type: "job.area_confirmed", actor: caller.actor, subject: { table: "jobs", id: job._id }, data: { area: area.name, status: args.status } });
  await qualityOnEvidence(ctx, job);
  return null;
}

/** A one-time address the phone uploads one photo to. An issue photo (a locked door) may come before check-in. */
export async function photoUploadUrl(ctx: MutationCtx, caller: VisitCaller, kind?: PhotoKind) {
  const { assignment } = await liveAssignment(ctx, caller.assignmentId);
  if (!assignment.checkIn && kind !== "issue") throw userError("Check in before you add photos.");
  return ctx.storage.generateUploadUrl();
}

/**
 * Records an uploaded photo against the job. `clientKey` is chosen by the phone for each photo, so a retry on a
 * bad connection, or a page reopened half way, never records the same photo twice. The upload time is the
 * server's; a time the phone reports for the photo is never taken as when or where it was taken.
 */
export async function attachPhoto(ctx: MutationCtx, caller: VisitCaller, args: { storageId: Id<"_storage">; kind: PhotoKind; clientKey: string; itemId?: Id<"checklistItems">; areaKey?: string }) {
  const { assignment, job } = await liveAssignment(ctx, caller.assignmentId);
  // An issue photo can come before check-in (a locked door, a hazard at the entrance); the rest need a check-in.
  if (!assignment.checkIn && args.kind !== "issue") throw userError("Check in before you add photos.");
  const clientKey = args.clientKey.trim().slice(0, 80);
  if (clientKey.length < 8) throw userError("This photo could not be recorded. Try again.");
  const existing = await ctx.db
    .query("evidence")
    .withIndex("by_company_assignment_key", (q) => q.eq("companyId", caller.companyId).eq("assignmentId", assignment._id).eq("clientKey", clientKey))
    .first();
  if (existing) {
    if (existing.storageId !== args.storageId) await discardUpload(ctx, args.storageId);
    return { evidenceId: existing._id, duplicate: true };
  }
  const file = await freshUpload(ctx, args.storageId);
  if (!file) throw userError("This photo is already recorded or no longer available. Choose the photo again.");
  if (!file.contentType?.startsWith("image/") || file.size > MAX_PHOTO_BYTES) {
    await discardUpload(ctx, args.storageId);
    throw userError("Photos must be images, 15 MB or smaller.");
  }
  // Everything about where the photo belongs is settled before the file is taken in.
  let itemId: Id<"checklistItems"> | undefined;
  let areaKey: string | undefined;
  const items = await jobChecklist(ctx, job);
  const areas = await jobAreas(ctx, job);
  if (args.kind === "item") {
    itemId = items.find((row) => row._id === args.itemId)?._id;
    if (!itemId) notFound();
  } else if (args.areaKey !== undefined) {
    // A photo of an area is a before or an after photo, and the area is one of this visit's own.
    if (args.kind === "issue") notFound();
    areaKey = areas.find((row) => row.key === args.areaKey)?.key;
    if (!areaKey) notFound();
  }
  const policy = dispatchPolicy(await forVisit(ctx, caller.company, job));
  const photos = await jobEvidence(ctx, job);
  // Photos asked of each cleaner are counted, and limited, by each cleaner's own.
  const own = policy.photosPerCleaner ? photos.filter((row) => row.assignmentId === assignment._id) : undefined;
  const refused = photoRefusal({ kind: args.kind, itemId, areaKey }, { photos, own, items, areas, before: policy.beforePhotosRequired, after: policy.afterPhotosRequired });
  if (refused) {
    await discardUpload(ctx, args.storageId);
    throw userError(refused);
  }
  const admitted = await admitFile(ctx, { storageId: args.storageId, policy: "photo", source: "visit.photo", companyId: caller.companyId, fromLink: true });
  if ("refused" in admitted) {
    await discardUpload(ctx, args.storageId);
    throw userError(admitted.refused);
  }
  const evidenceId = await ctx.db.insert("evidence", { companyId: caller.companyId, jobId: job._id, assignmentId: assignment._id, cleanerId: caller.cleanerId, kind: args.kind, checklistItemId: itemId, ...(areaKey ? { areaKey } : {}), storageId: args.storageId, clientKey, uploadedAt: Date.now() });
  await recordEvent(ctx, { companyId: caller.companyId, type: "job.photo_added", actor: caller.actor, subject: { table: "jobs", id: job._id }, data: { kind: args.kind, assignmentId: assignment._id } });
  await qualityOnEvidence(ctx, job);
  return { evidenceId, duplicate: false };
}

/** Removes a photo the same cleaner added, before they submit. */
export async function removePhoto(ctx: MutationCtx, caller: VisitCaller, args: { evidenceId: Id<"evidence"> }, allowedKinds: PhotoKind[]) {
  const { assignment, job } = await liveAssignment(ctx, caller.assignmentId);
  if (assignment.completion) throw userError("You have already submitted this job.");
  const row = await ctx.db.get(args.evidenceId);
  if (!row || row.companyId !== caller.companyId || row.assignmentId !== assignment._id) notFound();
  if (!allowedKinds.includes(row.kind)) notFound();
  // A photo a quality case preserves (a serious concern) stays, whoever asks.
  if (await isPreserved(ctx, caller.companyId, row._id)) throw userError("This photo is kept as evidence on an open case and can't be removed.");
  await ctx.db.delete(row._id);
  await ctx.storage.delete(row.storageId);
  await recordEvent(ctx, { companyId: caller.companyId, type: "job.photo_removed", actor: caller.actor, subject: { table: "jobs", id: job._id }, data: { kind: row.kind, assignmentId: assignment._id } });
  return null;
}

const URGENCY_DUE: Record<IssueUrgency, number> = { urgent: 15 * MINUTE, soon: 60 * MINUTE, routine: 4 * 60 * MINUTE };

/**
 * "Report an issue": one report, one owner, one task for a person. Nothing here changes scope, price, pay or a
 * charge, and nothing tells the cleaner the issue is resolved. A safety or damage report also opens Quality's
 * restricted handling (the Owner is told, the evidence is kept).
 */
export async function reportIssue(ctx: MutationCtx, caller: VisitCaller, args: { category: IssueCategory; text: string; urgency?: IssueUrgency; canContinue?: boolean }) {
  // The visit may have been submitted already (a late discovery); it must still be the cleaner's.
  const assignment = await ctx.db.get(caller.assignmentId);
  const job = assignment ? await ctx.db.get(assignment.jobId) : null;
  const cleaner = await ctx.db.get(caller.cleanerId);
  if (!assignment || !job || !cleaner || assignment.companyId !== caller.companyId || assignment.cleanerId !== caller.cleanerId) notFound();
  if (assignment.status !== "accepted") throw userError("You are no longer assigned to this job.", "not_allowed");
  if (job.status === "cancelled") throw userError("This job was cancelled.", "not_allowed");
  if (args.category === "running_late") throw userError("Send your ETA from “Running late” so the right people are told when you will arrive.");
  const words = args.text.trim().slice(0, 1000);
  if (words.length < 3) throw userError("Say what happened in a few words.");
  const rule = ISSUE_RULES[args.category];
  const urgency: IssueUrgency = rule.urgency ?? args.urgency ?? "routine";
  const now = Date.now();
  const afterSubmission = assignment.completion !== undefined || job.status === "completed";
  const reportId = await ctx.db.insert("jobReports", {
    companyId: caller.companyId,
    jobId: job._id,
    assignmentId: assignment._id,
    cleanerId: cleaner._id,
    kind: rule.kind,
    text: words,
    status: "awaiting_decision",
    category: args.category,
    urgency,
    canContinue: args.canContinue,
    owner: rule.owner,
    afterSubmission: afterSubmission || undefined,
    createdAt: now,
  });
  const dueAt = now + URGENCY_DUE[urgency];
  // The crew is at the door: the words to send the client are ready for whoever takes this.
  const suggested = args.category === "no_access" ? ` You could text the client: "${lockoutDraft({ client: (await ctx.db.get(job.customerId))?.name, company: await agentSender(ctx, caller.company), cleaner: cleaner.name })}"` : "";
  const title = `${cleaner.name}: ${rule.label.toLowerCase()} (${whenWords(job.startsAt, caller.company.timezone)})`;
  const question = `${cleaner.name} reports: "${words}". ${args.canContinue === false ? "They say work can't continue. " : args.canContinue ? "They say work can continue. " : ""}${args.category === "extra_work" ? "Prepare the scope and price with the customer. Nothing is added or charged until the customer accepts and the visit's scope is updated." : "Decide what happens next and record it, so the cleaner sees the decision."}${suggested}`;
  let taskId: Id<"tasks">;
  if (rule.queue) {
    const task = await handOff(ctx, {
      companyId: caller.companyId,
      to: rule.queue,
      key: `field.issue:${reportId}`,
      title,
      question,
      trigger: `A cleaner reported “${rule.label}” from the visit.`,
      completionCondition: "A person decided and the cleaner can see the decision",
      escalation: urgency === "urgent" ? "Urgent: a person answers within minutes. The cleaner was shown the company's emergency guidance." : "Until someone decides, the cleaner keeps to the booked scope.",
      dueAt,
      about: { table: "jobs", id: job._id },
      actor: caller.actor,
    });
    taskId = task._id;
  } else {
    // Dispatch's own: access, supplies. Held for a person, because someone has to call.
    taskId = await openTask(ctx, { companyId: caller.companyId, agent: "dispatch", title, nextAction: question.slice(0, 500), dueAt, completionCondition: "A person decided and the cleaner can see the decision", about: { table: "jobs", id: job._id }, key: `field.issue:${reportId}`, actor: caller.actor });
    await setTaskState(ctx, (await ctx.db.get(taskId))!, "needs_decision", { openQuestion: question.slice(0, 1000), dueAt, withPersonSince: now }, caller.actor);
  }
  await ctx.db.patch(reportId, { taskId });
  await recordEvent(ctx, { companyId: caller.companyId, type: "job.report_added", actor: caller.actor, subject: { table: "jobs", id: job._id }, data: { kind: rule.kind, category: args.category, urgency, assignmentId: assignment._id } });
  if (args.category === "damage_safety") {
    // Quality's restricted handling: the Owner is told without anyone's words, and the visit's evidence is kept.
    await onConcern(ctx, caller.company, { job, words: `Damage or safety concern reported by the crew: ${words}`, origin: "cleaner_report", source: { table: "jobReports", id: reportId, label: "Crew report", at: now }, actor: caller.actor, act: agentState(caller.company).ok });
  } else if (afterSubmission) {
    // Something the crew reports after submitting is new evidence: Quality reads the visit again.
    await qualityOnEvidence(ctx, job);
  }
  return { reportId, status: "awaiting_decision" as const, owner: OWNER_WORDS[rule.owner], meanwhile: rule.meanwhile, urgency };
}

// ── Time ──────────────────────────────────────────────────────────────────────────────────────────

/** The records the time functions work on, refused once the cleaner is no longer on the visit. */
async function onVisit(ctx: MutationCtx, caller: VisitCaller) {
  const { assignment, job, cleaner } = await visitRecords(ctx, caller);
  if (assignment.status !== "accepted") throw userError("You are no longer assigned to this job.", "not_allowed");
  if (job.status === "cancelled") throw userError("This job was cancelled.", "not_allowed");
  return { assignment, job, cleaner, company: caller.company };
}

/** Leaving the property, finished or not. Ends a break too. Submitting the visit also ends the session. */
export async function visitCheckOut(ctx: MutationCtx, caller: VisitCaller, position?: Position) {
  const loaded = await onVisit(ctx, caller);
  return checkOut(ctx, loaded, { via: viaOf(caller.actor), position, actor: caller.actor });
}

/** Back after checking out (a supply run, a second trip): a new session on the same visit. */
export async function backOnSite(ctx: MutationCtx, caller: VisitCaller, position?: Position) {
  const loaded = await onVisit(ctx, caller);
  if (!loaded.assignment.checkIn) throw userError("Check in first.");
  if (loaded.assignment.completion) throw userError("You have already submitted this job. Report an issue if you need to go back.");
  const entry = await startWork(ctx, loaded, { via: viaOf(caller.actor), position, actor: caller.actor });
  return { status: "checked_in" as const, at: entry.startedAt };
}

export async function visitBreak(ctx: MutationCtx, caller: VisitCaller, on: boolean) {
  const loaded = await onVisit(ctx, caller);
  const input = { via: viaOf(caller.actor), actor: caller.actor };
  return on ? startBreak(ctx, loaded, input) : endBreak(ctx, loaded, input);
}

/** A cleaner asks the office to correct their own time. Nothing changes until a person approves it. */
export async function visitTimeCorrection(ctx: MutationCtx, caller: VisitCaller, args: { entryId?: Id<"timeEntries">; kind: "work" | "break"; startedAt?: number; endedAt?: number; reason: string }) {
  const { assignment, job, cleaner } = await visitRecords(ctx, caller);
  // A cleaner taken off the visit can still fix the time they worked on it, as long as they did work it.
  if (assignment.status !== "accepted" && !assignment.checkIn) notFound();
  const row = await requestCorrection(ctx, { assignment, job, cleaner, company: caller.company }, { ...args, via: viaOf(caller.actor), actor: caller.actor });
  return { correctionId: row._id, status: row.status };
}

/** The earlier report kinds, kept for links and pages that still send them. */
export function categoryForKind(kind: "condition" | "addon_request"): IssueCategory {
  return kind === "addon_request" ? "extra_work" : "condition_differs";
}

export { firstName };
