/**
 * Single sign-on: a company's team signs in through the company's own identity provider (Google Workspace, Microsoft,
 * Okta, or anything that speaks SAML). docs/foundation/11-single-sign-on.md.
 *
 * Four steps, each guarding the next. The Owner proves the domain in its DNS; a connection is made for it, switched off;
 * the identity provider's details go in and a test sign-in has to work; then it can be turned on. While it is on, everyone
 * with an address on that domain signs in that way and no other, so the Owner is first let in by a code sent to their email,
 * for the day the identity provider stops working.
 *
 * Signing in is all it decides. Who is in the company, and what they may do, is still the Owner's list of people.
 *
 * Each press records what is being asked (`job`) and an action asks it. The page shows the record, so it says the truth
 * while that runs, and convex/stuckWork.ts finds one whose action died.
 */
import { v } from "convex/values";

import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { internalAction, internalMutation, internalQuery, type MutationCtx, type QueryCtx } from "./_generated/server";
import { featureVerdict } from "./lib/billing/access";
import { ownerMutation, ownerQuery, staffMutation, staffQuery } from "./lib/builders";
import { notFound, userError } from "./lib/errors";
import { type Actor, byMember, recordEvent } from "./lib/events";
import { REVOKE_AGAIN } from "./lib/google/oauth";
import { requireRecentSignIn } from "./lib/recentSignIn";
import { roleOf } from "./lib/roles";
import { certificateEnd, createConnection, deleteConnection, endBypass, letBypass, listConnections, readConnection, type Refusal, setActive, setIdentity, startTest, testProblem, testRuns } from "./lib/sso/clerk";
import { domainFrom, domainOf, findProof, recordName, recordValue } from "./lib/sso/domain";
import { SSO_JOBS, type SsoJob, ssoProviderValidator } from "./lib/sso/schema";
import { literals } from "./lib/statuses";
import { text } from "./lib/text";

type Row = Doc<"ssoConnections">;
type Ctx = QueryCtx | MutationCtx;

const DAY = 86_400_000;
/** Longer than any of these takes. After it, a press may be made again and the sweep looks at what was left. */
export const JOB_QUIET_MS = 3 * 60_000;
const MAX_METADATA = 200_000;
const WARN_DAYS = [30, 7] as const;

const rowOf = (ctx: Ctx, companyId: Id<"companies">) => ctx.db.query("ssoConnections").withIndex("by_company", (q) => q.eq("companyId", companyId)).first();
const busy = (row: Row, now: number) => row.job !== undefined && now - row.job.at < JOB_QUIET_MS;

/** In the company's plan (lib/billing/catalog.ts single_sign_on), or offered to it by Selestial staff. */
const offeredTo = (company: Doc<"companies">): boolean => company.sso?.open === true || featureVerdict(company, "single_sign_on").ok;

