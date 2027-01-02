/**
 * Google Drive, Docs and Sheets for a company: reading the files the Owner chose as knowledge, saving
 * records (photos, resumes, agreements, reports) into the folders the Owner chose, exporting an agreement
 * as a Google Doc, and the schedule as a Google Sheet. Every write is a googleJobs job with a key, so it
 * happens once even if asked twice.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { jobEvidence } from "./lib/checklist/records";
import { companyMutation, companyQuery, managerMutation, ownerMutation } from "./lib/builders";
import { emailLayout, emailText, escapeHtml } from "./lib/email/layout";
import { platformClosing } from "./lib/email/platformIdentity";
import { emailProvider } from "./lib/email/provider";
import { notFound, userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { can } from "./lib/agreements/access";
import { load as loadAgreement, versionRow } from "./lib/agreements/store";
import { activeConnection, requireFeature } from "./lib/google/connection";
import { enabledFeatures } from "./lib/google/features";
import { enqueue } from "./lib/google/jobs";
import { queueScheduleExport, scheduleRows, sheetsMade } from "./lib/google/schedule";
import { syncKey } from "./knowledgeDrive";
import type { Role } from "./lib/roles";

const PURPOSES = ["photos", "resumes", "agreements", "reports", "creative", "documents"] as const;
export const purposeValidator = v.union(...PURPOSES.map((p) => v.literal(p)));

async function outputFolder(ctx: Parameters<typeof requireFeature>[0], companyId: Id<"companies">, purpose: (typeof PURPOSES)[number]): Promise<Doc<"googleResources">> {
  const rows = await ctx.db.query("googleResources").withIndex("by_company_kind", (q) => q.eq("companyId", companyId).eq("kind", "drive_output")).take(50);
  const folder = rows.find((r) => r.purpose === purpose && r.access !== "lost") ?? rows.find((r) => !r.purpose && r.access !== "lost");
  if (!folder) throw userError(`No Drive folder is chosen for ${purpose}. The Owner chooses one under Settings › Connected apps › Google.`);
  return folder;
}

const readKey = (resourceId: Id<"googleResources">) => syncKey(resourceId);

/** Reads a chosen Drive file or folder again into Company knowledge (convex/knowledgeDrive.ts). Nothing read is used until a person approves it. */
export const importKnowledge = ownerMutation({
  args: { resourceId: v.id("googleResources") },
  handler: async (ctx, args) => {
    const resource = await ctx.db.get(args.resourceId);
    if (!resource || resource.companyId !== ctx.companyId || resource.kind !== "drive_source") notFound();
    // A spreadsheet sent to knowledge from Google Sheets is read with that connection; a Drive pick with Drive's.
    const owner = await ctx.db.get(resource!.connectionId);
    const connection = await requireFeature(ctx, ctx.companyId, owner?.feature === "sheets" ? "sheets" : "drive");
    return enqueue(ctx, { companyId: ctx.companyId, connectionId: connection._id, kind: "knowledge_import", key: readKey(resource._id), payload: { resourceId: resource._id }, requestedBy: ctx.member._id });
  },
});

/** A knowledge source Selestial just confirmed it can reach is read straight away, as if the Owner who added it asked. */
export const readAfterCheck = internalMutation({
  args: { resourceId: v.id("googleResources") },
  handler: async (ctx, args) => {
    const resource = await ctx.db.get(args.resourceId);
    if (!resource || resource.kind !== "drive_source" || resource.access !== "verified") return null;
    const connection = await ctx.db.get(resource.connectionId);
    if (!connection || connection.status !== "connected") return null;
    await enqueue(ctx, { companyId: resource.companyId, connectionId: connection._id, kind: "knowledge_import", key: readKey(resource._id), payload: { resourceId: resource._id }, requestedBy: resource.addedBy });
    return null;
  },
});

/**
 * Exports one version of an agreement as a Google Doc in the agreements folder. It is a copy for reading
 * and sharing: it does not send, approve or sign anything, and the agreement's state does not change.
 */
type Asker = MutationCtx & Parameters<typeof loadAgreement>[0] & { member: Doc<"members">; role: Role };

