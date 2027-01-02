/**
 * The worker for Google jobs (googleJobs). A cron claims due jobs; each runs as its own action, checks the
 * connection is still connected before it touches Google, and settles with one honest status.
 *
 *  - Bounded retries with backoff for rate limits and Google outages (MAX_ATTEMPTS).
 *  - A write whose answer was lost is "uncertain": its next run first looks the effect up by its key
 *    (reconcile) and only then, if it really did not happen, tries again.
 *  - A job whose worker stopped reporting is swept: a read is queued again, a write becomes uncertain.
 *  - Disconnecting cancels queued jobs; a running job finds the connection gone and stops.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type ActionCtx } from "./_generated/server";
import { accessTokenFor } from "./google";
import { noticeInApp } from "./lib/activation/notices";
import { recordEvent } from "./lib/events";
import { listCalendars } from "./lib/google/calendar";
import { accounts as businessAccounts, locations as businessLocations } from "./lib/google/business";
import { accessibleCustomers, conversionAction, customerId as adsCustomerId, customerInfo, formatCustomerId, managedClients, search as adsSearch } from "./lib/google/ads";
import { FOLDER, getFile, listChildren } from "./lib/google/drive";
import { GoogleError, plainProblem, platformRefusal } from "./lib/google/http";
import { backoff, MAX_ATTEMPTS } from "./lib/google/jobs";
import { adsDeveloperToken } from "./lib/google/platform";
import { allow } from "./lib/rateLimit";
import { EXECUTORS } from "./googleExecutors";
import { scheduleSheetEnded } from "./lib/google/schedule";
import { keywordJobEnded } from "./marketingResearch";
import { marketingJobEnded } from "./lib/marketing/execution";

const STUCK_MS = 15 * 60 * 1000;
const READS: Doc<"googleJobs">["kind"][] = ["calendar_sync", "lsa_poll", "knowledge_import", "marketing_results", "marketing_keywords", "marketing_account", "marketing_observe", "applicant_file"];
/** Writes other people see: a public review reply, an ad going live, a conversion reported. Held while Selestial has suspended the company's outbound activity. */
// Marketing's campaign changes (marketing_ads) are not held here: a pause must go through even then, and its
// claim (convex/marketingExecution.ts) refuses anything else for a suspended company at the moment it runs.
const PUBLIC_WRITES: Doc<"googleJobs">["kind"][] = ["review_reply", "ads_campaign", "ads_activate", "conversion", "marketing_post"];
/** Due jobs looked at in one turn, how many of them start, and how many of those may be one company's. */
const TICK_READS = 200;
const TICK_STARTS = 100;
const COMPANY_STARTS = 25;
const HELD = "Held: Selestial suspended this company's outbound activity.";
/**
 * A public write held through a suspension is only run if it is still this fresh when the suspension ends.
 * Older than this, the reply, ad or conversion was approved for a moment that has passed: it is cancelled
 * and the Owner is told, so they decide again with what is true now.
 */
export const HELD_MAX_AGE_MS = 24 * 60 * 60 * 1000;
const PUBLIC_WRITE_WORDS: Partial<Record<Doc<"googleJobs">["kind"], string>> = { review_reply: "A review reply", ads_campaign: "An ad campaign", ads_activate: "An ad going live", conversion: "A conversion report to Google Ads", marketing_post: "A Business Profile post", marketing_ads: "A change to an ad campaign" };

