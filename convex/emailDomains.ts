/**
 * A company's own sending domain (docs/email/06-managed-email.md §6): "Your business domain".
 *
 *  1. The Owner asks for it: the domain, the address on it, which team sends from it, and that they control its DNS.
 *  2. Selestial staff approve or decline it (the email service's plan has a fixed number of domains).
 *  3. Approved, it is created with the email service, for sending only. The Owner adds exactly the DNS records the
 *     service gave; Selestial never makes records up.
 *  4. Checked (by the Owner, and hourly by itself) until the service says it is verified. Only then can it be chosen.
 *
 * A domain that stops verifying never sends: email meant to go from it waits, unless the Owner allowed new
 * conversations to start from their Selestial address instead. A conversation never switches address mid-way.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx } from "./_generated/server";
import { ownerMutation, staffMutation, staffQuery } from "./lib/builders";
import { settingsOf } from "./lib/email/managed";
import { EMAIL_TEAMS, type EmailTeam } from "./lib/email/managedSchema";
import { resumeManagedWaiting } from "./lib/email/managedSend";
import { mockSending, verifiedDomains } from "./lib/email/senders";
import { userError } from "./lib/errors";
import { byMember, recordEvent } from "./lib/events";
import { notifyMembers } from "./lib/notify/route";
import { WEBMAIL } from "./lib/prospector/fit";
import { allow } from "./lib/rateLimit";
import { replyDomain } from "./lib/sales/replyAddress";

const HOUR = 60 * 60 * 1000;
const MAX_OPEN_PER_COMPANY = 2;
const DOMAIN = /^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const LOCAL = /^[a-z0-9](?:[a-z0-9._-]{0,38}[a-z0-9])?$/;
/** Addresses that would mislead or collect someone else's mail. */
const RESERVED_LOCAL = new Set(["postmaster", "abuse", "hostmaster", "webmaster", "admin", "administrator", "root", "mailer-daemon", "security", "noreply", "no-reply"]);
const OPEN: readonly Doc<"emailDomains">["status"][] = ["requested", "creating", "pending", "verified", "needs_attention"];

/** Whether the domain is one nobody may bring: Selestial's own, a webmail service, or one already taken. */
async function domainProblem(ctx: MutationCtx, domain: string, companyId: Id<"companies">): Promise<string | null> {
  if (!DOMAIN.test(domain)) return "Enter a domain like yourcompany.com or mail.yourcompany.com.";
  const own = [...verifiedDomains(), replyDomain() ?? "", "selestial.io", "selestial.com", "selestial.test"].filter(Boolean);
  if (own.some((ours) => domain === ours || domain.endsWith(`.${ours}`))) return "That's a Selestial domain. Use your own business's domain.";
  const root = domain.split(".").slice(-2).join(".");
  if (WEBMAIL.has(domain) || WEBMAIL.has(root)) return "That's a personal email service. To send from Gmail, connect Gmail instead.";
  const taken = await ctx.db
    .query("emailDomains")
    .withIndex("by_domain", (q) => q.eq("domain", domain))
    .take(10);
  if (taken.some((row) => OPEN.includes(row.status) && row.companyId !== companyId)) return "That domain is already in use on Selestial. If it's yours, contact Selestial support.";
  if (taken.some((row) => OPEN.includes(row.status) && row.companyId === companyId)) return "You've already asked for this domain.";
  return null;
}