export async function queueAgreementExport(ctx: Asker, agreementId: string, version?: number) {
  const companyId = ctx.company._id;
  const agreement = await loadAgreement(ctx, agreementId);
  if (!can(ctx.role, "archiveExport")) throw userError("Your role cannot export agreements.", "not_allowed");
  const connection = await requireFeature(ctx, companyId, "drive");
  const folder = await outputFolder(ctx, companyId, "agreements");
  const row = await versionRow(ctx, agreement, version ?? agreement.signedVersion ?? agreement.currentVersion);
  // Asked again after an export failed, it is tried again; one that worked is never made twice.
  const queued = await enqueue(ctx, { companyId, connectionId: connection._id, kind: "doc_export", key: `doc_export:${agreement._id}:v${row.version}`, payload: { agreementId: agreement._id, version: row.version, resourceId: folder._id }, requestedBy: ctx.member._id, again: true });
  await recordEvent(ctx, { companyId, type: "agreement.google_doc_requested", actor: byMember(ctx), subject: { table: "agreements", id: agreement._id }, data: { version: row.version } });
  return { ...queued, agreementId: agreement._id, version: row.version, workflow: agreement.workflow };
}

/**
 * Exports one version of an agreement as a Google Doc in the agreements folder. It is a copy for reading
 * and sharing: it does not send, approve or sign anything, and the agreement's state does not change.
 */
export const exportAgreement = companyMutation({
  args: { agreementId: v.string(), version: v.optional(v.number()) },
  handler: async (ctx, args) => queueAgreementExport({ ...ctx, company: ctx.company }, args.agreementId, args.version),
});

/** Whether an agreement can be saved as a Google Doc now: Drive connected and granted, and a folder chosen for agreements. */
export const docExportReady = companyQuery({
  args: {},
  handler: async (ctx) => {
    const connection = await activeConnection(ctx, ctx.companyId, "drive");
    const connected = connection?.status === "connected" && enabledFeatures(connection.grantedScopes).includes("drive");
    const folder = connected ? await chosenFolder(ctx, ctx.companyId, "agreements") : null;
    return { connected, folder: folder?.label ?? null };
  },
});

/** Where each export of an agreement stands, with its Google link once it exists. */
export const exportsFor = companyQuery({
  args: { agreementId: v.string() },
  handler: async (ctx, args) => {
    const agreement = await loadAgreement({ ...ctx, company: ctx.company }, args.agreementId);
    const rows = [];
    for (let version = agreement.currentVersion; version >= 1 && rows.length < 10; version -= 1) {
      const job = await ctx.db.query("googleJobs").withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId).eq("key", `doc_export:${agreement._id}:v${version}`)).first();
      if (job) rows.push({ version, status: job.status, link: job.result ? ((JSON.parse(job.result) as { webViewLink?: string }).webViewLink ?? null) : null, error: job.lastError ?? null });
    }
    return rows;
  },
});

/** The folder chosen for this purpose (or a general one), or null. Never throws: for saving on Selestial's own initiative. */
async function chosenFolder(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">, purpose: (typeof PURPOSES)[number], options: { ownFolderOnly?: boolean } = {}): Promise<Doc<"googleResources"> | null> {
  const rows = await ctx.db.query("googleResources").withIndex("by_company_kind", (q) => q.eq("companyId", companyId).eq("kind", "drive_output")).take(50);
  const own = rows.find((r) => r.purpose === purpose && r.access !== "lost") ?? null;
  if (options.ownFolderOnly) return own;
  return own ?? rows.find((r) => !r.purpose && r.access !== "lost") ?? null;
}

/**
 * Saves a finished record (a visit's photos, a signed agreement) to the Drive folder the Owner chose for it,
 * when Drive is connected and granted and a folder is chosen; otherwise does nothing. Each file is one job with
 * its own key, so asking twice saves it once, and a lost answer is looked up by that key before any retry
 * (googleExecutors.driveUpload). A backend that is not production never writes it (convex/lib/google/http.ts).
 */
export async function copyToDrive(ctx: MutationCtx, companyId: Id<"companies">, input: { record: string; storageId: Id<"_storage">; name: string; mimeType: string; purpose: (typeof PURPOSES)[number]; /** Only the folder chosen for this purpose, never the general one. */ ownFolderOnly?: boolean }): Promise<boolean> {
  const connection = await activeConnection(ctx, companyId, "drive");
  if (!connection || connection.status !== "connected" || !enabledFeatures(connection.grantedScopes).includes("drive")) return false;
  const folder = await chosenFolder(ctx, companyId, input.purpose, { ownFolderOnly: input.ownFolderOnly });
  if (!folder) return false;
  await enqueue(ctx, { companyId, connectionId: connection._id, kind: "drive_upload", key: `drive_upload:${input.record}:${folder.externalId}`, payload: { resourceId: folder._id, storageId: input.storageId, name: input.name, mimeType: input.mimeType } });
  return true;
}