function newToken(): string {
  const bytes = new Uint8Array(20);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// ── What the Owner sees ─────────────────────────────────────────────────────────────────────────

export const view = ownerQuery({
  args: {},
  handler: async (ctx) => {
    const row = await rowOf(ctx, ctx.companyId);
    // One that exists is always shown, so it can be turned off after the plan that had it.
    if (!row) return { offered: offeredTo(ctx.company), connection: null };
    const members = (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", ctx.companyId)).take(1000)).filter((member) => member.status === "active");
    const onDomain = members.filter((member) => domainOf(member.email) === row.domain).length;
    return {
      offered: offeredTo(ctx.company),
      connection: {
        domain: row.domain,
        proved: row.provedAt !== undefined,
        record: { name: recordName(row.domain), value: recordValue(row.token) },
        provider: row.provider ?? null,
        addresses: row.acsUrl && row.entityId ? { acsUrl: row.acsUrl, entityId: row.entityId } : null,
        identityAt: row.identityAt ?? null,
        certificateEndsAt: row.certificateEndsAt ?? null,
        testUrl: row.testUrl ?? null,
        testAskedAt: row.testAskedAt ?? null,
        testedAt: row.testedAt ?? null,
        testedAs: row.testedAs ?? null,
        onAt: row.onAt ?? null,
        /** People who sign in this way, and people whose address is elsewhere and who sign in as before. */
        people: { onDomain, elsewhere: members.length - onDomain },
        ownerOnDomain: domainOf(ctx.member.email) === row.domain,
        job: row.job?.kind ?? null,
        problem: row.problem ?? null,
      },
    };
  },
});

// ── What the Owner does ─────────────────────────────────────────────────────────────────────────

type OwnerCtx = MutationCtx & { companyId: Id<"companies">; company: Doc<"companies">; member: Doc<"members">; support: unknown };

/** Selestial's own people never change how a company signs in from a support session. */
function ownerOnly(ctx: OwnerCtx) {
  if (ctx.support) throw userError("Only the Owner can change how the team signs in.", "not_allowed");
}

async function mine(ctx: OwnerCtx): Promise<Row> {
  ownerOnly(ctx);
  const row = await rowOf(ctx, ctx.companyId);
  if (!row) notFound();
  if (busy(row, Date.now())) throw userError("Still working on the last step. Give it a moment.");
  return row;
}

async function begin(ctx: MutationCtx, row: Row, kind: SsoJob, extra: Partial<Row> = {}, input: { url?: string; xml?: string } = {}) {
  const at = Date.now();
  const by = (ctx as Partial<OwnerCtx>).member?._id;
  await ctx.db.patch(row._id, { ...extra, job: { kind, at, ...(by ? { by } : {}) }, problem: undefined, updatedAt: at });
  await ctx.scheduler.runAfter(0, internal.singleSignOn.work, { id: row._id, kind, at, ...input });
}

export const start = ownerMutation({
  fullPlan: true,
  args: { domain: v.string() },
  handler: async (ctx, args) => {
    ownerOnly(ctx);
    if (!offeredTo(ctx.company)) throw userError("Single sign-on isn't part of your plan yet. Ask Selestial if you need it.", "not_allowed");
    const check = domainFrom(args.domain);
    if (!check.ok) throw userError(check.words);
    await requireRecentSignIn(ctx, "set up single sign-on");
    if (await rowOf(ctx, ctx.companyId)) throw userError("Remove the domain you have first.");
    const now = Date.now();
    await ctx.db.insert("ssoConnections", { companyId: ctx.companyId, domain: check.domain, token: newToken(), createdBy: ctx.member._id, createdAt: now, updatedAt: now });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "security.sso_started", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { domain: check.domain } });
    return null;
  },
});

export const prove = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const row = await mine(ctx);
    if (row.provedAt === undefined) await begin(ctx, row, "prove");
    return null;
  },
});

/** Makes the connection, switched off, so the two addresses the identity provider asks for exist. */
export const connect = ownerMutation({
  fullPlan: true,
  args: { provider: ssoProviderValidator },
  handler: async (ctx, args) => {
    const row = await mine(ctx);
    if (row.provedAt === undefined) throw userError("Prove the domain is yours first.");
    if (row.remoteId) throw userError("This is already connected. Remove it to choose another.");
    // Only said to someone who has just proved they hold the domain, so it tells a stranger nothing.
    const others = await ctx.db.query("ssoConnections").withIndex("by_domain", (q) => q.eq("domain", row.domain)).take(20);
    if (others.some((other) => other._id !== row._id && other.remoteId !== undefined)) throw userError("Another Selestial company already uses single sign-on for this domain. Write to us and we'll help.");
    await begin(ctx, row, "connect", { provider: args.provider });
    return null;
  },
});

/** The identity provider's metadata: an address it is published at, or the file itself. */
export const saveIdentity = ownerMutation({
  args: { metadata: v.string() },
  handler: async (ctx, args) => {
    const row = await mine(ctx);
    if (!row.remoteId) throw userError("Choose where your team's accounts are first.");
    // Whoever changes this decides who can sign in as anyone on the domain.
    if (row.onAt !== undefined) throw userError("Turn single sign-on off first. Everyone can sign in with their email while you change this.");
    const given = args.metadata.trim();
    if (given.length > MAX_METADATA) throw userError("That file is too large to be a metadata file.");
    const xml = given.startsWith("<");
    if (xml ? !/<(?:\w+:)?EntityDescriptor[\s>]/.test(given) : !/^https:\/\/[^\s]{4,2000}$/.test(given)) throw userError("Paste the metadata address your identity provider gave you (it starts with https://), or the whole metadata file.");
    await requireRecentSignIn(ctx, "change who signs your team in");
    await begin(ctx, row, "identity", { identityAt: undefined, certificateEndsAt: undefined, warnedFor: undefined, testedAt: undefined, testedAs: undefined, testUrl: undefined, testAskedAt: undefined }, xml ? { xml: given } : { url: given });
    await recordEvent(ctx, { companyId: ctx.companyId, type: "security.sso_provider_changed", actor: byMember(ctx), subject: { table: "companies", id: ctx.companyId }, data: { domain: row.domain } });
    return null;
  },
});

