/**
 * Chat's tools for Google. Each is thin: it calls the same functions Settings › Connected apps (each Google card) uses, as the
 * member chatting, with their role and the agent's permission as they are right now. Reads return the
 * records Selestial holds (as last read from Google, with when). Writes return the job that will carry
 * them out: a queued export, draft or reply is reported as queued or drafted, never as done.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import { approveAndQueue } from "../../googleBusiness";
import { setPurposesAs } from "../../inboxes";
import { queueAgreementExport } from "../../googleDrive";
import { authorityFor } from "../authority";
import { activeConnections, requireFeature } from "../google/connection";
import { enabledFeatures, FEATURE_INFO, FEATURES } from "../google/features";
import { enqueue } from "../google/jobs";
import { inboxesOf, inboxWords, PURPOSE_INFO, purposesOf } from "../inbox/mailboxes";
import { INBOX_PURPOSES, type InboxPurpose } from "../recruiter/schema";
import { reviewLinkFor } from "../google/reviewLink";
import { allow } from "../rateLimit";
import { localParts } from "../availability";
import { type Field, stableHash } from "./fields";
import type { ChatTool, Outcome, ToolCtx } from "./tools";

const ID = (description: string): Field => ({ type: "string", description, max: 64 });
const refused = (why: string, data?: Record<string, unknown>): Outcome => ({ status: "refused", why, data });
const say = (error: unknown, fallback: string) => (error as { data?: { message?: string } }).data?.message ?? fallback;
const SETTINGS = { href: "/app/settings/connected-apps", label: "Open Settings › Connected apps" };
const when = (at: number, tz: string) => new Intl.DateTimeFormat("en-US", { timeZone: tz, dateStyle: "medium", timeStyle: "short" }).format(new Date(at));

async function paced(ctx: ToolCtx, what: string): Promise<boolean> {
  return allow(ctx, `chat.google:${ctx.company._id}:${what}`, 20, 60 * 60 * 1000);
}

async function agentMay(ctx: ToolCtx, action: string, agentName: string): Promise<Outcome | null> {
  const authority = await authorityFor(ctx, ctx.company._id, action);
  if (authority.kind === "paused") return refused(`${agentName} is paused, so it cannot do this now. The Owner can turn it back on with resume_agent.`);
  if (authority.kind !== "level" || authority.level === "off") return refused(`${agentName} is not allowed to do this: the permission is off (${action}). The Owner can change it with set_agent_permission.`);
  return null;
}

/** Which connected Gmail, and what it would be used for that it isn't already. */
async function sharePlan(ctx: ToolCtx, args: Record<string, unknown>): Promise<{ row: Doc<"mailboxConnections">; added: InboxPurpose[] } | { why: string }> {
  const rows = (await inboxesOf(ctx, ctx.company._id)).filter((row) => row.provider === "gmail");
  const wanted = typeof args.address === "string" ? args.address.trim().toLowerCase() : "";
  const matches = wanted ? rows.filter((row) => row.address.toLowerCase() === wanted) : rows;
  if (!rows.length) return { why: "No Gmail is connected. The Owner connects it under Settings › Connected apps › Gmail; Google asks them to sign in, so it can't be done from chat." };
  if (!matches.length) return { why: `That address isn't connected. Connected: ${rows.map((row) => row.address).join(", ")}.` };
  if (matches.length > 1) return { why: `More than one Gmail is connected (${matches.map((row) => row.address).join(", ")}). Ask which one.` };
  const row = matches[0]!;
  if (row.status !== "connected") return { why: `${row.address} needs reconnecting first, under Settings › Connected apps › Gmail.` };
  const asked = Array.isArray(args.purposes) && args.purposes.length ? INBOX_PURPOSES.filter((p) => (args.purposes as unknown[]).includes(p)) : INBOX_PURPOSES;
  const added = asked.filter((p) => !purposesOf(row).includes(p));
  return added.length ? { row, added } : { why: `${row.address} is already used for ${asked.map((p) => PURPOSE_INFO[p].label).join(", ")}.` };
}