export const tick = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    let started = 0;
    const startedFor = new Map<string, number>();
    for (const status of ["queued", "uncertain"] as const) {
      const due = await ctx.db.query("googleJobs").withIndex("by_status_next", (q) => q.eq("status", status).lte("nextAt", now)).take(TICK_READS);
      for (const job of due) {
        if (started >= TICK_STARTS) break;
        // A suspension stops public writes too, not only texts and emails (docs/operations/05-recovery-runbook.md).
        if (PUBLIC_WRITES.includes(job.kind)) {
          const company = await ctx.db.get(job.companyId);
          if (!company || company.suspendedAt !== undefined) {
            await ctx.db.patch(job._id, { nextAt: now + 15 * 60_000, lastError: HELD, updatedAt: now });
            continue;
          }
          // Released: a write that waited too long is not run on the Owner's behalf after the fact.
          if (job.lastError === HELD && now - job.createdAt > HELD_MAX_AGE_MS) {
            await ctx.db.patch(job._id, { status: "cancelled", lastError: "Not run: it was held while Selestial had paused this company's outbound activity, and is now out of date.", updatedAt: now });
            await recordEvent(ctx, { companyId: job.companyId, type: "google.job_stale", actor: { kind: "system" }, subject: { table: "companies", id: job.companyId }, data: { kind: job.kind } });
            await noticeInApp(ctx, { companyId: job.companyId, kind: "service_issue", headline: `${PUBLIC_WRITE_WORDS[job.kind] ?? "A Google update"} was not sent to Google`, summary: "It was waiting while Selestial had paused your outbound activity, and is now more than a day old. Nothing was posted. Start it again if you still want it.", key: `google-stale:${job._id}` });
            continue;
          }
        }
        // A company's Google work is paced, so one busy company cannot exhaust the shared quota, nor fill every minute's
        // turn: past its share, its other jobs go behind everyone else's instead of standing in front of them.
        const mine = startedFor.get(job.companyId) ?? 0;
        if (mine >= COMPANY_STARTS || !(await allow(ctx, `google.jobs:${job.companyId}`, 30, 60_000))) {
          await ctx.db.patch(job._id, { nextAt: now + 60_000 });
          continue;
        }
        startedFor.set(job.companyId, mine + 1);
        await ctx.db.patch(job._id, { status: "running", attempts: job.attempts + 1, checkpoint: status === "uncertain" ? "reconcile" : job.checkpoint, updatedAt: now });
        await ctx.scheduler.runAfter(0, internal.googleWork.run, { jobId: job._id });
        started += 1;
      }
    }
    const stuck = await ctx.db.query("googleJobs").withIndex("by_status_next", (q) => q.eq("status", "running")).take(100);
    for (const job of stuck) {
      if (job.updatedAt > now - STUCK_MS) continue;
      await ctx.db.patch(job._id, READS.includes(job.kind) ? { status: "queued", nextAt: now, lastError: "The worker stopped reporting; tried again.", updatedAt: now } : { status: "uncertain", nextAt: now + 60_000, lastError: "The worker stopped reporting, so it is not known whether this happened. It will be checked before anything is retried.", updatedAt: now });
    }
    return started;
  },
});

export const load = internalQuery({
  args: { jobId: v.id("googleJobs") },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job || job.status !== "running") return null;
    const connection = job.connectionId ? await ctx.db.get(job.connectionId) : null;
    return { job, connected: !job.connectionId || connection?.status === "connected" };
  },
});

export const finish = internalMutation({
  args: { jobId: v.id("googleJobs"), outcome: v.union(v.literal("done"), v.literal("retry"), v.literal("uncertain"), v.literal("failed"), v.literal("cancelled")), result: v.optional(v.string()), providerRef: v.optional(v.string()), error: v.optional(v.string()), retryAfterMs: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const job = await ctx.db.get(args.jobId);
    if (!job || job.status !== "running") return null;
    const now = Date.now();
    const base = { updatedAt: now, ...(args.providerRef ? { providerRef: args.providerRef } : {}), ...(args.result ? { result: args.result.slice(0, 20_000) } : {}) };
    if (args.outcome === "done") {
      await ctx.db.patch(job._id, { ...base, status: "done", checkpoint: undefined, lastError: undefined });
      await scheduleSheetEnded(ctx, job, "done");
    } else if (args.outcome === "cancelled") {
      await ctx.db.patch(job._id, { ...base, status: "cancelled", lastError: args.error?.slice(0, 500) });
      // A job that won't run again ends Marketing's keyword ideas run waiting on it (connection gone, no access).
      await keywordJobEnded(ctx, job, args.error);
      await marketingJobEnded(ctx, job, "cancelled", args.error);
      await scheduleSheetEnded(ctx, job, "stopped");
    } else if (args.outcome === "failed" || job.attempts >= MAX_ATTEMPTS) {
      const why = args.outcome === "failed" ? args.error : `Gave up after ${job.attempts} attempts: ${args.error ?? ""}`;
      await ctx.db.patch(job._id, { ...base, status: "failed", lastError: why?.slice(0, 500) });
      await recordEvent(ctx, { companyId: job.companyId, type: "google.job_failed", actor: { kind: "system" }, subject: { table: "companies", id: job.companyId }, data: { kind: job.kind } });
      await keywordJobEnded(ctx, job, why);
      await marketingJobEnded(ctx, job, "failed", why);
      await scheduleSheetEnded(ctx, job, "stopped");
    } else if (args.outcome === "uncertain") await ctx.db.patch(job._id, { ...base, status: "uncertain", nextAt: now + backoff(job.attempts, args.retryAfterMs), lastError: args.error?.slice(0, 500) });
    else await ctx.db.patch(job._id, { ...base, status: "queued", nextAt: now + backoff(job.attempts, args.retryAfterMs), lastError: args.error?.slice(0, 500) });
    return null;
  },
});