/** A completed visit's photos go to the photos folder. */
export async function copyVisitPhotos(ctx: MutationCtx, job: Doc<"jobs">): Promise<number> {
  const photos = await jobEvidence(ctx, job);
  let queued = 0;
  for (const photo of photos) {
    if (await copyToDrive(ctx, job.companyId, { record: `evidence:${photo._id}`, storageId: photo.storageId, name: `visit-${job._id}-${photo.kind}-${photo.uploadedAt}.jpg`, mimeType: "image/jpeg", purpose: "photos" })) queued += 1;
    else break;
  }
  return queued;
}

/** Saves an agreement's original file or a visit's photo to the folder chosen for it. */
export const saveRecordFile = companyMutation({
  args: { record: v.union(v.object({ table: v.literal("agreementFiles"), id: v.id("agreementFiles") }), v.object({ table: v.literal("evidence"), id: v.id("evidence") })) },
  handler: async (ctx, args) => {
    const connection = await requireFeature(ctx, ctx.companyId, "drive");
    let storageId: Id<"_storage">;
    let name: string;
    let purpose: (typeof PURPOSES)[number];
    let mimeType = "application/octet-stream";
    if (args.record.table === "agreementFiles") {
      const file = await ctx.db.get(args.record.id);
      if (!file || file.companyId !== ctx.companyId || file.classification === "unclassified") notFound();
      if (file.agreementId) await loadAgreement({ ...ctx, company: ctx.company }, file.agreementId);
      else if (file.access !== "company" && ctx.role !== "owner" && !(file.access === "workforce" && ctx.role === "manager")) notFound();
      storageId = file.storageId;
      name = file.name;
      mimeType = file.contentType;
      purpose = file.classification === "agreement" ? "agreements" : "documents";
    } else {
      const photo = await ctx.db.get(args.record.id);
      if (!photo || photo.companyId !== ctx.companyId) notFound();
      storageId = photo.storageId;
      name = `visit-${photo.jobId}-${photo.kind}-${photo.uploadedAt}.jpg`;
      mimeType = "image/jpeg";
      purpose = "photos";
    }
    const folder = await outputFolder(ctx, ctx.companyId, purpose);
    return enqueue(ctx, { companyId: ctx.companyId, connectionId: connection._id, kind: "drive_upload", key: `drive_upload:${args.record.table === "evidence" ? "evidence" : "agreementFiles"}:${args.record.id}:${folder.externalId}`, payload: { resourceId: folder._id, storageId, name, mimeType }, requestedBy: ctx.member._id });
  },
});

/** The next two weeks of visits as a Google Sheet in the reports folder, or several when it is long. Owners and Managers. */
export const exportSchedule = managerMutation({
  args: {},
  handler: async (ctx) => {
    const connection = await requireFeature(ctx, ctx.companyId, "drive");
    const folder = await outputFolder(ctx, ctx.companyId, "reports");
    return queueScheduleExport(ctx, { company: ctx.company, connectionId: connection._id, folderId: folder._id, memberId: ctx.member._id });
  },
});

/** The Drive files chosen as Company knowledge, and how far each got. File names only: never the text read from them. */
export const sources = companyQuery({
  args: {},
  handler: async (ctx) => {
    // Drive's own picks: spreadsheets sent to knowledge from Google Sheets are listed on that page and in Company Knowledge.
    const drive = await activeConnection(ctx, ctx.companyId, "drive");
    const rows = drive ? (await ctx.db.query("googleResources").withIndex("by_company_kind", (q) => q.eq("companyId", ctx.companyId).eq("kind", "drive_source")).take(100)).filter((r) => r.connectionId === drive._id) : [];
    // Reads still to happen or under way, so the page says "being read" only while that is true.
    const reading = new Set<string>();
    for (const status of ["queued", "running", "uncertain"] as const) {
      for (const job of await ctx.db.query("googleJobs").withIndex("by_company_status", (q) => q.eq("companyId", ctx.companyId).eq("status", status)).take(200)) {
        if (job.kind === "knowledge_import") reading.add(String((JSON.parse(job.payload) as { resourceId?: string }).resourceId));
      }
    }
    const known = (await ctx.db.query("knowledgeSources").withIndex("by_company_updated", (q) => q.eq("companyId", ctx.companyId)).take(1000)).filter((s) => s.kind === "drive");
    const out = [];
    for (const resource of rows) {
      const files = known.filter((s) => s.drive?.resourceId === resource._id && s.status !== "removed");
      out.push({ resourceId: resource._id, label: resource.label, access: resource.access, note: resource.accessNote ?? null, reading: resource.access === "unverified" || reading.has(resource._id), files: files.map((f) => ({ name: f.label, status: f.status, fetchedAt: f.syncedAt ?? null })) });
    }
    return out;
  },
});

// ── For the worker ──────────────────────────────────────────────────────────────────────────────