export const GOOGLE_TOOLS: ChatTool[] = [
  {
    name: "google_status",
    label: "Checking the Google connection",
    description: "Whether Gmail is connected, which agents may use it and whether they may send from it; which other Google features the company granted, which files, calendars, locations and ad accounts the Owner authorized (and whether Selestial confirmed access), and Google work that failed or is uncertain.",
    kind: "read",
    minimumRole: "office",
    input: { type: "object", properties: {} },
    run: async (ctx) => {
      const connections = await activeConnections(ctx, ctx.company._id);
      const problems = [...(await ctx.db.query("googleJobs").withIndex("by_company_status", (q) => q.eq("companyId", ctx.company._id).eq("status", "failed")).order("desc").take(5)), ...(await ctx.db.query("googleJobs").withIndex("by_company_status", (q) => q.eq("companyId", ctx.company._id).eq("status", "uncertain")).order("desc").take(5))];
      const tools = [];
      for (const feature of FEATURES) {
        const connection = connections.find((c) => c.feature === feature);
        const resources = connection ? await ctx.db.query("googleResources").withIndex("by_connection", (q) => q.eq("connectionId", connection._id)).take(100) : [];
        tools.push({ tool: FEATURE_INFO[feature].label, status: connection ? connection.status : "not connected", account: connection?.email ?? null, granted: Boolean(connection && enabledFeatures(connection.grantedScopes).includes(feature)), authorized: resources.map((r) => ({ kind: r.kind, label: r.label, purpose: r.purpose ?? null, access: r.access, note: r.accessNote ?? null })) });
      }
      const on = tools.filter((t) => t.status === "connected");
      // Gmail is connected as an inbox, not as a Google tool (convex/inboxes.ts), and is as much a part of the answer.
      const inboxes = (await inboxesOf(ctx, ctx.company._id)).filter((row) => row.provider !== "microsoft");
      const names = [...inboxes.filter((row) => row.status === "connected").map((row) => `Gmail (${row.address})`), ...on.map((t) => t.tool)];
      return {
        status: "done",
        summary: names.length ? `Google tools connected: ${names.join(", ")}` : "No Google tool is connected",
        data: {
          connected: names.length > 0,
          gmail: inboxes.map((row) => ({ inboxId: row._id, address: row.address, status: row.status, maySend: row.canSend === true, usedFor: purposesOf(row).map((p) => PURPOSE_INFO[p].label), notUsedFor: INBOX_PURPOSES.filter((p) => !purposesOf(row).includes(p)).map((p) => PURPOSE_INFO[p].label), words: inboxWords(row) })),
          tools,
          note: "Gmail and each Google tool are connected on their own by the Owner under Settings › Connected apps. A connected Gmail can be opened to more agents here with share_gmail_with_agents.", problems: problems.map((j) => ({ kind: j.kind, status: j.status, error: j.lastError ?? null, at: when(j.updatedAt, ctx.company.timezone) })),
        },
        link: SETTINGS,
      };
    },
  },
  {
    name: "share_gmail_with_agents",
    label: "Letting agents use Gmail",
    description: "Let more agents use a Gmail the company already connected: all of them, or the ones named. The Owner approves what each will do with it. Nothing is reconnected, and each agent still acts only as its own permissions allow.",
    kind: "write",
    minimumRole: "owner",
    confirm: true,
    input: {
      type: "object",
      properties: {
        address: { type: "string", max: 200, optional: true, description: "Which Gmail, when more than one is connected." },
        purposes: { type: "array", items: { type: "string", enum: [...INBOX_PURPOSES] }, maxItems: INBOX_PURPOSES.length, optional: true, description: "What to add. Leave out for every agent." },
      },
    },
    preview: async (ctx, args) => {
      const plan = await sharePlan(ctx, args);
      if ("why" in plan) return refused(plan.why);
      return {
        status: "needs_approval",
        preview: {
          summary: `Let ${plan.added.map((p) => PURPOSE_INFO[p].agentName).join(", ")} use ${plan.row.address}`,
          lines: [
            ...plan.added.map((p) => `${PURPOSE_INFO[p].label}: ${PURPOSE_INFO[p].does}`),
            ...(plan.row.canSend ? [] : ["This Gmail is connected for reading only, so nothing is sent from it until it is reconnected with sending allowed."]),
            "Each agent still acts only as its own permissions allow. You can take any of these back in Settings › Connected apps › Gmail.",
          ],
          bindsTo: stableHash({ inbox: plan.row._id, before: purposesOf(plan.row), added: plan.added, canSend: plan.row.canSend === true }),
        },
      };
    },
    run: async (ctx, args) => {
      const plan = await sharePlan(ctx, args);
      if ("why" in plan) return refused(plan.why);
      const purposes = await setPurposesAs(Object.assign(ctx, { companyId: ctx.company._id }), plan.row, [...purposesOf(plan.row), ...plan.added], "chat");
      return { status: "done", summary: `${plan.row.address} is now used for ${purposes.map((p) => PURPOSE_INFO[p].label).join(", ")}`, data: { address: plan.row.address, usedFor: purposes }, link: { href: "/app/settings/connected-apps?tool=gmail", label: "Open Gmail" } };
    },
  },
  {
    name: "export_agreement_to_google_doc",
    label: "Exporting an agreement to Google Docs",
    description: "Queue a Google Doc copy of an agreement version in the agreements folder the Owner chose. It is a copy for reading: it never sends, approves or signs, and the agreement's status does not change. Returns the queued job; the link appears once Google confirms.",
    kind: "write",
    minimumRole: "office",
    input: { type: "object", properties: { agreementId: ID("The agreement."), version: { type: "number", optional: true, description: "A version number; the signed or current version when left out." } } },
    run: async (ctx, args) => {
      if (!(await paced(ctx, "export"))) return refused("Too many Google exports from Chat in the last hour. Try again later.");
      try {
        const queued = await queueAgreementExport(ctx, String(args.agreementId), typeof args.version === "number" ? args.version : undefined);
        return { status: "done", summary: queued.repeated ? `That version's Google Doc export already exists or is queued (${queued.status})` : `Queued a Google Doc copy of version ${queued.version}. It is not created until Google confirms; the agreement's status is unchanged (${queued.workflow}).`, data: { jobId: queued.jobId, jobStatus: queued.status, version: queued.version, agreementStatusUnchanged: queued.workflow }, link: { href: `/app/agreements/${queued.agreementId}`, label: "Open in Agreements" } };
      } catch (error) {
        return refused(say(error, "The export could not be queued."));
      }
    },
  },
  {
    name: "export_schedule_to_google_sheet",
    label: "Exporting the schedule to Google Sheets",
    description: "Queue a Google Sheet of the next two weeks of visits in the reports folder. Owners and Managers. Returns the queued job.",
    kind: "write",
    minimumRole: "manager",
    input: { type: "object", properties: {} },
    run: async (ctx) => {
      if (!(await paced(ctx, "export"))) return refused("Too many Google exports from Chat in the last hour. Try again later.");
      try {
        const connection = await requireFeature(ctx, ctx.company._id, "drive");
        const folder = (await ctx.db.query("googleResources").withIndex("by_company_kind", (q) => q.eq("companyId", ctx.company._id).eq("kind", "drive_output")).take(50)).find((r) => r.purpose === "reports" && r.access !== "lost");
        if (!folder) return refused("No Drive folder is chosen for reports. The Owner chooses one under Settings › Connected apps (each Google card).");
        const now = Date.now();
        const jobs = await ctx.db.query("jobs").withIndex("by_company_start", (q) => q.eq("companyId", ctx.company._id).gte("startsAt", now).lt("startsAt", now + 14 * 86_400_000)).take(500);
        const tz = ctx.company.timezone;
        const fmt = (at: number) => new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit" }).format(new Date(at));
        const rows: (string | number)[][] = [["Date", "Start", "End", "Service", "Status", "Customer"]];
        for (const job of jobs) rows.push([localParts(job.startsAt, tz).day, fmt(job.startsAt), fmt(job.endsAt), job.serviceType, job.status, (await ctx.db.get(job.customerId))?.name ?? ""]);
        const day = localParts(now, tz).day;
        const queued = await enqueue(ctx, { companyId: ctx.company._id, connectionId: connection._id, kind: "sheet_export", key: `sheet_export:schedule:${day}:${stableHash(rows).slice(0, 16)}`, payload: { resourceId: folder._id, title: `Schedule from ${day}`, rows }, requestedBy: ctx.member._id });
        return { status: "done", summary: queued.repeated ? `This schedule export is already ${queued.status}` : `Queued a Google Sheet with ${jobs.length} visits; it appears in the reports folder once Google confirms`, data: { jobId: queued.jobId, jobStatus: queued.status, visits: jobs.length } };
      } catch (error) {
        return refused(say(error, "The export could not be queued."));
      }
    },
  },
  {
    name: "list_google_reviews",
    label: "Reading Google reviews",
    description: "Recent Google Business Profile reviews for the authorized locations, with any reply on Google, any draft, and its state.",
    kind: "read",
    minimumRole: "office",
    specialist: "retention",
    input: { type: "object", properties: { unanswered: { type: "boolean", optional: true } } },
    run: async (ctx, args) => {
      const rows = (await ctx.db.query("googleReviews").withIndex("by_company_created", (q) => q.eq("companyId", ctx.company._id)).order("desc").take(60)).filter((r) => !args.unanswered || !r.existingReply);
      return { status: "done", summary: `${rows.length} review${rows.length === 1 ? "" : "s"}`, data: { reviews: rows.slice(0, 25).map((r) => ({ reviewId: r._id, stars: r.stars, reviewer: r.reviewer, comment: r.comment ?? null, at: when(r.createdAt, ctx.company.timezone), replyOnGoogle: r.existingReply ?? null, draft: r.draft ?? null, state: r.state })) } };
    },
  },
  {
    name: "draft_google_review_reply",
    label: "Drafting a review reply",
    description: "Save a draft reply to a Google review. A draft is only words in Selestial: nothing is posted until an Owner or Manager approves the exact text. Uses Retention's permission to draft review replies.",
    kind: "draft",
    minimumRole: "office",
    specialist: "retention",
    input: { type: "object", properties: { reviewId: ID("The review."), text: { type: "string", max: 4000, description: "The reply." } } },
    run: async (ctx, args) => {
      const blocked = await agentMay(ctx, "retention.draft_review_reply", "Retention");
      if (blocked) return blocked;
      const review = await ctx.db.get(String(args.reviewId) as Id<"googleReviews">).catch(() => null);
      if (!review || review.companyId !== ctx.company._id) return refused("That review was not found.");
      if (review.state === "publishing") return refused("A reply to this review is being published.");
      await ctx.db.patch(review._id, { draft: String(args.text).slice(0, 4000), draftBy: "assistant", state: "drafted" });
      return { status: "proposed", summary: "Draft saved in Selestial. It has not been posted; an Owner or Manager approves the exact text first.", data: { reviewId: review._id, state: "drafted", posted: false }, link: SETTINGS };
    },
  },
  {
    name: "publish_google_review_reply",
    label: "Publishing a review reply",
    description: "Publish a reply on Google, publicly, after the person approves the exact text shown. Owners and Managers. Returns the queued publish; the reply is live only when Google confirms.",
    kind: "write",
    minimumRole: "manager",
    confirm: true,
    specialist: "retention",
    input: { type: "object", properties: { reviewId: ID("The review."), text: { type: "string", max: 4000, description: "The exact reply to post." } } },
    preview: async (ctx, args) => {
      const review = await ctx.db.get(String(args.reviewId) as Id<"googleReviews">).catch(() => null);
      if (!review || review.companyId !== ctx.company._id) return refused("That review was not found.");
      return { status: "needs_approval", preview: { summary: `Post this reply publicly on Google to ${review.reviewer}'s ${review.stars}-star review`, lines: [String(args.text)], bindsTo: stableHash({ review: review._id, text: String(args.text), state: review.state }) } };
    },
    run: async (ctx, args) => {
      try {
        const queued = await approveAndQueue(ctx, ctx.company._id, ctx.member._id, String(args.reviewId) as Id<"googleReviews">, String(args.text));
        return { status: "done", summary: queued.repeated ? `This exact reply is already ${queued.status}` : "Approved and queued for Google. It is public once Google confirms; check the review's state.", data: { jobId: queued.jobId, jobStatus: queued.status, reviewState: "publishing" }, link: SETTINGS };
      } catch (error) {
        return refused(say(error, "The reply could not be queued."));
      }
    },
  },
  {
    name: "review_request_eligibility",
    label: "Checking whether to ask for a review",
    description: "Whether a customer may be asked for a Google review now. The rule is neutral: a finished visit in the last 14 days, a way to reach them, and not asked in 120 days. It never depends on how happy they seem.",
    kind: "read",
    minimumRole: "office",
    specialist: "retention",
    input: { type: "object", properties: { customerId: ID("The customer.") } },
    run: async (ctx, args) => {
      const customer = await ctx.db.get(String(args.customerId) as Id<"customers">).catch(() => null);
      if (!customer || customer.companyId !== ctx.company._id) return refused("That customer was not found.");
      const reasons: string[] = [];
      if (!(await reviewLinkFor(ctx, ctx.company))) reasons.push("There is no review link yet: connect and verify a Business Profile location, or add a review link in the Retention Playbook.");
      const jobs = await ctx.db.query("jobs").withIndex("by_company_customer", (q) => q.eq("companyId", ctx.company._id).eq("customerId", customer._id)).order("desc").take(50);
      if (!jobs.some((j) => j.status === "completed" && j.endsAt > Date.now() - 14 * 86_400_000)) reasons.push("No visit finished in the last 14 days.");
      if (!customer.email && !customer.phone) reasons.push("There is no email or phone number.");
      const asked = await ctx.db.query("events").withIndex("by_company_subject_at", (q) => q.eq("companyId", ctx.company._id).eq("subjectId", customer._id).gt("at", Date.now() - 120 * 86_400_000)).take(200);
      if (asked.some((e) => e.type === "google.review_requested")) reasons.push("Asked within the last 120 days.");
      return { status: "done", summary: reasons.length ? `Not now: ${reasons.join(" ")}` : `${customer.name} may be asked for a review`, data: { eligible: reasons.length === 0, reasons, rule: "Same rule for every customer; satisfaction is never considered." } };
    },
  },
  {
    name: "list_google_leads",
    label: "Reading Google leads",
    description: "Recent leads from Google Ads lead forms and Local Services Ads, each with the customer and Sales task it became.",
    kind: "read",
    minimumRole: "office",
    specialist: "sales",
    input: { type: "object", properties: {} },
    run: async (ctx) => {
      const rows = await ctx.db.query("googleLeads").withIndex("by_company_received", (q) => q.eq("companyId", ctx.company._id)).order("desc").take(30);
      return { status: "done", summary: `${rows.length} lead${rows.length === 1 ? "" : "s"}`, data: { leads: rows.map((l) => ({ source: l.source, name: l.name ?? null, email: l.email ?? null, phone: l.phone ?? null, postalCode: l.postalCode ?? null, customerId: l.customerId ?? null, taskId: l.taskId ?? null, test: l.test ?? false, at: when(l.receivedAt, ctx.company.timezone) })) } };
    },
  },
  {
    name: "google_ads_results",
    label: "Reading Google Ads results",
    description: "Results by campaign for the authorized ad accounts over the last 30 days, as last read, with when.",
    kind: "read",
    minimumRole: "manager",
    specialist: "marketing",
    input: { type: "object", properties: {} },
    run: async (ctx) => {
      const rows = await ctx.db.query("googleAdsSnapshots").withIndex("by_company_account", (q) => q.eq("companyId", ctx.company._id)).take(10);
      if (rows.length === 0) return { status: "done", summary: "No Google Ads results have been read yet", data: { accounts: [] }, link: SETTINGS };
      return { status: "done", summary: `Results for ${rows.length} ad account${rows.length === 1 ? "" : "s"}`, data: { accounts: rows.map((r) => ({ accountId: r.accountId, readAt: when(r.fetchedAt, ctx.company.timezone), campaigns: r.rows.map((c) => ({ ...c, cost: (c.costMicros / 1e6).toFixed(2) })) })) } };
    },
  },
  {
    name: "draft_google_ads_campaign",
    label: "Drafting a Google Ads campaign",
    description: "Create a campaign in Google Ads. NOT AVAILABLE: call it only to learn where Google Search campaigns are prepared now.",
    kind: "unavailable",
    minimumRole: "manager",
    specialist: "marketing",
    input: { type: "object", properties: { name: { type: "string", max: 80, optional: true } } },
    // The older draft-and-create path stays in convex/googleAds.ts for drafts made before. Chat plans ads through
    // Marketing (lib/chat/marketingTools.ts), which has one approval and one spending rule for every channel.
    run: async () => ({ status: "unavailable", why: "Google Search campaigns are prepared in Marketing › Campaigns now: start one with start_marketing_campaign, and once it is approved the Owner has it made paused and turned on from its own page. To launch ads from a sentence, use prepare_ad_launch. Nothing was created or spent." }),
  },
  {
    name: "calendar_busy_times",
    label: "Checking Google Calendar busy times",
    description: "Busy times from the Google calendars the Owner chose for availability, between two dates, as last read (refreshed every few minutes).",
    kind: "read",
    minimumRole: "office",
    specialist: "dispatch",
    input: { type: "object", properties: { days: { type: "number", optional: true, description: "How many days ahead, up to 14." } } },
    run: async (ctx, args) => {
      const from = Date.now();
      const to = from + Math.min(14, Math.max(1, Number(args.days ?? 7))) * 86_400_000;
      const rows = await ctx.db.query("googleBusy").withIndex("by_company_calendar", (q) => q.eq("companyId", ctx.company._id)).take(20);
      return { status: "done", summary: rows.length ? `Busy times from ${rows.length} calendar${rows.length === 1 ? "" : "s"}` : "No calendar is chosen for busy times", data: { calendars: rows.map((r) => ({ calendar: r.calendarId, readAt: when(r.fetchedAt, ctx.company.timezone), problem: r.problem ?? null, busy: r.busy.filter((b) => b.end > from && b.start < to).slice(0, 50).map((b) => ({ from: when(b.start, ctx.company.timezone), to: when(b.end, ctx.company.timezone) })) })) } };
    },
  },
];
