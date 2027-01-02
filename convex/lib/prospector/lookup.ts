/**
 * Finding who to write to at one business a person chose (docs/prospector/08-five-views.md). The same worker, receipts,
 * limit and sources as a research batch (convex/prospectorWork.ts), for one business, and nothing after the address is
 * verified: no email is prepared or sent.
 *
 *  - `quoteFor` is the price a person sees: the most it can use, what it is made of, and what is left this month. Everything that
 *    would stop it is said there first, with the way to fix it.
 *  - `requestLookupAs` checks all of it again, and that the price is the one that was shown. Asked twice, from two tabs or from Chat,
 *    it is the same lookup.
 *  - What is charged is what was found (credits.ts): nobody found, an address that is no good or a source that is down uses nothing for
 *    the step that failed.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { authorityFor } from "../authority";
import { userError } from "../errors";
import { policyOf } from "../controls/policy";
import { byMember, recordEvent } from "../events";
import type { Role } from "../roles";
import { agentState } from "./access";
import { prospectingArea } from "./area";
import { eligibility, needsVerification, splitName } from "./contacts";
import { ledgerFor, receiptByKey, spendOf, stepPrice } from "./credits";
import { alsoKnown, checkFit, knownRecords } from "./fit";
import { providerViews, sourcesFor } from "./providers/index";
import { isStopped, STOP_WORDS } from "./release";
import { enqueueRun, finishRun } from "./runs";
import { settingsOf, strategyHash, type Scope } from "./settings";
import { openSequenceOf } from "./outreach";
import { onDay } from "./spec";
import type { Who } from "./workspace";

type Ctx = QueryCtx | MutationCtx;
type Org = Doc<"prospectorOrganizations">;
type Run = Doc<"prospectorRuns">;

const DAY = 24 * 60 * 60 * 1000;
const PATH = "/app/agents/prospector";
/** After a lookup found nobody, asking again is offered once the sources have had time to change. */
export const AGAIN_AFTER_DAYS = 30;
const LIVE: ReadonlySet<Run["status"]> = new Set(["queued", "running", "blocked"]);

export type Quote =
  | { ok: true; /** The most it can use. */ credits: number; parts: { words: string; credits: number }[]; remaining: number; cap: number; /** What is left, in words. */ left: string; /** One price for finding and checking, charged only when the address is good. */ together: boolean; /** The Owner's first paid step: confirming it also sets Prospector up, with this much a month at most. */ starts: boolean; /** Something to check before agreeing. */ check: string | null }
  | { ok: false; code: "have_it" | "busy" | "owned" | "blocked" | "setup" | "no_way" | "limit" | "recent"; reason: string; fix?: { label: string; href: string } };

const usable = (contacts: readonly Doc<"prospectorContacts">[]) => contacts.filter((c) => c.email && (c.state === "candidate" || c.state === "active"));

export async function activeLookup(ctx: Ctx, org: Org): Promise<Run | null> {
  const run = org.runId ? await ctx.db.get(org.runId) : null;
  return run && run.kind === "lookup" && LIVE.has(run.status) ? run : null;
}

