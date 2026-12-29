/**
 * Focused links: each text opens one task. When a cleaner accepts, the checklist arrives on its own link.
 * Before photos arrive shortly before the cleaner is due, and after photos shortly before the visit is
 * expected to finish. Each link can do only its own part (lib/dispatch/links.ts): a photos link adds its
 * kind of photo, and the checklist link ticks items off. Neither shows the way in or the pay.
 *
 * Every send is claimed by its dedupe key before anything goes out, so whichever trigger comes first
 * (the five-minute watch, check-in, a person resending) sends it, and nothing sends it twice. A text that
 * could not go (no number on file, texting not ready, the sending policy refused it) is tried again by a
 * later trigger once the reason has cleared, under a key of its own, still once. Each send reads the visit
 * again first: a cleaner no longer on it, a visit cancelled or finished, a report already in, or photos of
 * that kind already added all mean nothing goes out.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { jobChecklist, jobEvidence } from "../checklist/records";
import type { Actor } from "../events";
import { atSiteClock } from "../commercial/facilities";
import { messageByKey, originOf, queueMessage } from "../messaging/outbox";
import { checkSend } from "../messaging/policy";
import { sendablePhone } from "../messaging/provider";
import { textingProvider } from "../quo/route";
import { issueLink, liveLink, revokeLink, type PhotoKind } from "./links";
import { dispatchPolicy, type DispatchPolicy } from "./policy";
import { elapsed } from "./residential";
import { afterPhotosSms, beforePhotoLinkSms, beforePhotosSms, checklistSms } from "./sms";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** How far ahead of when they are needed the photo links go out. */
export const PHOTO_LEAD_MINUTES = 10;

export const checklistKey = (assignmentId: Doc<"assignments">["_id"]) => `checklist:${assignmentId}`;
export const photoKey = (assignmentId: Doc<"assignments">["_id"], kind: PhotoKind) => `${kind}_photos:${assignmentId}`;

type Visit = { company: Doc<"companies">; job: Doc<"jobs">; assignment: Doc<"assignments">; cleaner: Doc<"cleaners"> };

/** A focused link lasts as long as the job link: through the service and the company's grace period after it. */
export function focusExpiry(company: Doc<"companies">, job: Pick<Doc<"jobs">, "endsAt">): number {
  return job.endsAt + dispatchPolicy(company).jobAccessGraceHours * HOUR;
}

/** At most this many tries of one focused text that could not go. */
const MAX_TRIES = 10;

/**
 * The text already planned under this key, or the key a send goes under now. A text that was not sent is tried
 * again only once a text to the cleaner could go: until then the refused one stands and nothing new is planned.
 */
export async function claimText(ctx: MutationCtx, visit: Pick<Visit, "company" | "cleaner">, key: string, actor: Actor): Promise<{ planned: Doc<"messages"> } | { key: string }> {
  let row = await messageByKey(ctx, visit.company._id, key);
  if (!row) return { key };
  for (let tries = 1; row.status === "not_sent" && tries < MAX_TRIES; tries += 1) {
    const next = `${key}:after:${row._id}`;
    const again = await messageByKey(ctx, visit.company._id, next);
    if (!again) return (await couldText(ctx, visit.company._id, visit.cleaner, actor)) ? { key: next } : { planned: row };
    row = again;
  }
  return { planned: row };
}

/** Whether a text to this cleaner could go now: a number, texting connected, and the sending policy's yes (or a wait it plans for). */
async function couldText(ctx: MutationCtx, companyId: Id<"companies">, cleaner: Doc<"cleaners">, actor: Actor): Promise<boolean> {
  const to = sendablePhone(cleaner.phone);
  if (!to || !(await textingProvider(ctx, companyId, to))) return false;
  const answer = await checkSend(ctx, { companyId, channel: "sms", to, now: Date.now(), category: "operational", recipient: { kind: "cleaner", id: cleaner._id }, ...originOf(actor) });
  return answer.ok || answer.retryAt !== undefined;
}

function stillOn({ job, assignment }: Visit): boolean {
  return assignment.status === "accepted" && !assignment.completion && !job.migration?.held && (job.status === "scheduled" || job.status === "in_progress");
}

/** When this cleaner's visit is expected to finish: their check-in plus the visit's length, or the planned end. */
export function expectedFinish(job: Pick<Doc<"jobs">, "startsAt" | "endsAt">, assignment: Pick<Doc<"assignments">, "checkIn">): number {
  return assignment.checkIn ? assignment.checkIn.at + (job.endsAt - job.startsAt) : job.endsAt;
}

/** Texts the checklist link once, if the job has a checklist. Returns the message, or null when there is nothing to send. */
export async function sendChecklistLink(ctx: MutationCtx, visit: Visit, actor: Actor): Promise<Doc<"messages"> | null> {
  const { company, job, assignment, cleaner } = visit;
  const claimed = await claimText(ctx, visit, checklistKey(assignment._id), actor);
  if ("planned" in claimed) return claimed.planned;
  if (!stillOn(visit)) return null;
  // Taken shortly before it starts: the confirmation's own link opens the checklist too, so one text says it all.
  const policy = dispatchPolicy(company);
  if (elapsed(company, assignment, null, job.startsAt - policy.reminderLeadMinutes * MINUTE)) return null;
  const items = await jobChecklist(ctx, job);
  if (items.length === 0) return null;
  const link = (await liveLink(ctx, assignment, "checklist")) ?? (await issueLink(ctx, { assignment, purpose: "checklist", expiresAt: focusExpiry(company, job), actor }));
  return queueMessage(ctx, { companyId: company._id, purpose: "checklist_link", cleaner, jobId: job._id, assignmentId: assignment._id, link, body: checklistSms({ company: await atSiteClock(ctx, company, job), job, items: items.length }), dedupeKey: claimed.key, actor });
}

