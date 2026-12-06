/**
 * Quality: a visit is reported done with a photo missing; Quality asks the cleaner for it, she supplies it through
 * her private link, and the review updates by itself (docs/presenter/scenarios-care-quality.md).
 *
 * Juniper's company standard (published at every reset) asks for the checklist and at least two after photos. A
 * fresh visit for today is booked through the product, starting in a few minutes so the cleaner can check in (the
 * product lets a cleaner check in up to two hours early, and does not let anyone be offered a visit whose start has
 * passed). The office records that the cleaner accepted it; her "you're confirmed" text carries her job link. Through
 * that link she checks in, ticks the checklist, adds one before and one after photo, and submits. Quality reviews
 * the visit against the standard, finds one after photo missing and prepares one focused request to her. Asking a
 * cleaner for evidence waits for the presenter in Approvals. Once approved, the request goes out as a text with a
 * private /c/quality/ link; through it she adds the photo, and Quality's re-review marks the evidence met.
 *
 * Photos are synthetic: a tiny generated PNG stored by the action. No photo is read by a model: Quality counts
 * photos against the standard and never reads them (its optional reader, off by default, reads case evidence as
 * text, and on the demo it is the prepared reader anyway).
 */
import { api, internal } from "../../../_generated/api";
import type { Id } from "../../../_generated/dataModel";
import { localParts } from "../../availability";
import { userError } from "../../errors";
import type { Requirement } from "../../quality/schema";
import { atLocalMinute, startOfLocalDay } from "../../time";
import { CLEANERS, CLIENTS, COMPANY, payOf, priceOf, serviceOf } from "../dataset";
import type { Kit, Scenario } from "../kit";
import { staffVisit } from "./care";

/** Juniper's company standard: what every visit's record must show. */
export const JUNIPER_STANDARD: Requirement[] = [
  { id: "checklist-complete", kind: "checklist_completion", label: "Every checklist item is marked done, or skipped with a reason", level: "required", responsible: "crew", phase: "completion" },
  { id: "after-photos", kind: "required_evidence", label: "At least 2 after photos (kitchen and main bathroom)", level: "required", responsible: "crew", phase: "completion", evidence: { photoKind: "after", minPhotos: 2 } },
];

const CHECKLIST = [
  { label: "Kitchen counters, sink and appliance fronts", section: "Kitchen" },
  { label: "Bathrooms cleaned and disinfected", section: "Bathrooms" },
  { label: "Floors vacuumed and mopped", section: "Floors" },
];

/** Clients the scenario uses, in turn: each start takes the first with no visit today. */
const ROTATION = ["Sofia Martinez", "Amara Nwosu", "Claire Dubois", "Nadia Rahman", "Dana Whitfield", "Grant Okonkwo", "Beth & Tom Lindqvist", "Lucy Fairbanks"] as const;

/** A 1×1 PNG, the smallest real image: the demo's photos are synthetic, never a real place or person. */
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGOoWtwDAANEAaq6dOjFAAAAAElFTkSuQmCC";

export async function syntheticPhoto(kit: Kit): Promise<Id<"_storage">> {
  const bytes = Uint8Array.from(atob(PNG), (c) => c.charCodeAt(0));
  return kit.ctx.storage.store(new Blob([bytes], { type: "image/png" }));
}

/** The company standard and Quality's Playbook the scenario needs, made through the Owner's own screens only when missing. */
export async function ensureQualityConfig(kit: Kit): Promise<{ standard: number; settings: number }> {
  const made = { standard: 0, settings: 0 };
  const { groups } = await kit.ctx.runQuery(api.quality.standards, { companyId: kit.companyId });
  if (!groups.some((group) => group.level === "company" && group.current)) {
    const { standardId } = await kit.ctx.runMutation(api.quality.createDraft, { companyId: kit.companyId, level: "company", name: "Juniper home standard" });
    await kit.ctx.runMutation(api.quality.saveDraft, { companyId: kit.companyId, standardId, name: "Juniper home standard", requirements: JUNIPER_STANDARD, changeNote: "Juniper's standard for every visit (demo data)." });
    await kit.ctx.runMutation(api.quality.publish, { companyId: kit.companyId, standardId });
    made.standard = 1;
  }
  // "Wait after completion before asking": none. Evidence arriving is still gathered for a minute before the re-review.
  const playbook = await kit.ctx.runQuery(api.quality.playbook, { companyId: kit.companyId });
  if (playbook.settings.combineMinutes !== 0) {
    await kit.ctx.runMutation(api.quality.saveSettings, { companyId: kit.companyId, settings: { combineMinutes: 0 } });
    made.settings = 1;
  }
  return made;
}