/** The Owner asks to send from their own domain. Nothing is created with the email service until Selestial approves. */
export const request = ownerMutation({
  args: { domain: v.string(), localPart: v.string(), team: v.union(...EMAIL_TEAMS.map((team) => v.literal(team))), authorityConfirmed: v.boolean() },
  handler: async (ctx, args) => {
    if (!(await settingsOf(ctx, ctx.companyId))) throw userError("Turn on Selestial business email first.");
    if (!args.authorityConfirmed) throw userError("Confirm that you control this domain's DNS, or have permission to change it.");
    const domain = args.domain.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/\.$/, "");
    const localPart = args.localPart.trim().toLowerCase();
    if (!LOCAL.test(localPart) || RESERVED_LOCAL.has(localPart)) throw userError("Choose the part before @, like hiring or hello.");
    const problem = await domainProblem(ctx, domain, ctx.companyId);
    if (problem) throw userError(problem);
    const open = (
      await ctx.db
        .query("emailDomains")
        .withIndex("by_company", (q) => q.eq("companyId", ctx.companyId))
        .take(50)
    ).filter((row) => OPEN.includes(row.status));
    if (open.length >= MAX_OPEN_PER_COMPANY) throw userError(`A business can have ${MAX_OPEN_PER_COMPANY} domains. Remove one first.`);
    const now = Date.now();
    const id = await ctx.db.insert("emailDomains", { companyId: ctx.companyId, domain, localPart, team: args.team, status: "requested", authorityConfirmedAt: now, requestedBy: ctx.member._id, requestedAt: now, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "email.domain_requested", actor: byMember(ctx), subject: { table: "emailDomains", id }, data: { domain } });
    return { domainId: id };
  },
});

/** The Owner checks verification now (it is also checked hourly). */
export const check = ownerMutation({
  args: { domainId: v.id("emailDomains") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.domainId);
    if (!row || row.companyId !== ctx.companyId) throw userError("That domain isn't on file.");
    if (row.status !== "pending" && row.status !== "needs_attention" && row.status !== "verified") throw userError(row.status === "requested" ? "Selestial hasn't approved this domain yet." : "This domain can't be checked now.");
    if (!(await allow(ctx, `email-domain-check:${row._id}`, 10, HOUR))) throw userError("That domain was checked several times in the last hour. The email service keeps checking by itself; try again later.");
    await ctx.scheduler.runAfter(0, internal.emailDomains.verify, { domainId: row._id, ask: true });
    return { scheduled: true };
  },
});

/**
 * The Owner removes a domain. Its address is retired (never given to anyone else). Conversations that went from it
 * wait rather than switch address, unless the Owner allowed the Selestial address for new conversations.
 */
export const remove = ownerMutation({
  args: { domainId: v.id("emailDomains") },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.domainId);
    if (!row || row.companyId !== ctx.companyId) throw userError("That domain isn't on file.");
    if (row.status === "removed" || row.status === "declined") return null;
    await ctx.db.patch(row._id, { status: "removed", updatedAt: Date.now() });
    const settings = await settingsOf(ctx, ctx.companyId);
    for (const sender of await ctx.db.query("emailSenders").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).take(50)) {
      if (sender.customDomainId !== row._id || sender.status !== "active") continue;
      await ctx.db.patch(sender._id, { status: "retired", retiredAt: Date.now() });
      if (settings) {
        const senders = { ...settings.senders };
        for (const team of EMAIL_TEAMS) if (senders[team].senderId === sender._id) senders[team] = { kind: "managed" };
        await ctx.db.patch(settings._id, { senders });
      }
    }
    if (row.providerDomainId) await ctx.scheduler.runAfter(0, internal.emailDomains.deleteAtProvider, { providerDomainId: row.providerDomainId });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "email.domain_removed", actor: byMember(ctx), subject: { table: "emailDomains", id: row._id }, data: { domain: row.domain } });
    return null;
  },
});

// ── Staff ───────────────────────────────────────────────────────────────────────────────────────

/** Domains waiting for a decision, and every domain that isn't working. No message content. */
export const forStaff = staffQuery({
  args: {},
  capability: "outbound.suspend",
  handler: async (ctx) => {
    const rows: Doc<"emailDomains">[] = [];
    for (const status of ["requested", "creating", "pending", "needs_attention", "failed", "verified"] as const) {
      rows.push(...(await ctx.db.query("emailDomains").withIndex("by_status", (q) => q.eq("status", status)).order("desc").take(100)));
    }
    const out = [];
    for (const row of rows) {
      const company = await ctx.db.get(row.companyId);
      out.push({ id: row._id, companyId: row.companyId, company: company?.name ?? "Deleted company", domain: row.domain, address: row.localPart ? `${row.localPart}@${row.domain}` : null, team: row.team ?? null, status: row.status, providerStatus: row.providerStatus ?? null, problem: row.problem ?? null, requestedAt: row.requestedAt, decidedBy: row.decidedBy ?? null, verifiedAt: row.verifiedAt ?? null });
    }
    return out;
  },
});