/** Kinds that use Selestial's own credentials, not the company's grant. */
const PLATFORM_KINDS: Doc<"googleJobs">["kind"][] = ["route_proposal", "travel_refresh"];

export const run = internalAction({
  args: { jobId: v.id("googleJobs") },
  handler: async (ctx, args): Promise<null> => {
    const loaded = await ctx.runQuery(internal.googleWork.load, args);
    if (!loaded) return null;
    const { job } = loaded;
    if (!loaded.connected) {
      await ctx.runMutation(internal.googleWork.finish, { jobId: job._id, outcome: "cancelled", error: "Google is no longer connected." });
      return null;
    }
    let token: string | null = null;
    if (job.connectionId && !PLATFORM_KINDS.includes(job.kind)) {
      const access = await accessTokenFor(ctx, job.connectionId);
      if (!access.ok) {
        await ctx.runMutation(internal.googleWork.finish, { jobId: job._id, outcome: access.kind === "server" ? "retry" : "cancelled", error: access.why });
        return null;
      }
      token = access.token;
    }
    const executor = EXECUTORS[job.kind];
    try {
      const out = await executor(ctx, { job, token, payload: JSON.parse(job.payload) as Record<string, unknown>, reconcile: job.checkpoint === "reconcile" });
      await ctx.runMutation(internal.googleWork.finish, { jobId: job._id, outcome: out.outcome ?? "done", result: out.result ? JSON.stringify(out.result) : undefined, providerRef: out.providerRef, error: out.error });
    } catch (error) {
      if (error instanceof GoogleError) {
        // Refused before anything was sent: settled once as not run, never retried and never counted as a failure.
        const outcome = error.kind === "not_production" ? "cancelled" : error.kind === "uncertain" ? "uncertain" : error.retryable ? "retry" : "failed";
        await ctx.runMutation(internal.googleWork.finish, { jobId: job._id, outcome, error: error.message, retryAfterMs: error.retryAfterMs });
      } else {
        await ctx.runMutation(internal.googleWork.finish, { jobId: job._id, outcome: "retry", error: error instanceof Error ? error.message.slice(0, 300) : "Unexpected failure." });
      }
    }
    return null;
  },
});

// ── Checking a chosen resource, and listing what the Owner can choose ───────────────────────────

