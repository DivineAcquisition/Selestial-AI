/**
 * What each kind of Google job does. Each executor is told whether this run is a reconcile (an earlier
 * attempt's answer was lost): a write then first looks for its own effect by key and only acts if it is
 * not there. An executor returns what it did; the worker records it on the job.
 */
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { Executor } from "./googleWork";
import type { Claim } from "./marketingExecution";
import { campaignProblem, draftCopy } from "./lib/google/adDrafts";
import { readStoredFile } from "./lib/files/read";
import { accountFacts, campaignBudget, campaignByName, campaignGaps, createPausedCampaign, customerId, exactGeoTargets, localServicesLeads, lsaSince, performance, readCampaign, removeCampaign, setBudgetAmount, setCampaignStatus, suggestGeoTargets } from "./lib/google/ads";
import { createLocalPost, getReview, recentLocalPosts, reply, reviewParent, reviews as listReviews, starsOf } from "./lib/google/business";
import { deleteEvent, draftHash, upsertEvent } from "./lib/google/calendar";
import { ingest } from "./lib/google/datamanager";
import { downloadBytes, downloadForKnowledge, DOCX, findByKey, FOLDER, getFile, GOOGLE_DOC, GOOGLE_SHEET, listChildren, markdownToHtml, revisionOf, toCsv, upload } from "./lib/google/drive";
import { AUDIO_VIDEO, MAX_FOLDER_FILES, MAX_SOURCE_BYTES, readDriveFile, recordingType } from "./lib/knowledge/extract";
import { driveFileKind, MAX_FILE_BYTES } from "./lib/recruiter/documentFiles";
import { GoogleError } from "./lib/google/http";
import { adsDeveloperToken } from "./lib/google/platform";
import type { PlainVisit } from "./lib/google/schedule";
import { campaignDaily, campaignStatuses, keywordIdeas } from "./lib/marketing/googleReports";
import { compareGoogle, googleDelivery, type GooglePlan } from "./lib/marketing/readback";
import { launchMode, TEST_RUN } from "./lib/marketing/release";

const need = (token: string | null): string => {
  if (!token) throw new GoogleError("auth", "No Google access for this job.");
  return token;
};
const str = (value: unknown, what: string): string => {
  if (typeof value !== "string" || !value) throw new GoogleError("invalid", `The job is missing ${what}.`);
  return value;
};
const developer = (companyId: string): string => {
  const value = adsDeveloperToken(companyId);
  if (value === null) throw new GoogleError("not_configured", "Google Ads isn’t available yet.");
  return value;
};
const enc = (text: string) => new TextEncoder().encode(text);

/** A file that was already made by an earlier attempt of the same job. */
async function existing(token: string, key: string) {
  const file = await findByKey(token, key);
  return file && !file.trashed ? file : null;
}

const driveUpload: Executor = async (ctx, { job, token, payload }) => {
  const t = need(token);
  const found = await existing(t, job.key);
  if (found) return { result: { fileId: found.id, webViewLink: found.webViewLink }, providerRef: found.id };
  const folder = await ctx.runQuery(internal.google.resourceFor, { resourceId: str(payload.resourceId, "a folder") as Id<"googleResources"> });
  if (!folder || folder.access === "lost") return { outcome: "failed", error: "The folder is no longer authorized." };
  // A file goes out to someone's Drive only once file intake's check has passed it.
  const read = await readStoredFile(ctx, str(payload.storageId, "a file") as Id<"_storage">);
  if (!read.ok) return { outcome: "failed", error: read.gate === "missing" ? "The file is no longer stored in Selestial." : read.words };
  const blob = read.blob;
  const file = await upload(t, { name: str(payload.name, "a name"), parentId: folder.externalId, key: job.key, mimeType: str(payload.mimeType, "a type"), bytes: new Uint8Array(await blob.arrayBuffer()) });
  return { result: { fileId: file.id, webViewLink: file.webViewLink }, providerRef: file.id };
};

const docExport: Executor = async (ctx, { job, token, payload }) => {
  const t = need(token);
  const found = await existing(t, job.key);
  if (found) return { result: { fileId: found.id, webViewLink: found.webViewLink }, providerRef: found.id };
  const folder = await ctx.runQuery(internal.google.resourceFor, { resourceId: str(payload.resourceId, "a folder") as Id<"googleResources"> });
  if (!folder || folder.access === "lost") return { outcome: "failed", error: "The agreements folder is no longer authorized." };
  const agreement = await ctx.runQuery(internal.googleDrive.agreementText, { agreementId: str(payload.agreementId, "an agreement") as Id<"agreements">, version: Number(payload.version) });
  if (!agreement) return { outcome: "failed", error: "That agreement version no longer exists." };
  // A copy to read and share. The header says so, and nothing about the agreement's state changes.
  const header = `# ${agreement.title}\n\nVersion ${payload.version} · exported from Selestial · fingerprint ${agreement.hash.slice(0, 16)}\n\nThis is a copy for reading. It is not a signature and does not change the agreement's status in Selestial.`;
  const file = await upload(t, { name: `${agreement.title} (v${payload.version})`, parentId: folder.externalId, key: job.key, mimeType: "text/html", as: GOOGLE_DOC, bytes: enc(markdownToHtml(`${header}\n\n${agreement.markdown}`)), description: "Exported from Selestial. Not a signature." });
  await ctx.runMutation(internal.googleDrive.exported, { companyId: job.companyId, agreementId: payload.agreementId as Id<"agreements">, version: Number(payload.version), link: file.webViewLink ?? "" });
  return { result: { fileId: file.id, webViewLink: file.webViewLink }, providerRef: file.id };
};