/**
 * Today's visit, starting at the next quarter hour at least ten minutes away, inside Juniper's hours, no more than
 * two hours ahead (so the cleaner can check in now), and up to the service's length (at least an hour).
 */
function todaysSlot(now: number): { startsAt: number; endsAt: number } {
  const tz = COMPANY.timezone;
  const parts = localParts(now, tz);
  const hours = COMPANY.hours.find((row) => row.weekday === parts.weekday);
  const closed = () => userError(`The Quality scenario needs a visit today, inside Juniper's hours (Monday to Saturday 8 AM to 8 PM, Sunday 10 AM to 4 PM, Austin time), starting within two hours. It is now ${String(Math.floor(parts.minute / 60)).padStart(2, "0")}:${String(parts.minute % 60).padStart(2, "0")} in Austin.`);
  if (!hours) throw closed();
  let start = Math.ceil((parts.minute + 10) / 15) * 15;
  if (start < hours.startMinute) start = hours.startMinute;
  if (start - parts.minute > 115) throw closed();
  const length = Math.min(150, hours.endMinute - start);
  if (length < 60) throw closed();
  const day = startOfLocalDay(now, tz);
  return { startsAt: atLocalMinute(day, start, tz), endsAt: atLocalMinute(day, start + length, tz) };
}

async function progress(kit: Kit) {
  const found = await kit.ctx.runQuery(internal.presenterQuality.progress, { companyId: kit.companyId, jobId: kit.refs.jobId as Id<"jobs"> });
  if (!found) throw new Error("The scenario's visit is gone. Restart the scenario.");
  return found;
}

