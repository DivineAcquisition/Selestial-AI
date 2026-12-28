/**
 * Creative Studio (docs/ai/00-architecture.md, "Creative Studio"). Company-scoped like every other
 * record. Anyone in the company can see the library; Owners and Managers decide what may be used in
 * marketing and spend generation allowance.
 */
import { paginationOptsValidator } from "convex/server";
import { v } from "convex/values";

import { entitledBuilders } from "./lib/builders";
import { lineageOf } from "./lib/ai/lineage";
import { featureOn, isRealWork, ownedAsset, queueGeneration } from "./lib/ai/media";
import { allowanceRow, mediaAllowance, monthKey } from "./lib/ai/usage";
import { readableArtifact } from "./lib/chat/artifacts";
import { notFound, userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { allow } from "./lib/rateLimit";
import { text } from "./lib/text";
import { freshUpload } from "./lib/uploads";
import { requireAdmitted, fileUrl } from "./lib/files/intake";

const { companyMutation, companyQuery, managerMutation } = entitledBuilders({ feature: "creative_studio" });

const IMAGE_TYPES = ["image/jpeg", "image/png", "image/webp"];
const VIDEO_TYPES = ["video/mp4", "video/quicktime", "video/webm"];
const IMAGE_MAX = 20 * 1024 * 1024;
const VIDEO_MAX = 200 * 1024 * 1024;

const sizeParams = v.object({
  size: v.optional(v.union(v.literal("1024x1024"), v.literal("1536x1024"), v.literal("1024x1536"))),
  quality: v.optional(v.union(v.literal("low"), v.literal("medium"), v.literal("high"))),
  n: v.optional(v.number()),
  fast: v.optional(v.boolean()),
  aspectRatio: v.optional(v.union(v.literal("16:9"), v.literal("9:16"))),
  durationSeconds: v.optional(v.number()),
});

export const library = companyQuery({
  /** `archived` lists what was archived instead, so it can be restored. Archiving never deletes the file. */
  args: { paginationOpts: paginationOptsValidator, archived: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const page = await ctx.db
      .query("mediaAssets")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .filter((q) => (args.archived ? q.neq(q.field("archivedAt"), undefined) : q.eq(q.field("archivedAt"), undefined)))
      .paginate(args.paginationOpts);
    const rows = [];
    for (const asset of page.page) {
      rows.push({
        assetId: asset._id,
        kind: asset.kind,
        origin: asset.origin,
        realWork: await isRealWork(ctx, asset),
        label: asset.label,
        contentType: asset.contentType,
        url: await fileUrl(ctx, asset.storageId),
        jobId: asset.jobId ?? null,
        marketingPermission: asset.marketingPermission ? { at: asset.marketingPermission.at, note: asset.marketingPermission.note } : null,
        generation: asset.generation ? { model: asset.generation.model, provider: asset.generation.provider, prompt: asset.generation.prompt, provenance: asset.generation.provenance, jobId: asset.generation.jobId } : null,
        /** Made with AI in another tool and brought in. */
        imported: asset.imported ? { tool: asset.imported.tool, rights: asset.imported.rights } : null,
        jobPhoto: asset.evidenceId !== undefined,
        /** Something a model made is in it, wherever it was put in. */
        containsGenerated: (await lineageOf(ctx, asset)).generated,
        fromSet: asset.creative ? { setId: asset.creative.setId } : null,
        sources: asset.sources ?? [],
        selectedFor: (asset.selectedFor ?? []).map((row) => row.artifactId),
        /** Whether an Owner or Manager decided it may be used in ads and posts (convex/marketingContent.ts). */
        adApproval: asset.adApproval ? { state: asset.adApproval.state, at: asset.adApproval.at, note: asset.adApproval.note ?? null } : null,
        archivedAt: asset.archivedAt ?? null,
        createdAt: asset.createdAt,
      });
    }
    return { ...page, page: rows };
  },
});

export const jobs = companyQuery({
  args: {},
  handler: async (ctx) => {
    const rows = await ctx.db
      .query("mediaJobs")
      .withIndex("by_company_created", (q) => q.eq("companyId", ctx.companyId))
      .order("desc")
      .take(40);
    return rows.map((job) => ({ jobId: job._id, kind: job.kind, model: job.model, provider: job.provider, prompt: job.prompt, promptVersion: job.promptVersion, state: job.state, error: job.error ?? null, outputs: job.outputs, sources: job.sources, params: job.params, createdAt: job.createdAt, finishedAt: job.finishedAt ?? null, canCancel: job.state === "queued" || (job.state === "running" && job.kind === "video_generate") }));
  },
});

export const allowance = companyQuery({
  args: {},
  handler: async (ctx) => {
    const month = monthKey(Date.now());
    const row = await allowanceRow(ctx, ctx.companyId, month);
    const limit = mediaAllowance();
    return {
      month,
      images: { used: row?.imagesUsed ?? 0, reserved: row?.imagesReserved ?? 0, limit: limit.images },
      videos: { used: row?.videosUsed ?? 0, reserved: row?.videosReserved ?? 0, limit: limit.videos },
      imageGeneration: featureOn(ctx.company, "image_generate"),
      videoGeneration: featureOn(ctx.company, "video_generate"),
      canSpend: ctx.role !== "office",
    };
  },
});

export const uploadUrl = companyMutation({
  args: {},
  handler: async (ctx) => {
    if (!(await allow(ctx, `creative.upload:${ctx.member._id}`, 60, 10 * 60_000))) throw userError("Too many uploads in a few minutes. Wait a moment.", "limit");
    return ctx.storage.generateUploadUrl();
  },
});

/**
 * An uploaded photo, video or logo. "original" files are kept exactly as uploaded. A composition is
 * registered with `composedFrom`, and its sources are checked: real work needs marketing permission.
 */
export const register = companyMutation({
  args: { storageId: v.id("_storage"), label: v.string(), kind: v.union(v.literal("image"), v.literal("video"), v.literal("logo")), composedFrom: v.optional(v.array(v.string())), layout: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const claimed = await ctx.db
      .query("mediaAssets")
      .withIndex("by_storage", (q) => q.eq("storageId", args.storageId))
      .first();
    if (claimed) notFound();
    // Only a file just uploaded that no record keeps: never another company's file taken by its id.
    const meta = await freshUpload(ctx, args.storageId);
    if (!meta) notFound();
    const type = (meta.contentType ?? "").toLowerCase();
    const isVideo = args.kind === "video";
    if (isVideo ? !VIDEO_TYPES.includes(type) : !IMAGE_TYPES.includes(type)) {
      await ctx.storage.delete(args.storageId);
      throw userError(isVideo ? "A video must be MP4, MOV or WebM." : "An image must be JPEG, PNG or WebP.");
    }
    await requireAdmitted(ctx, { storageId: args.storageId, policy: "marketing_media", source: "creative.media", companyId: ctx.companyId, fromLink: false });
    if (meta.size > (isVideo ? VIDEO_MAX : IMAGE_MAX)) {
      await ctx.storage.delete(args.storageId);
      throw userError(isVideo ? "A video can be at most 200 MB." : "An image can be at most 20 MB.");
    }
    let sources: string[] | undefined;
    if (args.composedFrom) {
      if (args.composedFrom.length === 0 || args.composedFrom.length > 6) throw userError("A composition uses one to six assets.");
      sources = [];
      for (const sourceId of args.composedFrom) {
        const source = await ownedAsset(ctx, ctx.companyId, sourceId);
        const chain = await lineageOf(ctx, source);
        if (source.origin !== "original" && chain.real && !chain.permitted) throw userError(chain.problems[0], "not_allowed");
        if (chain.real && source.origin === "original" && !source.marketingPermission) throw userError(`"${source.label}" is a real job photo without permission to use it in marketing. An Owner or Manager records that permission first.`, "not_allowed");
        sources.push(source._id);
      }
      if (args.layout && args.layout.length > 4000) throw userError("The layout is too long.");
    }
    const assetId = await ctx.db.insert("mediaAssets", {
      companyId: ctx.companyId,
      kind: args.kind,
      origin: sources ? "composed" : "original",
      storageId: args.storageId,
      contentType: type,
      size: meta.size,
      label: text(args.label, "The name", 120),
      sources: sources as never,
      layout: sources ? args.layout : undefined,
      createdBy: ctx.member._id,
      createdAt: Date.now(),
    });
    await recordEvent(ctx, { companyId: ctx.companyId, type: sources ? "media_asset.composed" : "media_asset.uploaded", actor: byMember(ctx), subject: { table: "mediaAssets", id: assetId } });
    return assetId;
  },
});

/** Brings a visit's evidence photos into the library as real work. The photos themselves are not copied or changed. */
export const importJobPhotos = companyMutation({
  args: { jobId: v.id("jobs") },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job || job.companyId !== ctx.companyId) notFound();
    const evidence = await ctx.db
      .query("evidence")
      .withIndex("by_company_job", (q) => q.eq("companyId", ctx.companyId).eq("jobId", job._id))
      .take(60);
    let added = 0;
    for (const photo of evidence) {
      const existing = await ctx.db
        .query("mediaAssets")
        .withIndex("by_company_evidence", (q) => q.eq("companyId", ctx.companyId).eq("evidenceId", photo._id))
        .first();
      if (existing) continue;
      const meta = await ctx.db.system.get(photo.storageId);
      if (!meta) continue;
      await ctx.db.insert("mediaAssets", { companyId: ctx.companyId, kind: "image", origin: "original", storageId: photo.storageId, contentType: meta.contentType ?? "image/jpeg", size: meta.size, label: `${photo.kind === "before" ? "Before" : photo.kind === "after" ? "After" : "Job photo"} · ${job.serviceType}`, evidenceId: photo._id, jobId: job._id, createdBy: ctx.member._id, createdAt: Date.now() });
      added += 1;
    }
    return { added, found: evidence.length };
  },
});