const sheetExport: Executor = async (ctx, { job, token, payload }) => {
  const t = need(token);
  const found = await existing(t, job.key);
  if (found) return { result: { fileId: found.id, webViewLink: found.webViewLink }, providerRef: found.id };
  const folder = await ctx.runQuery(internal.google.resourceFor, { resourceId: str(payload.resourceId, "a folder") as Id<"googleResources"> });
  if (!folder || folder.access === "lost") return { outcome: "failed", error: "The reports folder is no longer authorized." };
  // One sheet of several brings its visits without their clients' names (lib/google/schedule.ts).
  const visits = Array.isArray(payload.visits) ? (payload.visits as PlainVisit[]) : null;
  const rows: (string | number)[][] = visits ? await ctx.runQuery(internal.googleDrive.scheduleSheet, { companyId: job.companyId, visits }) : Array.isArray(payload.rows) ? (payload.rows as (string | number)[][]) : [];
  const file = await upload(t, { name: str(payload.title, "a title"), parentId: folder.externalId, key: job.key, mimeType: "text/csv", as: GOOGLE_SHEET, bytes: enc(toCsv(rows)) });
  return { result: { fileId: file.id, webViewLink: file.webViewLink, rows: rows.length }, providerRef: file.id };
};

/**
 * Reads the Drive files chosen as Company knowledge into knowledge sources (convex/knowledgeDrive.ts). Unchanged
 * files are skipped. A file that was deleted or unshared stops being used, and its text is purged. Nothing read
 * here reaches Chat or an agent until a person approves an entry made from it.
 */
const knowledgeImport: Executor = async (ctx, { token, payload }) => {
  const t = need(token);
  const resource = await ctx.runQuery(internal.google.resourceFor, { resourceId: str(payload.resourceId, "a source") as Id<"googleResources"> });
  if (!resource || resource.kind !== "drive_source") return { outcome: "cancelled", error: "The source is no longer chosen." };
  let root;
  try {
    root = await getFile(t, resource.externalId);
    if (root.trashed) throw new GoogleError("not_found", "It is in the trash.");
  } catch (error) {
    if (error instanceof GoogleError && (error.kind === "not_found" || error.kind === "forbidden")) {
      await ctx.runMutation(internal.knowledgeDrive.resourceLost, { resourceId: resource._id, status: error.kind === "not_found" ? "deleted" : "access_lost" });
      return { result: { lost: error.kind } };
    }
    throw error;
  }
  const files = root.mimeType === FOLDER ? (await listChildren(t, root.id)).filter((f) => f.mimeType !== FOLDER && !f.trashed).slice(0, MAX_FOLDER_FILES) : [root];
  const plan = await ctx.runMutation(internal.knowledgeDrive.planFiles, {
    resourceId: resource._id,
    files: files.map((f) => ({ fileId: f.id, name: f.name, mimeType: f.mimeType, revision: revisionOf(f), link: f.webViewLink, size: f.size ? Number(f.size) : undefined })),
    complete: true,
  });
  let read = 0;
  let waiting = 0;
  let refused = 0;
  for (const item of plan.read) {
    const file = files.find((f) => f.id === item.fileId);
    if (!file) continue;
    // A recording isn't downloaded at all: it is transcribed when uploaded, not read from Drive.
    if (recordingType(file.name, file.mimeType) !== null) {
      await ctx.runMutation(internal.knowledgeSources.failed, { sourceId: item.sourceId, status: "unsupported", note: AUDIO_VIDEO });
      refused += 1;
      continue;
    }
    try {
      const got = await downloadForKnowledge(t, file, MAX_SOURCE_BYTES);
      if (!got.ok) {
        await ctx.runMutation(internal.knowledgeSources.failed, { sourceId: item.sourceId, status: "unsupported", note: got.reason });
        refused += 1;
        continue;
      }
      const reading = readDriveFile(got.as, file.name, got.mimeType, got.bytes);
      if (reading.kind === "refused") {
        await ctx.runMutation(internal.knowledgeSources.failed, { sourceId: item.sourceId, status: "unsupported", note: reading.reason });
        refused += 1;
      } else if (reading.kind === "model") {
        const storageId = await ctx.storage.store(new Blob([got.bytes.slice().buffer as ArrayBuffer], { type: reading.mimeType }));
        await ctx.runMutation(internal.knowledgeDrive.fileNeedsReading, { sourceId: item.sourceId, storageId, revision: revisionOf(file), method: reading.method, pages: reading.pages ?? undefined });
        waiting += 1;
      } else {
        await ctx.runMutation(internal.knowledgeDrive.fileRead, { sourceId: item.sourceId, revision: revisionOf(file), method: reading.method, text: reading.text, warnings: reading.warnings });
        read += 1;
      }
    } catch (error) {
      if (error instanceof GoogleError && (error.kind === "not_found" || error.kind === "forbidden")) {
        await ctx.runMutation(internal.knowledgeDrive.fileLost, { sourceId: item.sourceId, status: error.kind === "not_found" ? "deleted" : "access_lost" });
        continue;
      }
      if (error instanceof GoogleError && error.kind === "auth") throw error;
      await ctx.runMutation(internal.knowledgeSources.failed, { sourceId: item.sourceId, status: "temporary_error", note: "Google didn't send the file. Use Sync now to try again." });
      refused += 1;
    }
  }
  const unchanged = files.length - plan.read.length;
  const parts = [`${files.length} file${files.length === 1 ? "" : "s"}`, read ? `${read} read` : null, unchanged ? `${unchanged} unchanged` : null, waiting ? `${waiting} waiting for your go-ahead` : null, refused ? `${refused} couldn't be read` : null].filter(Boolean);
  await ctx.runMutation(internal.google.setResourceAccess, { resourceId: resource._id, access: "verified", note: root.mimeType === FOLDER && !files.length ? "Ready. To let Selestial read files already in this folder, pick them too." : `${parts.join(", ")}.` });
  return { result: { read, unchanged, waiting, refused } };
};

/**
 * One file the Owner picked in Google Drive for an applicant batch (Applicant Brief). It is downloaded under
 * the company's Drive connection, stored privately and added to the batch exactly as an upload is: nothing is
 * read or charged until the person chooses Prepare. Running twice adds it once (the document's key).
 */