/** Staff approve (the domain is created with the email service) or decline with a reason the Owner reads. Audited. */
export const decide = staffMutation({
  args: { domainId: v.id("emailDomains"), approve: v.boolean(), reason: v.optional(v.string()) },
  capability: "outbound.suspend",
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.domainId);
    if (!row || row.status !== "requested") throw userError("This request was already decided or withdrawn.");
    const reason = args.reason?.trim().slice(0, 300) ?? "";
    if (!args.approve && reason.length < 10) throw userError("Say why, in words the Owner can act on.");
    const now = Date.now();
    await ctx.db.patch(row._id, { status: args.approve ? "creating" : "declined", decidedBy: ctx.staff.email, decidedAt: now, ...(args.approve ? {} : { declineReason: reason }), updatedAt: now });
    await recordEvent(ctx, { companyId: row.companyId, type: args.approve ? "email.domain_approved" : "email.domain_declined", actor: { kind: "system" }, subject: { table: "emailDomains", id: row._id }, data: { staffId: ctx.staff._id, domain: row.domain, ...(reason ? { reason } : {}) } });
    if (args.approve) await ctx.scheduler.runAfter(0, internal.emailDomains.createAtProvider, { domainId: row._id });
    else await notifyMembers(ctx, { companyId: row.companyId, event: "email_attention", ref: row._id, key: `domain:${row._id}:declined`, facts: { kind: "domain", status: "declined" } });
    return null;
  },
});

// ── The email service ───────────────────────────────────────────────────────────────────────────

type ProviderDomain = { id?: string; status?: string; records?: { record?: string; name?: string; type?: string; value?: string; priority?: number; status?: string }[] };

function apiKey(): string | null {
  return process.env.RESEND_API_KEY?.trim() || null;
}

/** What the email service's status means here. Sending works only when every sending record is verified. */
export function domainState(provider: ProviderDomain): { status: Doc<"emailDomains">["status"]; problem?: string } {
  const sending = (provider.records ?? []).filter((record) => record.record === "SPF" || record.record === "DKIM");
  const allVerified = sending.length > 0 && sending.every((record) => record.status === "verified");
  switch (provider.status) {
    case "verified":
      return { status: "verified" };
    case "partially_verified":
      return allVerified ? { status: "verified" } : { status: "pending" };
    case "temporary_failure":
      return { status: "needs_attention", problem: "The email service can't find the DNS records any more. Check they're still at your DNS provider; it keeps checking for 72 hours." };
    case "partially_failed":
    case "failed":
      return { status: "needs_attention", problem: "The email service couldn't find the DNS records within 72 hours. Check them at your DNS provider, then check again." };
    default:
      return { status: "pending" };
  }
}

function cleanRecords(provider: ProviderDomain): NonNullable<Doc<"emailDomains">["records"]> {
  return (provider.records ?? [])
    .slice(0, 12)
    .filter((record) => typeof record.name === "string" && typeof record.value === "string" && typeof record.type === "string")
    .map((record) => ({ record: String(record.record ?? "").slice(0, 20), name: record.name!.slice(0, 255), type: record.type!.slice(0, 10), value: record.value!.slice(0, 2000), ...(typeof record.priority === "number" ? { priority: record.priority } : {}), ...(record.status ? { status: String(record.status).slice(0, 30) } : {}) }));
}

/** A stand-in for the email service where nothing really leaves (tests, the demo). */
function mockDomain(domain: string, status: string): ProviderDomain {
  return {
    id: `mock-${domain}`,
    status,
    records: [
      { record: "DKIM", name: "resend._domainkey", type: "TXT", value: "p=MOCKKEY", status: status === "verified" ? "verified" : "not_started" },
      { record: "SPF", name: "send", type: "MX", value: "feedback-smtp.us-east-1.amazonses.com", priority: 10, status: status === "verified" ? "verified" : "not_started" },
      { record: "SPF", name: "send", type: "TXT", value: "v=spf1 include:amazonses.com ~all", status: status === "verified" ? "verified" : "not_started" },
    ],
  };
}