/** Choosing a resource is not proof of access: Selestial asks Google for it, as the company, and records what it found. */
export const verifyResource = internalAction({
  args: { resourceId: v.id("googleResources") },
  handler: async (ctx, args): Promise<null> => {
    const resource = await ctx.runQuery(internal.google.resourceFor, args);
    if (!resource) return null;
    const access = await accessTokenFor(ctx, resource.connectionId);
    if (!access.ok) {
      await ctx.runMutation(internal.google.setResourceAccess, { resourceId: args.resourceId, access: "lost", note: "Google access ended. Reconnect to continue." });
      return null;
    }
    try {
      if (resource.kind === "drive_source" || resource.kind === "drive_output") {
        const file = await getFile(access.token, resource.externalId);
        if (file.trashed) throw new GoogleError("not_found", "It’s in the trash.");
        if (resource.kind === "drive_output" && file.mimeType === FOLDER && file.capabilities?.canAddChildren === false) throw new GoogleError("forbidden", "Your Google account can’t add files to this folder.");
        if (file.mimeType === FOLDER) {
          const children = await listChildren(access.token, file.id);
          const note = resource.kind === "drive_source" ? (children.length ? `Ready. Selestial can read ${children.length} file${children.length === 1 ? "" : "s"} here.` : "Ready. To let Selestial read files already in this folder, pick them too.") : "Ready. Selestial can save files here.";
          await ctx.runMutation(internal.google.setResourceAccess, { resourceId: args.resourceId, access: "verified", note, detail: file.mimeType });
        } else await ctx.runMutation(internal.google.setResourceAccess, { resourceId: args.resourceId, access: "verified", note: file.capabilities?.canDownload === false ? "Its owner doesn’t allow downloads, so Selestial can’t read it." : "Ready.", detail: file.mimeType });
        // A knowledge source is read as soon as it is confirmed, not only when the Owner presses Refresh.
        if (resource.kind === "drive_source") await ctx.runMutation(internal.googleDrive.readAfterCheck, { resourceId: args.resourceId });
      } else if (resource.kind === "calendar_sync" || resource.kind === "calendar_busy" || resource.kind === "calendar_show") {
        const calendars = await listCalendars(access.token);
        const found = calendars.find((c) => c.id === resource.externalId);
        if (!found) throw new GoogleError("not_found", "This calendar isn’t in your Google account.");
        if (resource.kind === "calendar_sync" && !["owner", "writer"].includes(found.accessRole ?? "")) throw new GoogleError("forbidden", "Your Google account can’t add events to this calendar.");
        await ctx.runMutation(internal.google.setResourceAccess, { resourceId: args.resourceId, access: "verified", note: "Ready.", detail: found.timeZone });
        // Seen on Calendar as soon as it is confirmed, not at the next timed read.
        if (resource.kind === "calendar_show") await ctx.scheduler.runAfter(0, internal.googleCalendar.refreshEvents, { companyId: resource.companyId });
        if (resource.kind === "calendar_busy") await ctx.scheduler.runAfter(0, internal.googleCalendar.refreshBusy, { companyId: resource.companyId });
      } else if (resource.kind === "business_location") {
        const account = resource.detail ?? "";
        const locations = await businessLocations(access.token, account);
        const found = locations.find((l) => l.name === resource.externalId);
        if (!found) throw new GoogleError("not_found", "This location isn’t in your Google account.");
        // Its review page is kept, so Retention's review invitation can point customers to it.
        await ctx.runMutation(internal.google.setResourceAccess, { resourceId: args.resourceId, access: "verified", note: "Ready.", reviewUri: found.metadata?.newReviewUri });
      } else if (resource.kind === "ads_account") {
        const developer = adsDeveloperToken(resource.companyId);
        if (developer === null) throw new GoogleError("not_configured", "Google Ads isn’t available yet.");
        const account = adsCustomerId(resource.externalId);
        const manager = resource.detail && /^\d{10}$/.test(resource.detail.replace(/-/g, "")) ? resource.detail.replace(/-/g, "") : null;
        const reachable = await accessibleCustomers(access.token, developer);
        // Reached directly, or through the manager account it was chosen under (login-customer-id).
        if (!reachable.includes(account)) {
          if (!manager || !reachable.includes(manager)) throw new GoogleError("not_found", "Your Google account can’t reach this ad account.");
          await customerInfo(access.token, developer, account, manager);
        }
        await ctx.runMutation(internal.google.setResourceAccess, { resourceId: args.resourceId, access: "verified", note: manager ? `Ready, through manager account ${formatCustomerId(manager)}.` : "Ready." });
        await ctx.runMutation(internal.googleAds.queueSnapshot, { resourceId: args.resourceId });
      } else if (resource.kind === "conversion_destination") {
        // The booked-job reporting token only carries the Data Manager scope, which cannot query Google Ads. The
        // conversion action is looked up with the Google Ads connection when there is one; otherwise Google's
        // answer to the first report decides (googleExecutors.ts, conversion).
        const [account, login] = (resource.detail ?? "").split(":");
        const developer = adsDeveloperToken(resource.companyId);
        const adsConnection = await ctx.runQuery(internal.googleAds.adsConnectionFor, { companyId: resource.companyId });
        const ads = adsConnection && developer !== null ? await accessTokenFor(ctx, adsConnection) : null;
        if (developer === null || !ads?.ok || !/^\d{10}$/.test((account ?? "").replace(/-/g, ""))) {
          await ctx.runMutation(internal.googleAds.destinationNote, { resourceId: args.resourceId, note: "Selestial can’t look this conversion up without Google Ads connected. It’s confirmed when Google accepts the first booked-visit report." });
          return null;
        }
        const action = await conversionAction(ads.token, developer, account, resource.externalId, login || null);
        if (!action) throw new GoogleError("not_found", "This conversion isn’t in that Google Ads account any more.");
        if (action.type !== "UPLOAD_CLICKS") {
          await ctx.runMutation(internal.google.setResourceAccess, { resourceId: args.resourceId, access: "lost", note: "This conversion doesn’t accept imported clicks. In Google Ads, choose or create one whose source is “Website (Import from clicks)”." });
          return null;
        }
        await ctx.runMutation(internal.google.setResourceAccess, { resourceId: args.resourceId, access: "verified", note: "Ready." });
      }
    } catch (error) {
      await ctx.runMutation(internal.google.setResourceAccess, { resourceId: args.resourceId, access: "lost", note: plainProblem(error) });
    }
    return null;
  },
});