const applicantFile: Executor = async (ctx, { token, payload }) => {
  const t = need(token);
  const importId = str(payload.importId, "a batch") as Id<"applicantImports">;
  const fileId = str(payload.fileId, "a file");
  if (!(await ctx.runQuery(internal.applicantBriefs.driveFileWanted, { importId, fileId }))) return { outcome: "cancelled", error: "The batch is finished or the file was taken off it." };
  const account = typeof payload.email === "string" && payload.email ? payload.email : "the company's Google account";
  let file;
  try {
    file = await getFile(t, fileId);
  } catch (error) {
    if (error instanceof GoogleError && (error.kind === "not_found" || error.kind === "forbidden")) return { outcome: "failed", error: `Selestial can't open this file through the company's Google Drive connection (${account}). Pick it while signed in to that Google account.` };
    throw error;
  }
  if (file.trashed) return { outcome: "failed", error: "It's in the Google Drive trash." };
  if (file.capabilities?.canDownload === false) return { outcome: "failed", error: "Its owner doesn't allow downloads, so Selestial can't read it." };
  const kind = driveFileKind(file.mimeType, file.name);
  if (!kind.ok) return { outcome: "failed", error: kind.why };
  if (Number(file.size ?? "0") > MAX_FILE_BYTES) return { outcome: "failed", error: "This file is larger than 10 MB. Save a smaller copy and pick it again." };
  let bytes: Uint8Array;
  try {
    bytes = await downloadBytes(t, file, MAX_FILE_BYTES);
  } catch (error) {
    if (error instanceof GoogleError && error.message === "too_large") return { outcome: "failed", error: file.mimeType === GOOGLE_DOC ? "This Google Doc is larger than 10 MB as a Word file. Save a shorter copy and pick it again." : "This file is larger than 10 MB. Save a smaller copy and pick it again." };
    throw error;
  }
  if (bytes.length === 0) return { outcome: "failed", error: "The file is empty." };
  const storageId = await ctx.storage.store(new Blob([bytes.slice().buffer as ArrayBuffer], { type: kind.googleDoc ? DOCX : file.mimeType }));
  const added = await ctx.runMutation(internal.applicantBriefs.registerDriveFile, { importId, fileId, storageId, fileName: kind.fileName, modifiedTime: file.modifiedTime, webViewLink: file.webViewLink });
  if ("refused" in added) return { outcome: "failed", error: added.refused };
  return { result: added, providerRef: fileId };
};

const calendarSync: Executor = async (ctx, { job, token }) => {
  const t = need(token);
  const plan = await ctx.runQuery(internal.googleCalendar.plan, { companyId: job.companyId });
  if (!plan) return { outcome: "cancelled", error: "No calendar is chosen for visits and interviews." };
  const links = new Map(plan.links.map((l) => [l.eventId, l]));
  let written = 0;
  let held = 0;
  for (const draft of plan.desired) {
    const link = links.get(draft.id);
    const { subject, ...event } = draft;
    const hash = draftHash(event);
    if (link?.externalChange && link.writtenHash === hash) {
      // A person decides first; Selestial does not overwrite a change someone made in Google. Once the visit is
      // changed again in Selestial (its hash differs from what was last written), Selestial's version is written
      // and the change is settled (googleCalendar.saveLink).
      held += 1;
      continue;
    }
    if (link && link.writtenHash === hash) continue;
    await upsertEvent(t, plan.calendarId, event);
    await ctx.runMutation(internal.googleCalendar.saveLink, { companyId: job.companyId, calendarId: plan.calendarId, subject, eventId: draft.id, writtenHash: hash });
    written += 1;
  }
  let removed = 0;
  for (const eventId of plan.stale) {
    await deleteEvent(t, plan.calendarId, eventId);
    await ctx.runMutation(internal.googleCalendar.dropLink, { companyId: job.companyId, eventId });
    removed += 1;
  }
  return { result: { written, removed, held, total: plan.desired.length } };
};

const reviewReply: Executor = async (ctx, { token, payload, reconcile }) => {
  const t = need(token);
  const review = await ctx.runQuery(internal.googleBusiness.forReply, { reviewId: str(payload.reviewId, "a review") as Id<"googleReviews"> });
  if (!review || review.state !== "publishing" || !review.approvedText) return { outcome: "cancelled", error: "The reply is no longer approved for publishing." };
  const live = await getReview(t, review.reviewName);
  if (!live) {
    await ctx.runMutation(internal.googleBusiness.replyResult, { reviewId: review._id, ok: false, problem: "The review was removed from Google." });
    return { outcome: "cancelled", error: "The review was removed from Google." };
  }
  // A reply that already says exactly what was approved means an earlier attempt worked.
  if ((reconcile || live.reviewReply) && live.reviewReply?.comment?.trim() === review.approvedText.trim()) {
    await ctx.runMutation(internal.googleBusiness.replyResult, { reviewId: review._id, ok: true });
    return { result: { published: true, reconciled: true } };
  }
  await reply(t, review.reviewName, review.approvedText);
  await ctx.runMutation(internal.googleBusiness.replyResult, { reviewId: review._id, ok: true });
  return { result: { published: true } };
};

const reviewsSync: Executor = async (ctx, { job, token }) => {
  const t = need(token);
  const locations = await ctx.runQuery(internal.googleBusiness.locationsFor, { companyId: job.companyId });
  let seen = 0;
  for (const location of locations) {
    const rows = await listReviews(t, reviewParent(location.account, location.name));
    await ctx.runMutation(internal.googleBusiness.storeReviews, {
      companyId: job.companyId,
      location: location.name,
      reviews: rows.slice(0, 200).map((r) => ({ reviewName: r.name, reviewer: r.reviewer?.isAnonymous ? "A Google user" : (r.reviewer?.displayName ?? "A Google user"), stars: starsOf(r.starRating), comment: r.comment?.slice(0, 4000), createdAt: Date.parse(r.createTime ?? "") || Date.now(), existingReply: r.reviewReply?.comment?.slice(0, 4000) })),
    });
    seen += rows.length;
  }
  return { result: { locations: locations.length, reviews: seen } };
};

/** A Google refusal that will not change on retry (a bad field, no access): the Owner is told, and nothing is retried. */
const final = (error: unknown) => error instanceof GoogleError && (error.kind === "invalid" || error.kind === "forbidden" || error.kind === "not_found");

type GoogleDraft = Doc<"googleAdDrafts">;
/** What was approved, for comparing with what Google Ads returns. */
const planOf = (draft: GoogleDraft, geoTargets = draft.geoTargets ?? []): GooglePlan => {
  const copy = draftCopy(draft);
  return { budget: draft.totalBudgetCents ? { kind: "total", dailyCents: draft.dailyBudgetCents, totalCents: draft.totalBudgetCents } : { kind: "daily", dailyCents: draft.dailyBudgetCents }, startOn: draft.startOn ?? null, endOn: draft.endOn ?? null, keywords: draft.keywords, keywordMatch: draft.keywordMatch ?? "phrase", negativeKeywords: draft.negativeKeywords ?? [], headlines: copy.headlines, descriptions: copy.descriptions, finalUrl: draft.finalUrl, geoTargets };
};
const todayUtc = () => new Date().toISOString().slice(0, 10);