export const startTestSignIn = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const row = await mine(ctx);
    if (row.identityAt === undefined) throw userError("Add your identity provider's metadata first.");
    await begin(ctx, row, "test", { testUrl: undefined });
    return null;
  },
});

export const checkTest = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const row = await mine(ctx);
    if (row.testAskedAt === undefined) throw userError("Start a test first.");
    await begin(ctx, row, "result");
    return null;
  },
});

export const turnOn = ownerMutation({
  fullPlan: true,
  args: {},
  handler: async (ctx) => {
    const row = await mine(ctx);
    if (row.testedAt === undefined) throw userError("Test it first. Turning it on without a test could lock your team out.");
    if (row.onAt !== undefined) return null;
    await requireRecentSignIn(ctx, "turn on single sign-on");
    await begin(ctx, row, "on");
    return null;
  },
});

export const turnOff = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const row = await mine(ctx);
    if (row.onAt === undefined) return null;
    // Everyone's sign-in gets weaker, as with the two-step rule.
    await requireRecentSignIn(ctx, "turn off single sign-on");
    await begin(ctx, row, "off");
    return null;
  },
});

export const remove = ownerMutation({
  args: {},
  handler: async (ctx) => {
    const row = await mine(ctx);
    if (row.onAt !== undefined) throw userError("Turn single sign-on off first.");
    if (!row.remoteId) await gone(ctx, row, byMember(ctx));
    else await begin(ctx, row, "remove");
    return null;
  },
});

/** Whoever asked for it; the sign-in service carried it out. */
const asker = (row: Row): Actor => (row.job?.by ? { kind: "member", memberId: row.job.by } : { kind: "system" });

async function gone(ctx: MutationCtx, row: Row, by: Actor = asker(row)) {
  await ctx.db.delete(row._id);
  await recordEvent(ctx, { companyId: row.companyId, type: "security.sso_removed", actor: by, subject: { table: "companies", id: row.companyId }, data: { domain: row.domain } });
}

// ── Asking ──────────────────────────────────────────────────────────────────────────────────────

const jobValidator = literals(SSO_JOBS);