/** A Business Profile location as the Owner knows it: its name, and its town when several share a name. */
function businessLabel(location: { name: string; title?: string; storefrontAddress?: { locality?: string; administrativeArea?: string } }): string {
  const where = [location.storefrontAddress?.locality, location.storefrontAddress?.administrativeArea].filter(Boolean).join(", ");
  const title = location.title?.trim() || location.name;
  return where ? `${title} · ${where}` : title;
}

/** Whose connection this is, whatever its state: for saying on the page why nothing could be listed. */
export const connectionCompany = internalQuery({
  args: { connectionId: v.id("googleConnections") },
  handler: async (ctx, args) => {
    const connection = await ctx.db.get(args.connectionId);
    return connection ? { companyId: connection.companyId } : null;
  },
});

export const storeChoices = internalMutation({
  args: { companyId: v.id("companies"), kind: v.union(v.literal("calendars"), v.literal("locations"), v.literal("ads_accounts"), v.literal("folder_contents"), v.literal("conversion_actions")), scope: v.optional(v.string()), items: v.array(v.object({ id: v.string(), label: v.string(), detail: v.optional(v.string()) })), problem: v.optional(v.string()) },
  handler: async (ctx, args) => {
    for (const old of await ctx.db.query("googleChoices").withIndex("by_company_kind", (q) => q.eq("companyId", args.companyId).eq("kind", args.kind)).take(20)) await ctx.db.delete(old._id);
    await ctx.db.insert("googleChoices", { ...args, items: args.items.slice(0, 300), fetchedAt: Date.now() });
    return null;
  },
});