/** What an account says about itself, written down, and why nothing can be made in it, or null. */
async function checkAccount(ctx: Parameters<Executor>[0], t: string, dev: string, companyId: Id<"companies">, accountId: string, login?: string): Promise<string | null> {
  const facts = await accountFacts(t, dev, accountId, login);
  // Google shows its test accounts as canceled. They still take campaigns, whose ads never show.
  const off = facts.status !== "ENABLED" && !facts.test;
  const standing = facts.manager || off ? "blocked" : "active";
  const detail = facts.manager ? "This is a manager account. Choose the ad account under it." : off ? `Google Ads says this account is ${facts.status.toLowerCase()}.` : undefined;
  await ctx.runMutation(internal.marketingExecution.accountChecked, { companyId, platform: "google", accountId: customerId(accountId), name: facts.name, ...(facts.currency ? { currency: facts.currency } : {}), ...(facts.timezone ? { timezone: facts.timezone } : {}), standing, billing: facts.billing, test: facts.test, ...(detail ? { detail } : {}) });
  return detail ?? (facts.currency && facts.currency !== "USD" ? `This account uses ${facts.currency}. Selestial plans budgets in US dollars for now.` : null);
}

/**
 * In a Launch ads test run (lib/marketing/release.ts), whatever would make, turn on or change a campaign for that company
 * first asks Google whether the account is one of its test accounts. This holds however the campaign was started. Pausing never asks.
 */
async function testRunProblem(t: string, dev: string, companyId: Id<"companies">, accountId: string, login?: string): Promise<string | null> {
  if (launchMode(companyId) !== "test") return null;
  return (await accountFacts(t, dev, accountId, login)).test ? null : TEST_RUN.real;
}

/**
 * Marketing's paused campaign, from the approved plan: every area an exact place, its exclusions, dates and tracked
 * link included, then read back in full and compared before anyone is told it exists as approved.
 */
async function marketingCampaign(ctx: Parameters<Executor>[0], t: string, dev: string, draft: GoogleDraft & { loginCustomerId: string | null }, fail: (problem: string) => Promise<{ outcome: "failed"; error: string }>) {
  const login = draft.loginCustomerId ?? undefined;
  const refused = await checkAccount(ctx, t, dev, draft.companyId, draft.accountId, login);
  if (refused) return fail(`Not created: ${refused}`);
  const areas = await exactGeoTargets(t, dev, [...draft.postalCodes, ...(draft.cities ?? [])]);
  // Never made with fewer or wider places than were approved: the owner fixes the area first.
  if (areas.missing.length) return fail(`Not created: ${areas.missing.slice(0, 5).map((m) => m.why).join(" ")}${areas.missing.length > 5 ? ` And ${areas.missing.length - 5} more.` : ""}`);
  const geoTargets = [...new Set(areas.found.map((p) => p.resourceName))];
  const plan = planOf(draft, geoTargets);
  let resourceName = (await campaignByName(t, dev, draft.accountId, draft.name, login))?.resourceName ?? null;
  const found = resourceName !== null;
  if (!resourceName) {
    const allowed = await ctx.runMutation(internal.marketingExecution.stillAllowed, { actionId: draft.marketing!.actionId });
    if (!allowed.ok) return fail(`Not created: ${allowed.why}`);
    resourceName = await createPausedCampaign(t, dev, draft.accountId, { name: draft.name, dailyBudgetMicros: draft.dailyBudgetCents * 10_000, ...(draft.totalBudgetCents ? { totalBudgetMicros: draft.totalBudgetCents * 10_000 } : {}), keywords: plan.keywords, matchType: plan.keywordMatch === "exact" ? "EXACT" : "PHRASE", headlines: plan.headlines, descriptions: plan.descriptions, finalUrl: plan.finalUrl, geoTargets, negativeKeywords: plan.negativeKeywords, ...(plan.startOn && plan.startOn > todayUtc() ? { startOn: plan.startOn } : {}), ...(plan.endOn ? { endOn: plan.endOn } : {}) }, login);
  }
  const live = await readCampaign(t, dev, draft.accountId, resourceName, login);
  if (!live) throw new GoogleError("server", "Google Ads didn't return the campaign it made.");
  const readback = compareGoogle(plan, live, todayUtc());
  if (live.status !== "PAUSED") {
    readback.matches = false;
    readback.differences.unshift("It isn't paused in Google Ads.");
  }
  // The one it takes the place of never ran and is paused. It is removed only once this one exists.
  if (draft.replaces) {
    const old = await ctx.runQuery(internal.googleAds.draftFor, { draftId: draft.replaces });
    if (old?.googleCampaign && old.googleCampaign !== resourceName) {
      const was = await readCampaign(t, dev, old.accountId, old.googleCampaign, old.loginCustomerId ?? undefined);
      if (was?.status === "PAUSED") await removeCampaign(t, dev, old.accountId, old.googleCampaign, old.loginCustomerId ?? undefined);
    }
  }
  await ctx.runMutation(internal.googleAds.campaignCreated, { draftId: draft._id, resourceName, geoTargets, readback });
  return { result: { campaign: resourceName, status: live.status, reconciled: found, matches: readback.matches }, providerRef: resourceName };
}