export const facts = internalQuery({
  args: { id: v.id("ssoConnections"), at: v.number() },
  handler: async (ctx, args) => {
    const row = await ctx.db.get(args.id);
    if (!row || row.job?.at !== args.at) return null;
    const company = await ctx.db.get(row.companyId);
    const owner = (await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", row.companyId)).take(1000)).find((member) => member.status === "active" && roleOf(member.role) === "owner");
    return { row, companyName: company?.name ?? "A cleaning company", ownerUserId: owner && domainOf(owner.email) === row.domain ? (owner.userId ?? null) : null };
  },
});

type Settled = { words?: string; proved?: true; remoteId?: string; acsUrl?: string; entityId?: string; identity?: true; certificateEndsAt?: number; testUrl?: string; tested?: string; on?: boolean; keeper?: string | null; gone?: true };

export const work = internalAction({
  args: { id: v.id("ssoConnections"), kind: jobValidator, at: v.number(), url: v.optional(v.string()), xml: v.optional(v.string()) },
  handler: async (ctx, args): Promise<null> => {
    const found = await ctx.runQuery(internal.singleSignOn.facts, { id: args.id, at: args.at });
    if (!found) return null;
    const result = await DO[args.kind](found.row, { companyName: found.companyName, ownerUserId: found.ownerUserId, url: args.url, xml: args.xml });
    await ctx.runMutation(internal.singleSignOn.settle, { id: args.id, kind: args.kind, at: args.at, result });
    return null;
  },
});

type Given = { companyName: string; ownerUserId: string | null; url?: string; xml?: string };
const no = (refusal: Refusal): Settled => (refusal.kind === "gone" ? { gone: true, words: refusal.words } : { words: refusal.words });

const DO: Record<SsoJob, (row: Row, given: Given) => Promise<Settled>> = {
  prove: async (row) => {
    const proof = await findProof(row.domain, row.token);
    if (proof === "found") return { proved: true };
    return { words: proof === "missing" ? "We can't see the record yet. DNS changes can take up to an hour to show. Check it matches exactly, then try again." : "We couldn't look up your domain just now. Try again in a minute." };
  },
  connect: async (row, given) => {
    const made = await createConnection({ name: given.companyName.slice(0, 100), domain: row.domain, provider: row.provider! });
    if (!made.ok) return no(made);
    return { remoteId: made.value.id, acsUrl: made.value.saml_connection?.acs_url ?? undefined, entityId: made.value.saml_connection?.sp_entity_id ?? undefined };
  },
  identity: async (row, given) => {
    const saved = await setIdentity(row.remoteId!, given.url ? { url: given.url } : { xml: given.xml ?? "" });
    if (!saved.ok) return saved.kind === "refused" ? { words: "We couldn't read that metadata. Copy it again from your identity provider." } : no(saved);
    if (!saved.value.saml_connection?.idp_sso_url) return { words: "That metadata has no sign-in address in it. Copy it again from your identity provider." };
    return { identity: true, certificateEndsAt: certificateEnd(saved.value) };
  },
  test: async (row) => {
    const started = await startTest(row.remoteId!);
    return started.ok ? { testUrl: started.value.url } : no(started);
  },
  result: async (row) => {
    const runs = await testRuns(row.remoteId!);
    if (!runs.ok) return no(runs);
    // Only a test asked for since the provider last changed says anything about it.
    const latest = runs.value.data.filter((run) => run.created_at >= (row.testAskedAt ?? 0) - 60_000).sort((a, b) => b.created_at - a.created_at)[0];
    if (!latest || latest.status === "pending") return { words: "The test hasn't finished. Open the test sign-in, finish it, then check again." };
    if (latest.status === "failed") return { words: testProblem(latest) };
    const email = latest.parsed_user_info?.email_address?.trim().toLowerCase() ?? "";
    if (domainOf(email) !== row.domain) return { words: `The test signed in as ${email || "someone with no email address"}, which isn't on ${row.domain}. Your identity provider has to send the person's company email address.` };
    return { tested: email };
  },
  on: async (row, given) => {
    const on = await setActive(row.remoteId!, true);
    if (!on.ok) return no(on);
    // Only an active connection has a list of people who may still use an email code. If the Owner can't be put on it, nobody is left able to fix a broken provider: turned off again.
    if (given.ownerUserId) {
      const kept = await letBypass(given.ownerUserId);
      if (!kept.ok) {
        const undone = await setActive(row.remoteId!, false);
        return undone.ok ? { on: false, words: "We couldn't keep an email sign-in for you, so single sign-on was left off. Try again in a minute." } : { on: true, keeper: null, words: "Single sign-on is on, but we couldn't keep an email sign-in for you. Turn it off if you can't sign in with your identity provider." };
      }
    }
    return { on: true, keeper: given.ownerUserId };
  },
  off: async (row) => {
    const off = await setActive(row.remoteId!, false);
    return off.ok ? { on: false } : no(off);
  },
  remove: async (row) => {
    const removed = await deleteConnection(row.remoteId!);
    return removed.ok || removed.kind === "gone" ? { gone: true } : no(removed);
  },
  // What is true at the sign-in service, after an action that died, and that today's Owner is the one with the email sign-in.
  look: async (row, given) => {
    if (!row.remoteId) {
      // It may have been made just before the action died. A second one for the same domain would be left behind.
      const listed = row.provider ? await listConnections() : null;
      const made = listed?.ok ? listed.value.data.find((one) => !one.active && one.domains?.includes(row.domain)) : undefined;
      return made ? { remoteId: made.id, acsUrl: made.saml_connection?.acs_url ?? undefined, entityId: made.saml_connection?.sp_entity_id ?? undefined } : { words: "That didn't finish. Try again." };
    }
    const remote = await readConnection(row.remoteId);
    if (!remote.ok) return no(remote);
    const now: Settled = { on: remote.value.active, certificateEndsAt: certificateEnd(remote.value) };
    if (!remote.value.active || given.ownerUserId === (row.keeperUserId ?? null)) return now;
    if (given.ownerUserId) {
      const kept = await letBypass(given.ownerUserId);
      if (!kept.ok) return { ...now, words: "We couldn't keep an email sign-in for the Owner. Turn single sign-on off and on again." };
    }
    if (row.keeperUserId) await endBypass(row.keeperUserId);
    return { ...now, keeper: given.ownerUserId };
  },
};

export const settle = internalMutation({
  args: { id: v.id("ssoConnections"), kind: jobValidator, at: v.number(), result: v.any() },
  handler: async (ctx, args): Promise<null> => {
    const row = await ctx.db.get(args.id);
    const result = args.result as Settled;
    // Removed, or something newer was asked. A connection made for a row that has gone must not be left behind.
    if (!row || row.job?.at !== args.at) {
      if (result.remoteId && row?.remoteId !== result.remoteId) await ctx.scheduler.runAfter(0, internal.singleSignOn.forget, { remoteId: result.remoteId, tries: 0 });
      return null;
    }
    const now = Date.now();
    if (result.gone && args.kind === "remove") {
      await gone(ctx, row);
      return null;
    }
    const patch: Partial<Row> = { job: undefined, problem: result.words, updatedAt: now };
    // Deleted at the sign-in service by hand: nobody signs in through it any more, and it can be made again.
    if (result.gone) Object.assign(patch, { remoteId: undefined, acsUrl: undefined, entityId: undefined, identityAt: undefined, certificateEndsAt: undefined, testedAt: undefined, testedAs: undefined, testUrl: undefined, testAskedAt: undefined, onAt: undefined, keeperUserId: undefined, provider: undefined });
    if (result.proved) patch.provedAt = now;
    if (result.remoteId) Object.assign(patch, { remoteId: result.remoteId, acsUrl: result.acsUrl, entityId: result.entityId });
    // Nothing was made, so where the accounts live can be chosen again.
    if (!row.remoteId && !result.remoteId) patch.provider = undefined;
    if (result.identity) patch.identityAt = now;
    if (result.certificateEndsAt !== undefined) patch.certificateEndsAt = result.certificateEndsAt;
    if (result.testUrl) Object.assign(patch, { testUrl: result.testUrl, testAskedAt: now });
    if (result.tested) Object.assign(patch, { testedAt: now, testedAs: result.tested, testUrl: undefined });
    if (result.keeper !== undefined) patch.keeperUserId = result.keeper ?? undefined;
    if (result.on !== undefined && result.on !== (row.onAt !== undefined)) {
      Object.assign(patch, { onAt: result.on ? now : undefined, ...(result.on ? {} : { keeperUserId: undefined }) });
      await recordEvent(ctx, { companyId: row.companyId, type: result.on ? "security.sso_on" : "security.sso_off", actor: asker(row), subject: { table: "companies", id: row.companyId }, data: { domain: row.domain } });
    }
    await ctx.db.patch(row._id, patch);
    return null;
  },
});

/** Deletes a connection nobody here has a record of any more. A connection left behind would keep the domain's people from signing in. */
export const forget = internalAction({
  args: { remoteId: v.string(), tries: v.number() },
  handler: async (ctx, args): Promise<null> => {
    const removed = await deleteConnection(args.remoteId);
    if (removed.ok || removed.kind === "gone") return null;
    const wait = REVOKE_AGAIN[args.tries];
    if (wait === undefined) throw new Error(`Single sign-on connection ${args.remoteId} is still at the sign-in service and has to be deleted there by hand.`);
    await ctx.scheduler.runAfter(wait, internal.singleSignOn.forget, { remoteId: args.remoteId, tries: args.tries + 1 });
    return null;
  },
});

// ── Kept true by themselves ─────────────────────────────────────────────────────────────────────

/** One whose action died (convex/stuckWork.ts): what is true is read again, not guessed. */
export async function lookAgain(ctx: MutationCtx, id: Id<"ssoConnections">, now: number): Promise<void> {
  const row = await ctx.db.get(id);
  if (!row?.job || busy(row, now)) return;
  if (row.job.kind === "look") return void (await ctx.db.patch(row._id, { job: undefined, problem: "We couldn't check single sign-on. Try the last step again.", updatedAt: now }));
  await begin(ctx, row, "look");
}

/** Called when the company changes hands: the new Owner gets the email sign-in and the old one loses it. */
export async function ownerChanged(ctx: MutationCtx, companyId: Id<"companies">): Promise<void> {
  const row = await rowOf(ctx, companyId);
  if (row?.onAt !== undefined) await begin(ctx, row, "look");
}

/** The company is being deleted: its people must be able to sign in elsewhere. */
export async function removeSignOnForDeletion(ctx: MutationCtx, companyId: Id<"companies">): Promise<number> {
  const row = await rowOf(ctx, companyId);
  if (!row?.remoteId) return 0;
  await ctx.scheduler.runAfter(0, internal.singleSignOn.forget, { remoteId: row.remoteId, tries: 0 });
  await ctx.db.patch(row._id, { remoteId: undefined, onAt: undefined, job: undefined, updatedAt: Date.now() });
  return 1;
}

/** Once a day: a certificate that ends stops everyone on the domain signing in, so the Owner is told a month and a week before. */
export const certificates = internalMutation({
  args: {},
  handler: async (ctx): Promise<number> => {
    const now = Date.now();
    const ending = await ctx.db.query("ssoConnections").withIndex("by_certificate", (q) => q.gt("certificateEndsAt", 0).lt("certificateEndsAt", now + WARN_DAYS[0] * DAY)).take(200);
    let told = 0;
    for (const row of ending) {
      const days = Math.ceil((row.certificateEndsAt! - now) / DAY);
      const due = [...WARN_DAYS].reverse().find((within) => days <= within);
      if (row.onAt === undefined || days < 0 || due === undefined || (row.warnedFor !== undefined && row.warnedFor <= due)) continue;
      await ctx.db.patch(row._id, { warnedFor: due });
      await recordEvent(ctx, { companyId: row.companyId, type: "security.sso_certificate_ending", actor: { kind: "system" }, subject: { table: "companies", id: row.companyId }, data: { domain: row.domain, days, endsAt: row.certificateEndsAt! } });
      told += 1;
    }
    return told;
  },
});

// ── Selestial staff ─────────────────────────────────────────────────────────────────────────────

export const staffStatus = staffQuery({
  args: { companyId: v.id("companies") },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!company) notFound();
    const row = await rowOf(ctx, company._id);
    const by = company.sso?.changedBy ? await ctx.db.get(company.sso.changedBy) : null;
    return { open: company.sso?.open === true, inPlan: featureVerdict(company, "single_sign_on").ok, changedAt: company.sso?.changedAt ?? null, by: by?.name ?? null, note: company.sso?.note ?? null, connection: row ? { domain: row.domain, proved: row.provedAt !== undefined, made: row.remoteId !== undefined, onAt: row.onAt ?? null, certificateEndsAt: row.certificateEndsAt ?? null, problem: row.problem ?? null } : null };
  },
});