/** What finding someone at this business would use, or why it can't be done now. Reads only. */
export async function quoteFor(ctx: Ctx, company: Doc<"companies">, org: Org, role: Role, now: number): Promise<Quote> {
  const no = (code: Extract<Quote, { ok: false }>["code"], reason: string, fix?: { label: string; href: string }): Quote => ({ ok: false, code, reason, ...(fix ? { fix } : {}) });
  if (org.owner !== "prospector") return no("owned", "Sales has this business now, so Prospector doesn't look anyone up there.");
  if (org.stage === "do_not_contact") return no("blocked", "This business is on your do-not-contact list.");
  if (org.pausedAt !== undefined) return no("blocked", "Prospector is paused for this business.");
  if (await activeLookup(ctx, org)) return no("busy", "Prospector is already looking.");
  if (await openSequenceOf(ctx, org._id)) return no("have_it", "Prospector is already writing to someone here.");
  const contacts = await ctx.db.query("prospectorContacts").withIndex("by_organization", (q) => q.eq("organizationId", org._id)).take(30);
  if (usable(contacts).some((c) => eligibility(c, now).ok)) return no("have_it", "There is a verified address here already.");

  const settings = await settingsOf(ctx, company._id);
  // Like a campaign's first search (decision 19), the Owner's first lookup is what sets Prospector up. It opens nothing but research:
  // in campaign mode nobody is written to outside a campaign the Owner approved.
  const starts = settings !== null && settings.status !== "active";
  if (!settings || (starts && role !== "owner")) return no("setup", "The Owner makes Prospector's first paid lookup, because it sets how many credits a month it may use.");
  const state = agentState(company, starts ? { status: "active" } : settings);
  if (!state.ok) return no("setup", state.reason);
  if (isStopped("lookups", company._id)) return no("setup", STOP_WORDS.lookups);
  const authority = await authorityFor(ctx, company._id, "prospector.find_contacts", now);
  if (authority.kind !== "level" || authority.level === "off") return no("setup", "Finding contacts is off for Prospector in Agent Controls.", { label: "Open Agent Controls", href: "/app/settings/agents?agent=prospector" });

  // A business a person picks needn't be one of the strategy's kinds. Everything else the free checks say still holds.
  const fit = checkFit({ ...org, target: undefined }, [], { area: prospectingArea(company, settings!), targets: [], known: await alsoKnown(ctx, company._id, await knownRecords(ctx, company._id), org), now });
  if (fit.verdict === "not_suitable") return no("blocked", fit.reason ?? "This business doesn't fit your strategy.");

  const waiting = usable(contacts).find((c) => needsVerification(c, now));
  const named = contacts.some((c) => !c.email && c.state === "candidate" && c.lookedUpAt === undefined && splitName(c.name));
  if (!waiting && !org.domain) return no("no_way", org.phone ? "There is no website on record to look an address up by. You can call them instead." : "There is no website on record to look an address up by.");
  const earlier = waiting || named ? null : await receiptByKey(ctx, company._id, `lookup:${org._id}`);
  if (earlier?.status === "pending") return no("busy", "An earlier lookup here is still being settled. Try again in half an hour; nothing more is charged meanwhile.");
  if (earlier && (earlier.status === "free" || earlier.status === "charged") && now - (earlier.settledAt ?? earlier.at) < AGAIN_AFTER_DAYS * DAY) return no("recent", `Prospector looked here on ${onDay(earlier.settledAt ?? earlier.at, company.timezone)} and found no address it could use. It can look again after ${AGAIN_AFTER_DAYS} days.`);

  const views = await providerViews(ctx, company._id, settings!.sources);
  if (!sourcesFor(views, "verification").length || (!waiting && !sourcesFor(views, "contacts").length)) {
    const hunter = views.find((view) => view.provider === "hunter")!;
    return no("setup", hunter.enabled ? hunter.words : "Hunter is turned off in Prospector's Playbook, and it is what finds addresses.", hunter.enabled ? undefined : { label: "Open the Playbook", href: `${PATH}/playbook` });
  }
  const look = stepPrice(company._id, "prospector_email_lookup");
  const check = stepPrice(company._id, "prospector_email_verification");
  if (look === null || check === null) return no("setup", "Selestial hasn't published a price for this yet.");
  // On the proposed Prospector credits finding someone and checking their address are one price (credits.ts).
  const together = ledgerFor(company._id) === "wallet" && !waiting;
  const parts = together ? [{ words: "Find who buys cleaning and check their address", credits: look }] : [...(waiting ? [] : [{ words: "Find who buys cleaning", credits: look }]), { words: "Check their address", credits: check }];
  const credits = parts.reduce((sum, part) => sum + part.credits, 0);
  const spend = await spendOf(ctx, company, settings!.limits.monthlyCreditCap, now);
  const left = spend.wallet ? `${spend.wallet.available.toLocaleString()} Prospector credit${spend.wallet.available === 1 ? "" : "s"} left` : `${spend.remaining.toLocaleString()} of ${spend.cap.toLocaleString()} credits are left this month`;
  if (spend.wallet && spend.wallet.available < credits) return no("limit", [`This can use up to ${credits} Prospector credits, and ${spend.wallet.available} ${spend.wallet.available === 1 ? "is" : "are"} left.`, spend.wallet.why].filter(Boolean).join(" "));
  if (spend.remaining < credits) return no("limit", `This can use up to ${credits} credits, and ${spend.remaining} of Prospector's ${spend.cap} are left this month.`, { label: "Change the limit", href: `${PATH}/playbook` });
  return { ok: true, credits, parts, remaining: spend.remaining, cap: spend.cap, left, together, starts, check: fit.verdict === "unknown" ? "We can’t tell from its address whether this business is in your service area. Check that first: Prospector works inside your area." : null };
}