const adsCampaign: Executor = async (ctx, { job, token, payload }) => {
  const t = need(token);
  const dev = developer(job.companyId);
  const draft = await ctx.runQuery(internal.googleAds.draftFor, { draftId: str(payload.draftId, "a draft") as Id<"googleAdDrafts"> });
  if (!draft || draft.state !== "approved" || draft.approvedBudgetCents !== draft.dailyBudgetCents) return { outcome: "cancelled", error: "The campaign is no longer approved as drafted." };
  const login = draft.loginCustomerId ?? undefined;
  const fail = async (problem: string) => {
    await ctx.runMutation(internal.googleAds.campaignFailed, { draftId: draft._id, problem });
    return { outcome: "failed" as const, error: problem };
  };
  // Nothing is created that could not run as drafted: an empty campaign is never made.
  const problem = campaignProblem(draft);
  if (problem) return fail(`Not created: ${problem}`);
  const real = await testRunProblem(t, dev, job.companyId, draft.accountId, login);
  if (real) return fail(`Not created: ${real}`);
  if (draft.exactAreas && draft.marketing) {
    try {
      return await marketingCampaign(ctx, t, dev, draft, fail);
    } catch (error) {
      if (final(error)) await ctx.runMutation(internal.googleAds.campaignFailed, { draftId: draft._id, problem: `Google Ads refused the campaign: ${(error as GoogleError).message}` });
      throw error;
    }
  }
  // Never two campaigns for one draft: look it up by its unique name first. Creation is one atomic request,
  // so a campaign found here has its ad group, keywords, ad and locations too.
  const already = await campaignByName(t, dev, draft.accountId, draft.name, login);
  if (already) {
    await ctx.runMutation(internal.googleAds.campaignCreated, { draftId: draft._id, resourceName: already.resourceName });
    return { result: { campaign: already.resourceName, status: already.status, reconciled: true }, providerRef: already.resourceName };
  }
  const areas = [...draft.postalCodes, ...(draft.cities ?? [])];
  const places = await suggestGeoTargets(t, dev, areas);
  const missed = areas.filter((term) => !places.some((p) => p.term === term));
  if (places.length === 0) return fail(`Not created: Google Ads didn’t recognize any of the draft’s ZIP codes or cities (${areas.slice(0, 5).join(", ")}).`);
  const copy = draftCopy(draft);
  try {
    const resourceName = await createPausedCampaign(t, dev, draft.accountId, { name: draft.name, dailyBudgetMicros: draft.dailyBudgetCents * 10_000, keywords: draft.keywords, matchType: draft.keywordMatch === "exact" ? "EXACT" : "PHRASE", headlines: copy.headlines, descriptions: copy.descriptions, finalUrl: draft.finalUrl, geoTargets: [...new Set(places.map((p) => p.resourceName))] }, login);
    const note = missed.length ? `Created paused. Google Ads didn’t recognize ${missed.slice(0, 5).join(", ")}${missed.length > 5 ? " and others" : ""}, so the ads don’t target ${missed.length === 1 ? "it" : "them"}.` : undefined;
    await ctx.runMutation(internal.googleAds.campaignCreated, { draftId: draft._id, resourceName, note });
    return { result: { campaign: resourceName, status: "PAUSED", locations: places.length, unmatched: missed }, providerRef: resourceName };
  } catch (error) {
    if (final(error)) await ctx.runMutation(internal.googleAds.campaignFailed, { draftId: draft._id, problem: `Google Ads refused the campaign: ${(error as GoogleError).message}` });
    throw error;
  }
};

const adsActivate: Executor = async (ctx, { job, token, payload }) => {
  const t = need(token);
  const dev = developer(job.companyId);
  const draft = await ctx.runQuery(internal.googleAds.draftFor, { draftId: str(payload.draftId, "a draft") as Id<"googleAdDrafts"> });
  if (!draft || draft.state !== "created_paused" || !draft.googleCampaign || !draft.activatedBy) return { outcome: "cancelled", error: "Turning this campaign on is no longer authorized." };
  const login = draft.loginCustomerId ?? undefined;
  const real = await testRunProblem(t, dev, job.companyId, draft.accountId, login);
  if (real) {
    await ctx.runMutation(internal.googleAds.campaignNotActivated, { draftId: draft._id, problem: `Not turned on: ${real}` });
    return { outcome: "failed", error: `Not turned on: ${real}` };
  }
  const live = await campaignByName(t, dev, draft.accountId, draft.name, login);
  if (!live) return { outcome: "failed", error: "The campaign is not in Google Ads any more." };
  if (live.status !== "ENABLED") {
    // A campaign without an ad, keywords or locations would spend on nothing useful: it stays paused, and the Owner is told why.
    const gaps = await campaignGaps(t, dev, draft.accountId, live.resourceName, login);
    if (gaps.length) {
      const problem = `Not turned on: in Google Ads this campaign is missing ${gaps.join(", ")}. It stays paused. Make a new draft, or add ${gaps.length === 1 ? "it" : "them"} in Google Ads.`;
      await ctx.runMutation(internal.googleAds.campaignNotActivated, { draftId: draft._id, problem });
      return { outcome: "failed", error: problem };
    }
    await setCampaignStatus(t, dev, draft.accountId, live.resourceName, "ENABLED", login);
  }
  await ctx.runMutation(internal.googleAds.campaignActivated, { draftId: draft._id });
  return { result: { campaign: live.resourceName, status: "ENABLED" }, providerRef: live.resourceName };
};

/**
 * Marketing's update post on the Business Profile location (convex/marketingExecution.ts). Checked again first; a
 * post whose answer was lost is looked for before posting again, so it never appears twice.
 */
const marketingPost: Executor = async (ctx, { token, payload, reconcile }) => {
  const t = need(token);
  const actionId = str(payload.actionId, "a step") as Id<"marketingActions">;
  const claimed: Claim = await ctx.runMutation(internal.marketingExecution.claim, { actionId, part: "business" });
  if (!claimed.ok || claimed.kind !== "business") return { outcome: "cancelled", error: claimed.ok ? "Not a Business Profile post." : claimed.why };
  const flat = (text?: string) => (text ?? "").trim().split(/\s+/).join(" ");
  if (reconcile) {
    const found = (await recentLocalPosts(t, claimed.parent)).find((p) => flat(p.summary) === flat(claimed.caption) && Date.parse(p.createTime ?? "") >= claimed.since - 60_000);
    if (found) {
      await ctx.runMutation(internal.marketingExecution.targetResult, { actionId, target: "google_business", state: "published", externalId: found.name, ...(found.searchUrl ? { url: found.searchUrl } : {}) });
      return { result: { published: true, reconciled: true }, providerRef: found.name };
    }
  }
  try {
    const post = await createLocalPost(t, claimed.parent, { summary: claimed.caption, ...(claimed.photoUrl ? { photoUrl: claimed.photoUrl } : {}) });
    if (!post.name) throw new GoogleError("uncertain", "Google didn't return the post.");
    await ctx.runMutation(internal.marketingExecution.targetResult, { actionId, target: "google_business", state: "published", externalId: post.name, ...(post.searchUrl ? { url: post.searchUrl } : {}) });
    return { result: { published: true }, providerRef: post.name };
  } catch (error) {
    if (final(error)) await ctx.runMutation(internal.marketingExecution.targetResult, { actionId, target: "google_business", state: "failed", problem: (error as GoogleError).message });
    throw error;
  }
};