/** Offers it to a company whose plan doesn't have it, or stops. Stopping leaves one that is on alone: turning that off is its own step. */
export const setOpen = staffMutation({
  adminOnly: true,
  args: { companyId: v.id("companies"), open: v.boolean(), note: v.string() },
  handler: async (ctx, args) => {
    const company = await ctx.db.get(args.companyId);
    if (!company) notFound();
    const note = text(args.note, "The reason", 300);
    await ctx.db.patch(company._id, { sso: { open: args.open, changedAt: Date.now(), changedBy: ctx.staff._id, note } });
    await recordEvent(ctx, { companyId: company._id, type: args.open ? "security.sso_offered" : "security.sso_not_offered", actor: { kind: "system" }, subject: { table: "companies", id: company._id }, data: { by: ctx.staff._id } });
    return null;
  },
});

/** For a team locked out by its own identity provider when the Owner can't get in either. */
export const staffTurnOff = staffMutation({
  adminOnly: true,
  args: { companyId: v.id("companies"), note: v.string() },
  handler: async (ctx, args) => {
    const row = await rowOf(ctx, args.companyId);
    if (!row?.remoteId) notFound();
    const company = await ctx.db.get(args.companyId);
    await ctx.db.patch(args.companyId, { sso: { open: company?.sso?.open === true, changedAt: Date.now(), changedBy: ctx.staff._id, note: text(args.note, "The reason", 300) } });
    await begin(ctx, row, "off");
    await recordEvent(ctx, { companyId: row.companyId, type: "security.sso_off_asked", actor: { kind: "system" }, subject: { table: "companies", id: row.companyId }, data: { by: ctx.staff._id } });
    return null;
  },
});