/** One sheet's visits with their clients' names, as the sheet says them. */
export const scheduleSheet = internalQuery({
  args: { companyId: v.id("companies"), visits: v.array(v.object({ startsAt: v.number(), endsAt: v.number(), service: v.string(), status: v.string(), customerId: v.string() })) },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!company) return [];
    return scheduleRows(ctx, company, args.visits);
  },
});

/** Who gets the list of a schedule's sheets: whoever asked, while they still run the company. */
export const scheduleEmail = internalQuery({
  args: { companyId: v.id("companies"), memberId: v.id("members"), set: v.string(), of: v.number() },
  handler: async (ctx, args) => {
    const member = await ctx.db.get(args.memberId);
    const company = await ctx.db.get(args.companyId);
    if (!company || !member || member.companyId !== company._id || member.status !== "active" || (member.role !== "owner" && member.role !== "manager")) return null;
    const sheets = await sheetsMade(ctx, company._id, args.set, args.of);
    return sheets ? { to: member.email, company: company.name, sheets } : null;
  },
});

/** Every sheet of a long schedule, in one email to whoever asked for it. Sent by Selestial itself, never charged as a message. */
export const emailSchedule = internalAction({
  args: { companyId: v.id("companies"), memberId: v.id("members"), set: v.string(), of: v.number(), attempt: v.number() },
  handler: async (ctx, { attempt, ...args }): Promise<null> => {
    const found = await ctx.runQuery(internal.googleDrive.scheduleEmail, args);
    const provider = emailProvider();
    if (!found || !provider) return null;
    const heading = "Your schedule export is ready";
    const intro = `The next two weeks at ${found.company} are in ${found.sheets.length} Google Sheets, in date order. Together they have every visit.`;
    const footnote = "You get this because you asked Selestial for this export. The sheets are in your reports folder in Google Drive, and open for anyone who can open that folder.";
    const closing = platformClosing();
    const result = await provider
      .send({
        to: found.to,
        subject: `${heading} · ${found.company}`,
        html: emailLayout({ preheader: intro, heading, bodyHtml: `<p style="margin:0 0 16px 0;">${escapeHtml(intro)}</p>${found.sheets.map((sheet) => `<p style="margin:0 0 8px 0;">${sheet.link ? `<a href="${escapeHtml(sheet.link)}">${escapeHtml(sheet.title)}</a>` : escapeHtml(sheet.title)}</p>`).join("")}`, footnote, closing }),
        text: emailText({ heading, lines: [intro, ...found.sheets.map((sheet) => (sheet.link ? `${sheet.title}:\n${sheet.link}` : sheet.title))], footnote, closing }),
        // The same key with every try, so trying again can't send it twice.
        idempotencyKey: `schedule-export-${args.companyId}-${args.memberId}-${args.set}`,
      })
      .catch(() => ({ ok: false as const, retryable: true, problem: "" }));
    // The notice in the app has already told them, so after the third try it is left at that.
    if (!result.ok && result.retryable && attempt < 3) await ctx.scheduler.runAfter(attempt * 60_000, internal.googleDrive.emailSchedule, { ...args, attempt: attempt + 1 });
    return null;
  },
});

export const agreementText = internalQuery({
  args: { agreementId: v.id("agreements"), version: v.number() },
  handler: async (ctx, args) => {
    const agreement = await ctx.db.get(args.agreementId);
    if (!agreement) return null;
    const row = await ctx.db.query("agreementVersions").withIndex("by_company_agreement_version", (q) => q.eq("companyId", agreement.companyId).eq("agreementId", agreement._id).eq("version", args.version)).unique();
    return row ? { title: agreement.title, markdown: row.markdown, hash: row.hash, workflow: agreement.workflow } : null;
  },
});

/**
 * Text read from Drive before Company knowledge existed was kept here and handed to Chat unreviewed. It is
 * deleted; Drive files are now read into knowledge sources and used only once a person approves them.
 */
export const purgeLegacyTexts = internalMutation({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db.query("googleDriveTexts").take(500);
    for (const row of rows) await ctx.db.delete(row._id);
    return { deleted: rows.length, more: rows.length === 500 };
  },
});

/** The Google Doc copy of an agreement exists. Recorded on the agreement's history; its status is untouched. */
export const exported = internalMutation({
  args: { companyId: v.id("companies"), agreementId: v.id("agreements"), version: v.number(), link: v.string() },
  handler: async (ctx, args) => {
    const agreement = await ctx.db.get(args.agreementId);
    if (!agreement || agreement.companyId !== args.companyId) return null;
    await recordEvent(ctx, { companyId: args.companyId, type: "agreement.google_doc_exported", actor: { kind: "system" }, subject: { table: "agreements", id: agreement._id }, data: { version: args.version } });
    return null;
  },
});