export const forProvider = internalQuery({
  args: { domainId: v.id("emailDomains") },
  handler: async (ctx, args) => ctx.db.get(args.domainId),
});

export const createAtProvider = internalAction({
  args: { domainId: v.id("emailDomains"), attempt: v.optional(v.number()) },
  handler: async (ctx, args) => {
    const row = await ctx.runQuery(internal.emailDomains.forProvider, { domainId: args.domainId });
    if (!row || row.status !== "creating") return;
    if (mockSending()) {
      await ctx.runMutation(internal.emailDomains.providerAnswered, { domainId: row._id, provider: JSON.stringify(mockDomain(row.domain, "not_started")) });
      return;
    }
    const key = apiKey();
    if (!key) {
      await ctx.runMutation(internal.emailDomains.providerFailed, { domainId: row._id, problem: "The email service isn't connected on this deployment." });
      return;
    }
    let response: Response;
    try {
      // Sending only: replies come back through Selestial's receiving domain, so the Owner's own mail (MX) is never touched.
      response = await fetch("https://api.resend.com/domains", { method: "POST", headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" }, body: JSON.stringify({ name: row.domain, capabilities: { sending: "enabled", receiving: "disabled" } }) });
    } catch {
      response = new Response(null, { status: 503 });
    }
    const attempt = args.attempt ?? 0;
    if ((response.status === 429 || response.status >= 500) && attempt < 4) {
      await ctx.scheduler.runAfter([1, 5, 15, 60][attempt] * 60_000, internal.emailDomains.createAtProvider, { domainId: row._id, attempt: attempt + 1 });
      return;
    }
    if (!response.ok) {
      const body = (await response.json().catch(() => ({}))) as { message?: unknown };
      const said = typeof body.message === "string" ? body.message.slice(0, 200) : `answered ${response.status}`;
      await ctx.runMutation(internal.emailDomains.providerFailed, { domainId: row._id, problem: `The email service couldn't add this domain (${said}). Selestial support will look at it.` });
      return;
    }
    await ctx.runMutation(internal.emailDomains.providerAnswered, { domainId: row._id, provider: JSON.stringify(await response.json()) });
  },
});

/** Asks the email service to check the DNS records (when `ask`), then reads its answer. */
export const verify = internalAction({
  args: { domainId: v.id("emailDomains"), ask: v.optional(v.boolean()) },
  handler: async (ctx, args) => {
    const row = await ctx.runQuery(internal.emailDomains.forProvider, { domainId: args.domainId });
    if (!row?.providerDomainId || !["pending", "needs_attention", "verified"].includes(row.status)) return;
    if (mockSending()) {
      // In tests a domain whose name starts with "unverified" never verifies, so its waiting can be seen.
      await ctx.runMutation(internal.emailDomains.providerAnswered, { domainId: row._id, provider: JSON.stringify(mockDomain(row.domain, row.domain.startsWith("unverified") ? "pending" : "verified")) });
      return;
    }
    const key = apiKey();
    if (!key) return;
    const headers = { Authorization: `Bearer ${key}` };
    try {
      if (args.ask) await fetch(`https://api.resend.com/domains/${encodeURIComponent(row.providerDomainId)}/verify`, { method: "POST", headers });
      const response = await fetch(`https://api.resend.com/domains/${encodeURIComponent(row.providerDomainId)}`, { headers });
      if (response.status === 404) {
        await ctx.runMutation(internal.emailDomains.providerFailed, { domainId: row._id, problem: "The email service no longer has this domain. Remove it and ask again." });
        return;
      }
      if (!response.ok) return;
      await ctx.runMutation(internal.emailDomains.providerAnswered, { domainId: row._id, provider: JSON.stringify(await response.json()) });
    } catch {
      // Checked again within the hour.
    }
  },
});

export const deleteAtProvider = internalAction({
  args: { providerDomainId: v.string() },
  handler: async (_ctx, args) => {
    const key = apiKey();
    if (!key || mockSending()) return;
    try {
      await fetch(`https://api.resend.com/domains/${encodeURIComponent(args.providerDomainId)}`, { method: "DELETE", headers: { Authorization: `Bearer ${key}` } });
    } catch {
      console.error("A removed domain couldn't be deleted at the email service; delete it there by hand.", { providerDomainId: args.providerDomainId });
    }
  },
});

export const providerFailed = internalMutation({
  args: { domainId: v.id("emailDomains"), problem: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.domainId);
    if (!row || row.status === "removed") return;
    await ctx.db.patch(row._id, { status: row.status === "verified" ? "needs_attention" : "failed", problem: args.problem, updatedAt: Date.now() });
    await recordEvent(ctx, { companyId: row.companyId, type: "email.domain_failed", actor: { kind: "system" }, subject: { table: "emailDomains", id: row._id }, data: { domain: row.domain } });
  },
});

/** The email service's answer, applied. Becoming verified makes the address; losing it makes email from it wait. */
export const providerAnswered = internalMutation({
  args: { domainId: v.id("emailDomains"), provider: v.string() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.domainId);
    if (!row || row.status === "removed" || row.status === "declined") return;
    const provider = JSON.parse(args.provider) as ProviderDomain;
    const next = domainState(provider);
    const now = Date.now();
    const records = cleanRecords(provider);
    await ctx.db.patch(row._id, { status: next.status, problem: next.problem, providerStatus: provider.status?.slice(0, 40), ...(provider.id && !row.providerDomainId ? { providerDomainId: provider.id.slice(0, 80) } : {}), ...(records.length ? { records } : {}), lastCheckedAt: now, updatedAt: now, ...(next.status === "verified" && !row.verifiedAt ? { verifiedAt: now } : {}) });
    if (next.status === row.status) return;
    await recordEvent(ctx, { companyId: row.companyId, type: `email.domain_${next.status}`, actor: { kind: "system" }, subject: { table: "emailDomains", id: row._id }, data: { domain: row.domain, providerStatus: provider.status ?? null } });
    if (next.status === "verified") {
      await addressOn(ctx, row);
      await resumeManagedWaiting(ctx, row.companyId);
    }
    if (next.status === "pending" || next.status === "verified" || next.status === "needs_attention") {
      await notifyMembers(ctx, { companyId: row.companyId, event: "email_attention", ref: row._id, key: `domain:${row._id}:${next.status}:${now}`, facts: { kind: "domain", status: next.status } });
    }
  },
});