/**
 * Starts one lookup. `credits` is what the person saw: if the price moved since, nothing starts and they are told. The run stops
 * at it. The person's own press is named by `requestId`, so pressing twice or a request sent again is one lookup.
 */
export async function requestLookupAs(ctx: MutationCtx & Who, args: { organizationId: Id<"prospectorOrganizations">; credits: number; requestId: string }): Promise<{ runId: Id<"prospectorRuns">; created: boolean }> {
  const org = await ctx.db.get(args.organizationId);
  if (!org || org.companyId !== ctx.companyId) throw userError("That business isn't in this company.", "not_found");
  const key = `lookup:${org._id}:${args.requestId.slice(0, 64)}`;
  const again = await ctx.db.query("prospectorRuns").withIndex("by_company_key", (q) => q.eq("companyId", ctx.companyId).eq("key", key)).first();
  if (again) return { runId: again._id, created: false };
  const running = await activeLookup(ctx, org);
  if (running) return { runId: running._id, created: false };
  const now = Date.now();
  const quote = await quoteFor(ctx, ctx.company, org, ctx.role, now);
  if (!quote.ok) throw userError(quote.reason, quote.code === "limit" ? "limit" : "invalid");
  if (quote.credits !== args.credits) throw userError(`The price changed: this can now use up to ${quote.credits} credits. Look at it again before you confirm.`, "conflict");
  if (quote.starts) await setUpForResearch(ctx, now);
  const { runId, created } = await enqueueRun(ctx, { companyId: ctx.companyId, kind: "lookup", key, startedBy: { kind: "member", memberId: ctx.member._id }, organizationId: org._id });
  if (!created) return { runId, created };
  await ctx.db.patch(runId, { creditCeiling: quote.credits });
  await ctx.db.patch(org._id, { runId, stage: "suitable", setAsideReason: undefined, doneStep: undefined, nextAction: "Prospector is looking for who buys cleaning.", updatedAt: now });
  await recordEvent(ctx, { companyId: ctx.companyId, type: "prospector.lookup_requested", actor: byMember(ctx), subject: { table: "prospectorOrganizations", id: org._id }, data: { credits: quote.credits } });
  return { runId, created };
}

/** Prospector set up by the Owner's own press, the way a campaign's first search does it (convex/prospectorCampaigns.ts findBusinessesAs). */
async function setUpForResearch(ctx: MutationCtx & Who, now: number): Promise<void> {
  const settings = (await settingsOf(ctx, ctx.companyId))!;
  const scope: Scope = { mode: settings.mode, targets: settings.targets, limits: settings.limits, excludedPostalCodes: settings.excludedPostalCodes, serviceIds: settings.serviceIds, claims: settings.claims, minEmployees: settings.minEmployees, maxEmployees: settings.maxEmployees };
  const level = (await policyOf(ctx, ctx.company)).permissions.find((p) => p.action === "prospector.send_outreach")?.level;
  await ctx.db.patch(settings._id, {
    status: "active",
    campaignsAt: now,
    confirmedAt: now,
    confirmedBy: ctx.member._id,
    confirmation: { summary: `Find contacts at businesses your team chooses, using up to ${settings.limits.monthlyCreditCap} credits a month. Nobody is written to until you approve a campaign.`, outreachLevel: level === "propose" ? "propose" : "execute_and_report", monthlyCreditCap: settings.limits.monthlyCreditCap, strategyHash: strategyHash(scope) },
    updatedAt: now,
  });
}