/**
 * Marketing turning a campaign it created on, back on, off, or to a new daily budget (convex/marketingExecution.ts).
 * Checked again first, including the ad-spend authorization. Each change reads the campaign and sets the state
 * wanted, so a retry after a lost answer finds it done instead of changing it twice.
 */
const marketingAds: Executor = async (ctx, { job, token, payload }) => {
  const t = need(token);
  const dev = developer(job.companyId);
  const actionId = str(payload.actionId, "a step") as Id<"marketingActions">;
  const claimed: Claim = await ctx.runMutation(internal.marketingExecution.claim, { actionId, part: "ads" });
  if (!claimed.ok || claimed.kind !== "ads") return { outcome: "cancelled", error: claimed.ok ? "Not a campaign change." : claimed.why };
  const login = claimed.loginCustomerId ?? undefined;
  const micros = claimed.dailyCents * 10_000;
  const done = (detail: string, status: "ENABLED" | "PAUSED", dailyCents?: number) => ctx.runMutation(internal.marketingExecution.adsResult, { actionId, ok: true, detail, status, ...(dailyCents ? { dailyCents } : {}) });
  const refused = async (detail: string, differences?: string[]) => {
    await ctx.runMutation(internal.marketingExecution.adsResult, { actionId, ok: false, detail, ...(differences ? { differences } : {}) });
    return { outcome: "failed" as const, error: detail };
  };
  /** The last look before a request that changes the account: Stop, a new version or an ended authorization stops it. */
  const allowed = async () => ctx.runMutation(internal.marketingExecution.stillAllowed, { actionId });
  /** Accepted isn't done: the campaign is read again, and only what Google Ads then says is recorded. */
  const confirm = async (wanted: "ENABLED" | "PAUSED") => {
    const now = await campaignBudget(t, dev, claimed.accountId, claimed.resourceName, login);
    if (now?.status !== wanted) throw new GoogleError("uncertain", `Google Ads hasn't confirmed the campaign is ${wanted === "PAUSED" ? "paused" : "on"}.`);
  };
  const live = await campaignBudget(t, dev, claimed.accountId, claimed.resourceName, login);
  if (!live) return refused("The campaign is not in Google Ads any more.");
  const status = live.status === "ENABLED" ? "ENABLED" : "PAUSED";
  if (claimed.step === "pause") {
    if (live.status !== "PAUSED") {
      await setCampaignStatus(t, dev, claimed.accountId, claimed.resourceName, "PAUSED", login);
      await confirm("PAUSED");
    }
    await done("Google Ads confirmed the campaign is paused.", "PAUSED");
    return { result: { campaign: claimed.resourceName, status: "PAUSED" }, providerRef: claimed.resourceName };
  }
  const real = await testRunProblem(t, dev, job.companyId, claimed.accountId, login);
  if (real) return refused(`Not ${claimed.step === "adjust_budget" ? "changed" : "turned on"}: ${real}`);
  if (claimed.step === "adjust_budget") {
    if (live.amountMicros !== micros) {
      const ok = await allowed();
      if (!ok.ok) return refused(`Not changed: ${ok.why}`);
      await setBudgetAmount(t, dev, claimed.accountId, live.budget, micros, login);
    }
    await done(`Google Ads confirmed the daily budget is $${(claimed.dailyCents / 100).toFixed(2)}.`, status, claimed.dailyCents);
    return { result: { campaign: claimed.resourceName, dailyCents: claimed.dailyCents }, providerRef: claimed.resourceName };
  }
  if (live.status !== "ENABLED") {
    // A campaign missing an ad, keywords or locations would spend on nothing useful: it stays paused.
    const gaps = await campaignGaps(t, dev, claimed.accountId, claimed.resourceName, login);
    if (gaps.length) return refused(`Not turned on: in Google Ads this campaign is missing ${gaps.join(", ")}. It stays paused.`);
    if (claimed.managed) {
      // Made from an approved plan: anything changed in Google Ads since stops it, and is said, instead of being set back.
      const draft = await ctx.runQuery(internal.googleAds.draftFor, { draftId: claimed.draftId });
      const now = await readCampaign(t, dev, claimed.accountId, claimed.resourceName, login);
      const readback = draft && now ? compareGoogle(planOf(draft), now, todayUtc()) : null;
      if (!readback?.matches) return refused(`Not turned on: what is in Google Ads isn't what was approved. ${readback?.differences.slice(0, 3).join(" ") ?? ""} It stays paused.`.trim(), readback?.differences ?? ["The campaign couldn't be read back."]);
      if (now?.ads[0]?.approval === "DISAPPROVED") return refused("Not turned on: Google didn't approve the ad. It stays paused.");
    }
    const ok = await allowed();
    if (!ok.ok) return refused(`Not turned on: ${ok.why}`);
    // An older campaign runs at the budget authorized, whatever the account says now.
    if (!claimed.managed && live.amountMicros !== micros) await setBudgetAmount(t, dev, claimed.accountId, live.budget, micros, login);
    await setCampaignStatus(t, dev, claimed.accountId, claimed.resourceName, "ENABLED", login);
    await confirm("ENABLED");
  }
  await done(`Google Ads confirmed the campaign is running at $${(claimed.dailyCents / 100).toFixed(2)} a day.`, "ENABLED", claimed.dailyCents);
  return { result: { campaign: claimed.resourceName, status: "ENABLED" }, providerRef: claimed.resourceName };
};

const adsSnapshot: Executor = async (ctx, { job, token, payload }) => {
  const t = need(token);
  const account = str(payload.accountId, "an ad account");
  const rows = await performance(t, developer(job.companyId), account, typeof payload.loginCustomerId === "string" ? payload.loginCustomerId : undefined);
  await ctx.runMutation(internal.googleAds.storeSnapshot, { companyId: job.companyId, accountId: customerId(account), rows: rows.slice(0, 200) });
  return { result: { campaigns: rows.length } };
};