/** Whether the company asks for this kind of photo at all. */
export function wantsPhotos(policy: DispatchPolicy, kind: PhotoKind): boolean {
  return kind === "before" ? policy.beforePhotosRequired > 0 || policy.sendBeforePhotoLink : policy.afterPhotosRequired > 0 || policy.sendAfterPhotoLink;
}

/** Texts one photos link once. Nothing goes out when that kind of photo is already on the job from this cleaner. */
export async function sendPhotoLink(ctx: MutationCtx, visit: Visit, kind: PhotoKind, actor: Actor): Promise<Doc<"messages"> | null> {
  const { company, job, assignment, cleaner } = visit;
  const claimed = await claimText(ctx, visit, photoKey(assignment._id, kind), actor);
  if ("planned" in claimed) return claimed.planned;
  if (!stillOn(visit)) return null;
  const policy = dispatchPolicy(company);
  if (!wantsPhotos(policy, kind)) return null;
  const has = await jobEvidence(ctx, job);
  if (has.some((row) => row.kind === kind && row.assignmentId === assignment._id)) return null;
  const link = (await liveLink(ctx, assignment, "photos", kind)) ?? (await issueLink(ctx, { assignment, purpose: "photos", photoKind: kind, expiresAt: focusExpiry(company, job), actor }));
  const count = kind === "before" ? policy.beforePhotosRequired : policy.afterPhotosRequired;
  return queueMessage(ctx, {
    companyId: company._id,
    purpose: kind === "before" ? "before_photos" : "after_photos",
    cleaner,
    jobId: job._id,
    assignmentId: assignment._id,
    link,
    body: kind === "after" ? afterPhotosSms({ company, count }) : assignment.checkIn ? beforePhotosSms({ company, count }) : beforePhotoLinkSms({ company, count }),
    dedupeKey: claimed.key,
    actor,
  });
}

/**
 * When the office issues a cleaner a new job link (a lost phone), the checklist and photos links on the old phone
 * close too: each can still check in, tick the list or report the visit done. Each one that was working is
 * replaced by a fresh link, texted to the cleaner, while the visit is still theirs to do.
 */
export async function reissueFocusLinks(ctx: MutationCtx, visit: Visit, old: Doc<"actionLinks">[], actor: Actor): Promise<void> {
  const { company, job, assignment, cleaner } = visit;
  const now = Date.now();
  const policy = dispatchPolicy(company);
  for (const link of old) {
    if (link.purpose !== "checklist" && link.purpose !== "photos") continue;
    if (link.revokedAt !== undefined || link.expiresAt <= now) continue;
    await revokeLink(ctx, link, "Replaced by a new link.", actor);
    if (!stillOn(visit)) continue;
    const kind = link.photoKind;
    const fresh = await issueLink(ctx, { assignment, purpose: link.purpose, ...(kind ? { photoKind: kind } : {}), expiresAt: focusExpiry(company, job), actor });
    if (!fresh) continue;
    let body: string;
    if (link.purpose === "checklist") {
      const items = await jobChecklist(ctx, job);
      body = checklistSms({ company: await atSiteClock(ctx, company, job), job, items: items.length });
    } else if (kind === "after") body = afterPhotosSms({ company, count: policy.afterPhotosRequired });
    else body = assignment.checkIn ? beforePhotosSms({ company, count: policy.beforePhotosRequired }) : beforePhotoLinkSms({ company, count: policy.beforePhotosRequired });
    const purpose = link.purpose === "checklist" ? "checklist_link" : kind === "after" ? "after_photos" : "before_photos";
    await queueMessage(ctx, { companyId: company._id, purpose, cleaner, jobId: job._id, assignmentId: assignment._id, link: fresh, body, dedupeKey: `reissue:${fresh._id}`, actor });
  }
}

/**
 * The timed part, run by the day-of-service watch for each accepted cleaner: before photos from ten minutes
 * before the start, after photos from ten minutes before the expected finish. Paused Dispatch sends nothing,
 * and the next watch after it resumes sends what is still due.
 */
export async function photoCadence(ctx: MutationCtx, visit: Visit, now: number, actor: Actor): Promise<void> {
  const { company, job, assignment } = visit;
  if (company.pausedAgents.includes("dispatch") || !stillOn(visit)) return;
  // A checklist added after the cleaner accepted still gets its text, while the visit is ahead or under way.
  if (now < job.endsAt) await sendChecklistLink(ctx, visit, actor);
  const finish = expectedFinish(job, assignment);
  // Someone who took the visit minutes before it gets the photos link when they check in, not on top of the confirmation.
  const justTaken = !assignment.checkIn && elapsed(company, assignment, null, job.startsAt - PHOTO_LEAD_MINUTES * MINUTE);
  if (!justTaken && now >= job.startsAt - PHOTO_LEAD_MINUTES * MINUTE && now < finish) await sendPhotoLink(ctx, visit, "before", actor);
  if (now >= finish - PHOTO_LEAD_MINUTES * MINUTE) await sendPhotoLink(ctx, visit, "after", actor);
}