/** Takes back a lookup no worker has started. One that reached its source is finished, not stopped half way. */
export async function cancelLookupAs(ctx: MutationCtx & Who, args: { organizationId: Id<"prospectorOrganizations"> }): Promise<{ cancelled: boolean }> {
  const org = await ctx.db.get(args.organizationId);
  if (!org || org.companyId !== ctx.companyId) throw userError("That business isn't in this company.", "not_found");
  const run = await activeLookup(ctx, org);
  if (!run || run.status === "running") return { cancelled: false };
  await finishRun(ctx, run._id, { status: "cancelled", result: "You stopped it. Nothing more is charged." });
  await ctx.db.patch(org._id, { nextAction: "Find who buys cleaning.", updatedAt: Date.now() });
  return { cancelled: true };
}

/** Where the last lookup stands, and what it cost, from its own receipts. */
export async function lookupView(ctx: Ctx, org: Org) {
  const run = org.runId ? await ctx.db.get(org.runId) : null;
  if (!run || run.kind !== "lookup") return null;
  const receipts = await ctx.db.query("prospectorReceipts").withIndex("by_run", (q) => q.eq("runId", run._id)).take(20);
  const step = run.steps.find((row) => row.state === "running") ?? null;
  return {
    state: LIVE.has(run.status) ? (run.status === "running" ? ("looking" as const) : ("waiting" as const)) : run.status === "done" ? ("done" as const) : run.status === "cancelled" ? ("cancelled" as const) : ("failed" as const),
    step: step?.key === "verify" ? "Checking the address" : step ? "Finding who buys cleaning" : null,
    words: run.result ?? null,
    charged: receipts.reduce((sum, row) => sum + row.credits, 0),
    held: receipts.filter((row) => row.status === "pending").reduce((sum, row) => sum + row.reservedCredits, 0),
    most: run.creditCeiling ?? null,
    /** A receipt whose answer was lost: nothing is charged, and it is never silently tried again. */
    unsettled: receipts.some((row) => row.status === "pending" && !LIVE.has(run.status)),
    at: run.finishedAt ?? run.queuedAt,
  };
}

/** How a finished lookup ended, in words, from what it left behind. */
export async function lookupResult(ctx: Ctx, run: Run): Promise<string> {
  const org = run.organizationId ? await ctx.db.get(run.organizationId) : null;
  if (!org) return "The business is gone.";
  const receipts = await ctx.db.query("prospectorReceipts").withIndex("by_run", (q) => q.eq("runId", run._id)).take(20);
  const used = receipts.reduce((sum, row) => sum + row.credits, 0);
  const cost = used ? `${used} credit${used === 1 ? "" : "s"} used.` : "No credits used.";
  const contacts = await ctx.db.query("prospectorContacts").withIndex("by_organization", (q) => q.eq("organizationId", org._id)).take(30);
  const good = usable(contacts).find((c) => eligibility(c, Date.now()).ok);
  if (good) return `Found ${good.name ?? good.email}, and the address is verified. ${cost}`;
  if (receipts.some((row) => row.status === "pending")) return "The source's answer was lost on the way. It isn't asked again by itself, and what was set aside is given back.";
  return usable(contacts).length ? `An address was found, but it can't be written to. ${cost}` : `Nobody was found to write to. ${cost}`;
}

/** Why a lookup stopped, for the person who asked: what it cost, and that it is theirs to ask again. A batch waits and goes on by itself; this doesn't. */
export async function lookupStopped(ctx: Ctx, run: Run, reason: string): Promise<string> {
  const receipts = await ctx.db.query("prospectorReceipts").withIndex("by_run", (q) => q.eq("runId", run._id)).take(20);
  const used = receipts.reduce((sum, row) => sum + row.credits, 0);
  const why = (/^.+?[.!?](?=\s|$)/.exec(reason.trim())?.[0] ?? reason.trim()).slice(0, 180);
  return `${why} ${used ? `${used} credit${used === 1 ? "" : "s"} used.` : "No credits used."} You can look again later.`;
}