/** Lists what the Owner can choose from, as Google sees it now, into googleChoices for the page to show. */
export const listChoices = internalAction({
  args: { connectionId: v.id("googleConnections"), kind: v.union(v.literal("calendars"), v.literal("locations"), v.literal("ads_accounts"), v.literal("folder_contents"), v.literal("conversion_actions")), scope: v.optional(v.string()) },
  handler: async (ctx, args): Promise<null> => {
    const access = await accessTokenFor(ctx, args.connectionId);
    if (!access.ok) {
      // Said on the page, instead of leaving it on "Looking in your Google account…" for good.
      const owner = await ctx.runQuery(internal.googleWork.connectionCompany, { connectionId: args.connectionId });
      if (owner) await ctx.runMutation(internal.googleWork.storeChoices, { companyId: owner.companyId, kind: args.kind, scope: args.scope, items: [], problem: access.kind === "auth" ? "Google access ended. Reconnect to continue." : access.why });
      return null;
    }
    const companyId = access.companyId;
    const store = (items: { id: string; label: string; detail?: string }[], problem?: string) => ctx.runMutation(internal.googleWork.storeChoices, { companyId, kind: args.kind, scope: args.scope, items, problem });
    try {
      if (args.kind === "calendars") {
        const calendars = await listCalendars(access.token);
        await store(calendars.map((c) => ({ id: c.id, label: c.summary, detail: `${c.accessRole ?? ""}${c.timeZone ? ` · ${c.timeZone}` : ""}${c.primary ? " · primary" : ""}` })));
      } else if (args.kind === "locations") {
        const items: { id: string; label: string; detail?: string }[] = [];
        const seen = new Set<string>();
        // One account Google won't open (a location group the person was removed from) doesn't hide the others.
        let refused: unknown = null;
        for (const account of await businessAccounts(access.token)) {
          let found: Awaited<ReturnType<typeof businessLocations>>;
          try {
            found = await businessLocations(access.token, account.name);
          } catch (error) {
            if (platformRefusal(error)) throw error;
            refused ??= error;
            continue;
          }
          for (const location of found) {
            if (seen.has(location.name)) continue;
            seen.add(location.name);
            items.push({ id: location.name, label: businessLabel(location), detail: account.name });
          }
        }
        if (items.length === 0 && refused) throw refused;
        await store(items, items.length ? undefined : "This Google account doesn’t manage any Business Profile locations. Sign in with the Google account that owns or manages your Business Profile.");
      } else if (args.kind === "ads_accounts") {
        const developer = adsDeveloperToken(companyId);
        if (developer === null) return await store([], "Google Ads isn’t available yet."), null;
        // Accounts reached directly, and the advertiser accounts under each manager account. One reached through a
        // manager carries the manager's id as its detail: every later call goes through it (login-customer-id).
        const ids = await accessibleCustomers(access.token, developer);
        const direct = new Map<string, { id: string; label: string; detail?: string }>();
        const managed = new Map<string, { id: string; label: string; detail?: string }>();
        const label = (id: string, name: string) => (name ? `${name} (${formatCustomerId(id)})` : formatCustomerId(id));
        for (const id of ids.slice(0, 50)) {
          const info = await customerInfo(access.token, developer, id, id).catch(() => null);
          if (!info) {
            direct.set(id, { id, label: formatCustomerId(id) });
            continue;
          }
          if (!info.manager) {
            direct.set(id, { id, label: label(id, info.name) });
            continue;
          }
          for (const client of await managedClients(access.token, developer, id).catch(() => [])) if (!managed.has(client.id)) managed.set(client.id, { id: client.id, label: `${label(client.id, client.name)} · through ${label(id, info.name)}`, detail: id });
        }
        const items = [...direct.values(), ...[...managed.values()].filter((item) => !direct.has(item.id))];
        await store(items, items.length ? undefined : "This Google account doesn’t have any Google Ads accounts.");
      } else if (args.kind === "conversion_actions") {
        const developer = adsDeveloperToken(companyId);
        if (developer === null) return await store([], "Google Ads isn’t available yet."), null;
        const items: { id: string; label: string; detail?: string }[] = [];
        for (const account of await ctx.runQuery(internal.googleAds.adsAccountsFor, { companyId })) {
          // Only "Import from clicks" conversions accept booked-visit reports. The detail is "account:manager", as the report needs it.
          const rows = await adsSearch<{ conversionAction?: { id?: string; name?: string } }>(access.token, developer, account.id, "SELECT conversion_action.id, conversion_action.name FROM conversion_action WHERE conversion_action.status = 'ENABLED' AND conversion_action.type = 'UPLOAD_CLICKS'", account.login ?? undefined);
          for (const row of rows) if (row.conversionAction?.id) items.push({ id: String(row.conversionAction.id), label: row.conversionAction.name ?? "Conversion", detail: account.login ? `${account.id}:${account.login.replace(/-/g, "")}` : account.id });
        }
        await store(items, items.length ? undefined : "Choose a Google Ads account first, or in Google Ads add a conversion whose source is “Website (Import from clicks)”.");
      } else if (args.kind === "folder_contents" && args.scope) {
        const children = await listChildren(access.token, args.scope);
        await store(children.map((f) => ({ id: f.id, label: f.name, detail: f.mimeType })), children.length ? undefined : "No files here yet.");
      }
    } catch (error) {
      // Selestial's own project refused (an API off, Business Profile access not yet granted): a staff matter, kept in the logs.
      const platform = platformRefusal(error);
      if (platform) console.error(`Google refused Selestial's project while listing ${args.kind}: ${error instanceof Error ? error.message : String(error)}`);
      await store([], plainProblem(error));
    }
    return null;
  },
});

export type ExecutorInput = { job: Doc<"googleJobs">; token: string | null; payload: Record<string, unknown>; reconcile: boolean };
export type ExecutorOutput = { outcome?: "done" | "retry" | "uncertain" | "failed" | "cancelled"; result?: unknown; providerRef?: string; error?: string };
export type Executor = (ctx: ActionCtx, input: ExecutorInput) => Promise<ExecutorOutput>;
export type JobId = Id<"googleJobs">;