/** Owners and Managers record that a real job photo or video may be used in marketing. */
export const grantMarketingPermission = managerMutation({
  args: { assetId: v.string(), note: v.string() },
  handler: async (ctx, args) => {
    const asset = await ownedAsset(ctx, ctx.companyId, args.assetId);
    if (asset.origin !== "original") throw userError("Permission is recorded on the original photo or video.");
    await ctx.db.patch(asset._id, { marketingPermission: { by: ctx.member._id, at: Date.now(), note: text(args.note, "How permission was given", 500) } });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "media_asset.marketing_permission", actor: byMember(ctx), subject: { table: "mediaAssets", id: asset._id } });
    return null;
  },
});

/** They changed their mind. Nothing made from it can be used in an ad or a post from now on. What already ran can't be taken back. */
export const revokeMarketingPermission = managerMutation({
  windDown: true,
  args: { assetId: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("mediaAssets", args.assetId);
    const asset = id ? await ctx.db.get(id) : null;
    if (!asset || asset.companyId !== ctx.companyId) notFound();
    await ctx.db.patch(asset._id, { marketingPermission: undefined, ...(asset.adApproval?.state === "approved" ? { adApproval: undefined } : {}) });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "media_asset.permission_withdrawn", actor: byMember(ctx), subject: { table: "mediaAssets", id: asset._id } });
    return null;
  },
});