/**
 * Marketing's read of Google Ads (docs/marketing/00-architecture.md): daily results and status for the campaigns an
 * Owner said they launched. Two Google Ads queries; nothing in the account changes.
 */
const marketingResultsRead: Executor = async (ctx, { job, token, payload }) => {
  const t = need(token);
  const account = str(payload.accountId, "an ad account");
  const login = typeof payload.loginCustomerId === "string" ? payload.loginCustomerId : undefined;
  const asked = (Array.isArray(payload.campaigns) ? payload.campaigns : []) as { campaignId: Id<"marketingCampaigns">; externalId: string }[];
  // A campaign changed since this was queued (ended, archived, its id corrected) is read as it is now.
  const campaigns = await ctx.runQuery(internal.marketingResults.stillReadable, { companyId: job.companyId, campaignIds: asked.map((c) => c.campaignId) });
  if (!campaigns.length) return { result: { campaigns: 0 } };
  const externals = campaigns.map((c) => c.externalId);
  const from = str(payload.from, "a first day");
  const to = str(payload.to, "a last day");
  const [daily, statuses] = await Promise.all([campaignDaily(t, developer(job.companyId), account, externals, from, to, login), campaignStatuses(t, developer(job.companyId), account, externals, login)]);
  const byExternal = new Map(campaigns.map((c) => [c.externalId.replace(/\D/g, ""), c.campaignId]));
  const rows = daily.flatMap((row) => {
    const campaignId = byExternal.get(row.externalCampaignId);
    return campaignId ? [{ campaignId, ...row }] : [];
  });
  const shaped = [...statuses.entries()].flatMap(([external, status]) => {
    const campaignId = byExternal.get(external);
    return campaignId ? [{ campaignId, status: status.status, detail: status.detail }] : [];
  });
  const out = await ctx.runMutation(internal.marketingResults.storeReported, { companyId: job.companyId, source: "google", rows, statuses: shaped });
  return { result: { campaigns: campaigns.length, days: out.stored } };
};

/** What a Google Ads account says about itself, for the launch checks. A read. */
const marketingAccount: Executor = async (ctx, { job, token, payload }) => {
  const account = str(payload.accountId, "an ad account");
  try {
    await checkAccount(ctx, need(token), developer(job.companyId), job.companyId, account, typeof payload.loginCustomerId === "string" ? payload.loginCustomerId : undefined);
  } catch (error) {
    if (!(error instanceof GoogleError) || error.retryable) throw error;
    await ctx.runMutation(internal.marketingExecution.accountChecked, { companyId: job.companyId, platform: "google", accountId: customerId(account), standing: "unknown", billing: "unknown", problem: error.message });
  }
  return {};
};

/** How a campaign Selestial runs is doing: read back in full, with its results by day. Two reads, nothing changed. */
const marketingObserve: Executor = async (ctx, { job, token, payload }) => {
  const t = need(token);
  const campaignId = str(payload.campaignId, "a campaign") as Id<"marketingCampaigns">;
  const seen = await ctx.runQuery(internal.marketingExecution.observing, { campaignId });
  if (!seen) return { outcome: "cancelled", error: "Selestial doesn't run this campaign any more." };
  const { draft } = seen;
  const login = seen.loginCustomerId ?? undefined;
  const live = await readCampaign(t, developer(job.companyId), draft.accountId, draft.googleCampaign!, login);
  if (seen.externalId) {
    const daily = await campaignDaily(t, developer(job.companyId), draft.accountId, [seen.externalId], seen.from, seen.today, login);
    if (daily.length) await ctx.runMutation(internal.marketingResults.storeReported, { companyId: job.companyId, source: "google", rows: daily.map((row) => ({ campaignId, ...row })), statuses: [] });
  }
  const what = googleDelivery(live, 0);
  await ctx.runMutation(internal.marketingExecution.observed, { campaignId, draftId: draft._id, ...what, running: live?.status === "ENABLED" && what.delivery !== "ended", stateThen: seen.stateThen, resultsRead: seen.externalId !== null, ...(live && draft.exactAreas ? { readback: compareGoogle(planOf(draft), live, todayUtc()) } : {}), ...(live?.dailyMicros ? { liveDailyCents: Math.round(live.dailyMicros / 10_000) } : {}) });
  return { result: { delivery: what.delivery } };
};

/** Keyword ideas for Marketing's research: Keyword Planner, a read. A failure is saved on the research, not retried. */
const marketingKeywords: Executor = async (ctx, { job, token, payload }) => {
  const runId = str(payload.runId, "a research run") as Id<"marketingRuns">;
  const seeds = (Array.isArray(payload.seeds) ? payload.seeds : []).filter((s): s is string => typeof s === "string");
  const title = `Google keyword ideas: ${seeds.slice(0, 3).join(", ")}`;
  try {
    // The whole United States: Keyword Planner's estimate for a smaller area needs its location id.
    const ideas = await keywordIdeas(need(token), developer(job.companyId), str(payload.accountId, "an ad account"), seeds, ["2840"], typeof payload.loginCustomerId === "string" ? payload.loginCustomerId : undefined);
    const usd = (cents: number | null) => (cents === null ? null : `$${(cents / 100).toFixed(2)}`);
    const findings = ideas.slice(0, 25).map((idea) => {
      const range = [usd(idea.lowBidCents), usd(idea.highBidCents)].filter((x): x is string => x !== null).join(" to ");
      const volume = idea.monthlySearches !== null ? `about ${idea.monthlySearches.toLocaleString("en-US")} searches a month` : "no search volume given";
      const competition = idea.competition ? `, ${idea.competition.toLowerCase()} competition` : "";
      return { statement: `"${idea.text}": ${volume}${competition}${range ? `, top-of-page bids ${range}` : ""}.`, basis: "estimate" as const, detail: "Google's estimate for the whole United States, not your area. Bids are what advertisers paid, not what you would." };
    });
    await ctx.runMutation(internal.marketingResearch.finishResearch, { runId, kind: "keyword_ideas", title, findings, sourceUrl: null, note: findings.length ? null : "Google returned no keyword ideas for these words." });
    return { result: { ideas: findings.length } };
  } catch (error) {
    const refused = error instanceof GoogleError && (error.kind === "forbidden" || error.kind === "auth");
    const why = refused ? "Google refused the keyword ideas. Keyword Planner needs Basic or Standard access for Selestial's Google Cloud project, and a connected account that can use it." : error instanceof Error ? error.message.slice(0, 200) : "Google couldn't be asked just now.";
    await ctx.runMutation(internal.marketingResearch.finishResearch, { runId, kind: "keyword_ideas", title, findings: [], sourceUrl: null, note: why });
    return { outcome: "failed", error: why };
  }
};