export const qualityScenario: Scenario = {
  id: "quality",
  title: "Quality: a missing photo is asked for and supplied",
  summary: "A visit is reported done with one after photo short of Juniper's standard; Quality asks the cleaner, she adds it, and the review updates.",
  agents: ["Quality", "Dispatch"],
  seed: async (kit) => {
    const made = await ensureQualityConfig(kit);
    const history = await seedHistory(kit);
    return { qualityStandards: made.standard, ...history };
  },
  setup: async (kit) => {
    await ensureQualityConfig(kit);
    // Asking a cleaner for evidence starts at "Ask me first". The scenario shows that approval.
    await kit.ctx.runMutation(api.permissions.set, { companyId: kit.companyId, action: "quality.request_cleaner_evidence", level: "propose" });
    const slot = todaysSlot(Date.now());
    const today = startOfLocalDay(Date.now(), COMPANY.timezone);
    let chosen: (typeof CLIENTS)[number] | null = null;
    let place: { customerId: Id<"customers">; propertyId: Id<"properties"> } | null = null;
    for (const name of ROTATION) {
      const found = await kit.customer(name);
      const visits = await kit.ctx.runQuery(internal.presenterQuality.clientVisits, { companyId: kit.companyId, customerId: found.customerId, from: today, to: today + 36 * 3_600_000 });
      if (visits === 0) {
        chosen = CLIENTS.find((row) => row.name === name)!;
        place = found;
        break;
      }
    }
    if (!chosen || !place) throw userError("Every client the Quality scenario uses already has a visit today. Reset the demo to show it again.");
    const service = serviceOf(chosen);
    const jobId = await kit.ctx.runMutation(api.jobs.create, {
      companyId: kit.companyId,
      ...place,
      serviceType: service.name,
      scope: `${chosen.bedrooms} bed, ${chosen.bathrooms} bath ${service.name.toLowerCase()}`,
      requiredSkills: service.skills,
      priceCents: priceOf(chosen),
      ...slot,
    });
    await kit.ctx.runMutation(api.dispatchOps.setChecklist, { companyId: kit.companyId, jobId, items: CHECKLIST });
    kit.remember("jobId", jobId);
    kit.remember("client", chosen.name);
    const cleaner = await staffVisit(kit, jobId, slot.startsAt, payOf(CLEANERS[chosen.usual], priceOf(chosen), service.minutes));
    kit.remember("cleaner", cleaner);
    const time = new Intl.DateTimeFormat("en-US", { timeZone: COMPANY.timezone, hour: "numeric", minute: "2-digit" }).format(slot.startsAt);
    return `Booked ${chosen.name}'s ${service.name.toLowerCase()} for today at ${time}, with a three-item checklist. ${cleaner} has accepted it (her yes recorded by the office) and has her job link. Juniper's standard asks for the checklist and two after photos.`;
  },
  steps: [
    {
      key: "submitted",
      title: "The cleaner does the visit and submits it",
      who: "external",
      explain: "Simulates the cleaner, through her job link: check in, tick the three checklist items, add a before photo and one after photo, and submit the visit as complete.",
      open: (refs) => (refs.jobId ? `/app/schedule?open=job:${refs.jobId}` : null),
      run: async (kit) => {
        const state = await progress(kit);
        const crew = state.crew.find((row) => row.status === "accepted");
        if (!crew) throw new Error("No cleaner holds the visit. Restart the scenario.");
        const token = await kit.ctx.runQuery(internal.presenterQuality.jobLink, { companyId: kit.companyId, assignmentId: crew.assignmentId });
        if (!token) throw new Error("Her job link text has not gone out yet. Wait a moment, then advance again.");
        await kit.ctx.runMutation(api.links.checkInJob, { token });
        const page = await kit.ctx.runQuery(api.links.job, { token });
        for (const item of page.detail?.checklist ?? []) if (item.state === "pending") await kit.ctx.runMutation(api.links.setChecklistItem, { token, itemId: item.id, state: "done" });
        for (const kind of ["before", "after"] as const) {
          await kit.ctx.runMutation(api.links.photoUploadUrl, { token, kind });
          const storageId = await syntheticPhoto(kit);
          await kit.ctx.runMutation(api.links.attachPhoto, { token, storageId, kind, clientKey: `demo-${kind}-${kit.refs.jobId}` });
        }
        await kit.ctx.runMutation(api.links.submitJob, { token, incomplete: false });
        return `${crew.name} checked in through her job link, ticked the checklist, added a before photo and one after photo, and submitted the visit (simulated).`;
      },
    },
    {
      key: "reviewed",
      title: "Quality reviews the visit against Juniper's standard",
      who: "agent",
      explain: "Quality checks the record against the standard: the checklist is done, but only one of two after photos is there. It prepares one focused request to the cleaner, nothing about fault.",
      open: (refs) => (refs.jobId ? `/app/schedule?open=job:${refs.jobId}` : null),
      done: async (kit) => {
        const state = await progress(kit);
        const request = state.requests.find((row) => row.purpose === "missing_evidence");
        if (state.review?.recommendation !== "request_information" || !request) return false;
        kit.remember("requestId", request.requestId);
        kit.note(`Quality's review: ${state.review.completeness.met} of ${state.review.completeness.required} required items met; asks for ${request.evidence.join(", ")}.`);
        return true;
      },
    },
    {
      key: "approve",
      title: "Approve Quality's request to the cleaner",
      who: "presenter",
      explain: "Asking a cleaner for evidence is set to Ask me first. Open Approvals, read the request (which visit, what is needed, a private link), and approve it.",
      open: () => "/app/approvals",
      done: async (kit) => {
        const state = await progress(kit);
        const request = state.requests.find((row) => row.requestId === kit.refs.requestId);
        return request !== undefined && request.status !== "prepared" && request.status !== "awaiting_approval";
      },
    },
    {
      key: "asked",
      title: "The request goes to the cleaner with a private link",
      who: "agent",
      explain: "Quality texts the cleaner one short request with a private link that opens only this visit's request.",
      done: async (kit) => {
        const token = await kit.ctx.runQuery(internal.presenterQuality.requestLink, { companyId: kit.companyId, requestId: kit.refs.requestId as Id<"qualityRequests"> });
        if (!token) return false;
        kit.remember("qualityToken", token);
        return true;
      },
    },
    {
      key: "supplied",
      title: "The cleaner adds the missing photo",
      who: "external",
      explain: "Simulates the cleaner opening the private link and adding the missing after photo.",
      run: async (kit) => {
        const token = kit.refs.qualityToken;
        if (!token) throw new Error("The request has not been texted yet.");
        const page = await kit.ctx.runQuery(api.qualityLinks.view, { token });
        const item = page?.evidence.find((row) => row.photoKind === "after");
        if (!page || page.state !== "active" || !item) throw new Error("The request link is not open. Look at the request on the visit.");
        const upload = await kit.ctx.runMutation(api.qualityLinks.uploadUrl, { token });
        if (!upload.ok) throw new Error(upload.why);
        const storageId = await syntheticPhoto(kit);
        const kept = await kit.ctx.runMutation(api.qualityLinks.attachFile, { token, storageId, name: "kitchen-after.png", contentType: "image/png", clientKey: `demo-missing-${kit.refs.requestId}`, evidenceId: item.id });
        if (!kept.ok) throw new Error(kept.why);
        return `${kit.refs.cleaner ?? "The cleaner"} opened her private link and added the after photo (simulated). ${kept.words}`;
      },
    },
    {
      key: "updated",
      title: "The review updates: the evidence is complete",
      who: "agent",
      explain: "About a minute later Quality reviews the visit again with the new photo: the request is satisfied and the review recommends approval. The manager still closes the visit.",
      open: (refs) => (refs.jobId ? `/app/schedule?open=job:${refs.jobId}` : null),
      done: async (kit) => {
        const state = await progress(kit);
        const request = state.requests.find((row) => row.requestId === kit.refs.requestId);
        return request?.status === "satisfied" && state.review?.recommendation === "approve" && state.review.completeness.missing === 0;
      },
    },
  ],
};