/**
 * A clip or picture made with AI in another tool, brought in as that. It is labelled AI-made everywhere, it can't be
 * recorded as real work, and the person says which tool made it and that they may use it.
 */
export const importGenerated = managerMutation({
  args: { storageId: v.id("_storage"), label: v.string(), tool: v.string(), rights: v.string() },
  handler: async (ctx, args) => {
    const meta = await freshUpload(ctx, args.storageId);
    if (!meta) notFound();
    const type = (meta.contentType ?? "").toLowerCase();
    const isVideo = VIDEO_TYPES.includes(type);
    const wrong = !isVideo && !IMAGE_TYPES.includes(type) ? "Bring in an MP4, MOV or WebM video, or a JPEG, PNG or WebP image." : meta.size > (isVideo ? VIDEO_MAX : IMAGE_MAX) ? (isVideo ? "A video can be at most 200 MB." : "An image can be at most 20 MB.") : null;
    if (wrong) {
      await ctx.storage.delete(args.storageId);
      throw userError(wrong);
    }
    const now = Date.now();
    const imported = { tool: text(args.tool, "The tool that made it", 80), rights: text(args.rights, "Your rights to use it", 300), by: ctx.member._id, at: now };
    await requireAdmitted(ctx, { storageId: args.storageId, policy: "marketing_media", source: "creative.media", companyId: ctx.companyId, fromLink: false });
    const assetId = await ctx.db.insert("mediaAssets", { companyId: ctx.companyId, kind: isVideo ? "video" : "image", origin: "generated", storageId: args.storageId, contentType: type, size: meta.size, label: text(args.label, "The name", 120), imported, createdBy: ctx.member._id, createdAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "media_asset.ai_imported", actor: byMember(ctx), subject: { table: "mediaAssets", id: assetId } });
    return assetId;
  },
});