const lsaPoll: Executor = async (ctx, { job, token, payload }) => {
  const t = need(token);
  const account = str(payload.accountId, "an ad account");
  const since = typeof payload.since === "string" ? payload.since : lsaSince(undefined, Date.now());
  const leads = await localServicesLeads(t, developer(job.companyId), account, since, typeof payload.loginCustomerId === "string" ? payload.loginCustomerId : undefined);
  let added = 0;
  const taken = leads.slice(0, 200);
  for (const lead of taken) {
    const outcome = await ctx.runMutation(internal.googleAds.ingestLead, { companyId: job.companyId, source: "local_services", externalId: lead.id, name: lead.name, phone: lead.phone, campaign: lead.type });
    if (outcome.created) added += 1;
  }
  // Oldest first, so the cursor only moves past leads that were actually taken.
  const newest = taken.map((lead) => lead.createdAt).filter(Boolean).sort().at(-1);
  if (newest) await ctx.runMutation(internal.googleAds.advanceLsaCursor, { companyId: job.companyId, accountId: account, newest });
  return { result: { seen: leads.length, added, since } };
};

const conversion: Executor = async (ctx, { token, payload, reconcile }) => {
  const t = need(token);
  const plan = await ctx.runQuery(internal.googleAds.conversionPlan, { conversionId: str(payload.conversionId, "a conversion") as Id<"googleConversions"> });
  if (!plan.ok) {
    await ctx.runMutation(internal.googleAds.conversionResult, { conversionId: payload.conversionId as Id<"googleConversions">, status: "skipped", reason: plan.why });
    return { outcome: "cancelled", error: plan.why };
  }
  // Data Manager dedupes on the transaction id, so sending again after a lost answer does not count twice.
  let answer: Awaited<ReturnType<typeof ingest>>;
  try {
    answer = await ingest(t, plan.destination, [plan.event]);
  } catch (error) {
    if (!final(error) && !(error instanceof GoogleError && error.kind === "auth")) throw error;
    const message = (error as GoogleError).message;
    await ctx.runMutation(internal.googleAds.conversionResult, { conversionId: plan.conversionId, status: "rejected", reason: "Google did not accept this report.", diagnostics: JSON.stringify({ kind: (error as GoogleError).kind, message }) });
    // No access to the conversion action: nothing more is sent there until the Owner fixes it and chooses it again.
    if ((error as GoogleError).kind === "forbidden" || (error as GoogleError).kind === "not_found") await ctx.runMutation(internal.google.setResourceAccess, { resourceId: plan.destinationId, access: "lost", note: `Google refused a report: ${message}`.slice(0, 300) });
    return { outcome: "failed", error: message };
  }
  await ctx.runMutation(internal.googleAds.conversionResult, { conversionId: plan.conversionId, status: "sent", diagnostics: JSON.stringify({ requestId: answer.requestId, warnings: answer.warnings.slice(0, 5), reconciled: reconcile }) });
  // A destination that could not be looked up beforehand is confirmed by Google accepting a report.
  if (!plan.destinationVerified) await ctx.runMutation(internal.google.setResourceAccess, { resourceId: plan.destinationId, access: "verified", note: "Ready. Google accepted a booked-visit report." });
  return { result: { requestId: answer.requestId }, providerRef: answer.requestId ?? undefined };
};

const routeProposal: Executor = async (ctx, { job, payload }) => {
  const proposal = await ctx.runAction(internal.googleRoutes.propose, { companyId: job.companyId, day: str(payload.day, "a day") });
  return proposal.ok ? { result: proposal } : { outcome: "failed", error: proposal.why };
};

const travelRefresh: Executor = async (ctx, { job }) => {
  await ctx.runAction(internal.googleRoutes.refreshTravel, { companyId: job.companyId });
  return {};
};

const busyRefresh: Executor = async (ctx, { job }) => {
  await ctx.runAction(internal.googleCalendar.refreshBusy, { companyId: job.companyId });
  return {};
};

const calendarWatch: Executor = async (ctx, { job }) => {
  await ctx.runAction(internal.googleCalendar.ensureWatch, { companyId: job.companyId });
  return {};
};

const businessWatch: Executor = async (ctx, { job }) => {
  await ctx.runAction(internal.googleBusiness.ensureNotifications, { companyId: job.companyId });
  return {};
};

const gmailWatch: Executor = async (ctx, { payload }) => {
  await ctx.runAction(internal.recruiterGmailWatch.ensure, { connectionId: str(payload.mailboxId, "a mailbox") as Id<"mailboxConnections"> });
  return {};
};

export const EXECUTORS: Record<Doc<"googleJobs">["kind"], Executor> = {
  drive_upload: driveUpload,
  doc_export: docExport,
  sheet_export: sheetExport,
  knowledge_import: knowledgeImport,
  applicant_file: applicantFile,
  calendar_sync: calendarSync,
  calendar_event: calendarSync,
  busy_refresh: busyRefresh,
  calendar_watch: calendarWatch,
  review_reply: reviewReply,
  reviews_sync: reviewsSync,
  business_watch: businessWatch,
  ads_campaign: adsCampaign,
  ads_activate: adsActivate,
  marketing_post: marketingPost,
  marketing_ads: marketingAds,
  marketing_account: marketingAccount,
  marketing_observe: marketingObserve,
  ads_snapshot: adsSnapshot,
  marketing_results: marketingResultsRead,
  marketing_keywords: marketingKeywords,
  lsa_poll: lsaPoll,
  conversion,
  gmail_watch: gmailWatch,
  route_proposal: routeProposal,
  travel_refresh: travelRefresh,
};