/** The address on a verified domain, made once and kept (it is never given to anyone else). */
async function addressOn(ctx: MutationCtx, row: Doc<"emailDomains">) {
  const address = `${row.localPart ?? "hello"}@${row.domain}`;
  const existing = await ctx.db
    .query("emailSenders")
    .withIndex("by_address", (q) => q.eq("address", address))
    .first();
  if (existing) {
    if (existing.companyId === row.companyId && existing.status === "retired") await ctx.db.patch(existing._id, { status: "active", retiredAt: undefined, customDomainId: row._id });
    return;
  }
  await ctx.db.insert("emailSenders", { companyId: row.companyId, address, localPart: row.localPart ?? "hello", domain: row.domain, team: (row.team ?? "team") as EmailTeam, source: "custom", customDomainId: row._id, status: "active", createdAt: Date.now() });
}

/** Hourly: reads every domain still being set up or not working, and every verified one once a day. */
export const sweep = internalMutation({
  args: {},
  handler: async (ctx) => {
    const now = Date.now();
    for (const status of ["pending", "needs_attention", "verified"] as const) {
      const rows = await ctx.db
        .query("emailDomains")
        .withIndex("by_status", (q) => q.eq("status", status))
        .take(100);
      for (const row of rows) {
        const every = status === "verified" ? 24 * HOUR : HOUR;
        if (row.lastCheckedAt && now - row.lastCheckedAt < every - 5 * 60_000) continue;
        // To the back of the list with it, answered or not: one the service won't answer for never keeps the others from being read.
        await ctx.db.patch(row._id, { lastCheckedAt: now, updatedAt: now });
        await ctx.scheduler.runAfter(0, internal.emailDomains.verify, { domainId: row._id, ask: status !== "verified" });
      }
    }
  },
});