/** A generation, reserved against the allowance and run by the media worker. */
export const generate = managerMutation({
  args: { kind: v.union(v.literal("image_generate"), v.literal("image_edit"), v.literal("video_generate")), prompt: v.string(), sources: v.optional(v.array(v.string())), params: sizeParams },
  handler: async (ctx, args) => queueGeneration(ctx, { company: ctx.company, member: ctx.member, kind: args.kind, prompt: args.prompt, sources: args.sources ?? [], params: args.params }),
});

/** Another try with the same prompt and settings, as a new job. Nothing it made before is replaced. */
export const regenerate = managerMutation({
  args: { jobId: v.id("mediaJobs"), prompt: v.optional(v.string()) },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job || job.companyId !== ctx.companyId) notFound();
    const prompt = args.prompt?.trim() ? args.prompt : job.prompt;
    return queueGeneration(ctx, { company: ctx.company, member: ctx.member, kind: job.kind, prompt, sources: job.sources, params: JSON.parse(job.params), promptVersion: prompt === job.prompt ? job.promptVersion : job.promptVersion + 1 });
  },
});

/** Stop a job. A queued job never starts; a running video stops being followed, and the provider may still bill it. */
export const cancel = managerMutation({
  windDown: true,
  args: { jobId: v.id("mediaJobs") },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job || job.companyId !== ctx.companyId) notFound();
    if (job.state !== "queued" && job.state !== "running") throw userError("This job has already finished.");
    if (job.state === "running" && job.kind !== "video_generate") throw userError("An image request cannot be stopped once it is with the provider. It will finish in a moment.");
    await ctx.db.patch(job._id, { state: "cancel_requested", cancelRequestedAt: Date.now() });
    return { note: job.state === "queued" ? "Stopped before anything was sent." : "Selestial will stop waiting. The provider may still finish and bill it." };
  },
});

/** Choose an asset for one of your campaign drafts. Explicit and recorded; nothing is published. */
export const selectForCampaign = managerMutation({
  args: { assetId: v.string(), artifactId: v.string() },
  handler: async (ctx, args) => {
    const asset = await ownedAsset(ctx, ctx.companyId, args.assetId);
    const artifact = await readableArtifact(ctx, ctx.companyId, ctx.member._id, args.artifactId);
    const chain = await lineageOf(ctx, asset);
    if (chain.real && !chain.permitted) throw userError(asset.origin === "original" ? "This real job photo has no marketing permission yet." : chain.problems[0], "not_allowed");
    const selected = (asset.selectedFor ?? []).filter((row) => row.artifactId !== artifact._id);
    await ctx.db.patch(asset._id, { selectedFor: [...selected, { artifactId: artifact._id, by: ctx.member._id, at: Date.now() }] });
    return null;
  },
});

/** Archive hides an asset from the library. Its file is kept, because compositions and campaigns may point at it. */
export const archive = managerMutation({
  windDown: true,
  args: { assetId: v.string() },
  handler: async (ctx, args) => {
    const asset = await ownedAsset(ctx, ctx.companyId, args.assetId);
    await ctx.db.patch(asset._id, { archivedAt: Date.now() });
    return null;
  },
});

/** Puts an archived asset back in the library, with its permission, ad-use decision and history as they were. */
export const restore = managerMutation({
  args: { assetId: v.string() },
  handler: async (ctx, args) => {
    const id = ctx.db.normalizeId("mediaAssets", args.assetId);
    const asset = id ? await ctx.db.get(id) : null;
    if (!asset || asset.companyId !== ctx.companyId || asset.archivedAt === undefined) notFound();
    await ctx.db.patch(asset._id, { archivedAt: undefined });
    return null;
  },
});