// ── Background records for every reset ─────────────────────────────────────────────────────────

/**
 * A few of last week's visits get their crew's photos and a Quality review the Owner approved; yesterday's last visit
 * has only one after photo, and the office has asked its cleaner for the other through a Quality request, still open.
 * Photos on visits that already happened are written as history (convex/presenterQuality.ts recordPastPhotos); the
 * reviews, their approval and the request go through the Owner's own Quality screens.
 */
async function seedHistory(kit: Kit): Promise<Record<string, number>> {
  const counts = { qualityReviews: 0, qualityRequests: 0 };
  const now = Date.now();
  const past = await kit.ctx.runQuery(internal.presenterQuality.pastVisits, { companyId: kit.companyId, from: kit.at(-8, 0), to: kit.at(0, 0) });
  const reviewed = past.filter((row) => row.reviewedByOwner).slice(-4);
  const open = past.filter((row) => !row.reviewedByOwner && row.endsAt < now).at(-1);
  const photos: { jobId: Id<"jobs">; assignmentId: Id<"assignments">; kind: "before" | "after"; storageId: Id<"_storage">; clientKey: string; uploadedAt: number }[] = [];
  for (const visit of reviewed) {
    for (const [i, kind] of (["before", "after", "after"] as const).entries()) photos.push({ jobId: visit.jobId, assignmentId: visit.assignmentId, kind, storageId: await syntheticPhoto(kit), clientKey: `history-${kind}-${i}-${visit.jobId}`, uploadedAt: kind === "before" ? visit.startsAt + 10 * 60_000 : visit.endsAt - 15 * 60_000 });
  }
  if (open) photos.push({ jobId: open.jobId, assignmentId: open.assignmentId, kind: "after", storageId: await syntheticPhoto(kit), clientKey: `history-after-0-${open.jobId}`, uploadedAt: open.endsAt - 15 * 60_000 });
  if (photos.length) await kit.ctx.runMutation(internal.presenterQuality.recordPastPhotos, { companyId: kit.companyId, runId: kit.runId, photos });
  for (const visit of reviewed) {
    const { reviewId } = await kit.ctx.runMutation(api.quality.reviewNow, { companyId: kit.companyId, jobId: visit.jobId });
    if (!reviewId) continue;
    await kit.ctx.runMutation(api.quality.decideReview, { companyId: kit.companyId, reviewId, outcome: "approved", note: "Photos and checklist looked right." });
    counts.qualityReviews += 1;
  }
  if (open) {
    await kit.ctx.runMutation(api.quality.requestFromCleaner, { companyId: kit.companyId, jobId: open.jobId, cleanerId: open.cleanerId, purpose: "missing_evidence", questions: [], photos: [{ label: "1 more after photo (the main bathroom)", photoKind: "after" }] });
    counts.qualityRequests += 1;
  }
  return counts;
}
