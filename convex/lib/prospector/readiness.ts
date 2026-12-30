/**
 * One readiness answer for Prospector (docs/prospector/05-campaigns.md §3), shared by the Overview, the campaign
 * setup, Chat and the launch gate, so all four say the same thing about the same company at the same moment.
 *
 * Six areas, each with a status, a safe reason in the Owner's words, the next action (with where to do it), who can
 * resolve it and when it was checked:
 *
 *   discovery     finding businesses in the service area through Selestial's data sources
 *   verification  checking each address before anything is written to it
 *   drafting      writing emails from published services, confirmed claims and research
 *   sending       the company's own Gmail (the outreach inbox, or one already connected), Agent Controls and the pauses
 *   replies       how replies come back to Prospector
 *   destination   the pages the email's links open: walkthrough scheduling or a request, and quote requests
 *
 * Everything is read from records and from the platform's own switches (provider approvals, the rate card, link
 * configuration), never from the presence of a key alone. What can't be established is "unknown". A platform blocker
 * is always "waiting on Selestial", never shown as something the customer must repair, and never as ready.
 *
 * Execution checks again where it acts (lib/prospector/gate.ts before each email, the campaign launch here); this
 * answer is what the screens show and what launch refuses on.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { authorityFor } from "../authority";
import { activeRateCard, priceOf } from "../billing/rateCards";
import { linkOrigin } from "../dispatch/links";
import { salesLinksConfigured } from "../sales/links";
import { scheduleReadiness } from "../sales/walkthroughs";
import { outreachState, workspaceState } from "./access";
import { businessSettingsOf, coverageConfig, hasCoverageConfig } from "./area";
import { spendOf } from "./credits";
import { mailboxView, offeredMailboxOf, otherInboxWords } from "./mailbox";
import { providerViews, sourcesFor } from "./providers/index";
import { replyAddressFor } from "./replies";
import { COMMERCIAL_CATEGORIES } from "./settings";

type Ctx = QueryCtx | MutationCtx;

export const AREAS = ["discovery", "verification", "drafting", "sending", "replies", "destination"] as const;
export type Area = (typeof AREAS)[number];
export type ReadyStatus = "ready" | "limited" | "needs_setup" | "waiting_on_selestial" | "paused" | "unavailable" | "unknown";
/** Who can resolve it: the company's Owner, an Owner or manager, Selestial, or nobody needs to. */
export type Party = "owner" | "manager" | "selestial" | "nobody";
export type ReadinessCheck = {
  area: Area;
  label: string;
  status: ReadyStatus;
  reason: string;
  next: { label: string; href?: string } | null;
  owner: Party;
  checkedAt: number;
  /** Anything worth knowing that doesn't change the status (an approval Selestial can't confirm from here). */
  note?: string;
};
export type Readiness = {
  checkedAt: number;
  checks: ReadinessCheck[];
  can: { draft: boolean; find: boolean; import: boolean; verify: boolean; send: boolean; book: boolean };
  /** What still works, in one or two sentences, for the blocked state. */
  works: string;
};

const LABELS: Record<Area, string> = {
  discovery: "Finding businesses",
  verification: "Verifying email addresses",
  drafting: "Writing emails",
  sending: "Sending from your mailbox",
  replies: "Catching replies",
  destination: "Where the links go",
};

const withReturn = (href: string, back: string | undefined) => (back ? `${href}${href.includes("?") ? "&" : "?"}return=${encodeURIComponent(back)}` : href);

export async function readinessOf(
  ctx: Ctx,
  input: {
    company: Doc<"companies">;
    settings: Doc<"prospectorSettings"> | null;
    campaign?: Pick<Doc<"prospectorCampaigns">, "_id" | "ask"> | null;
    /** Where a fix should come back to ("Back to setup"). */
    back?: string;
    now?: number;
  },
): Promise<Readiness> {
  const { company, settings } = input;
  const now = input.now ?? Date.now();
  const checks: ReadinessCheck[] = [];
  const add = (area: Area, status: ReadyStatus, reason: string, owner: Party, next: ReadinessCheck["next"] = null, note?: string) => checks.push({ area, label: LABELS[area], status, reason, next, owner, checkedAt: now, ...(note ? { note } : {}) });
  const campaignPath = input.campaign ? `/app/agents/prospector/campaigns/${input.campaign._id}` : "/app/agents/prospector";

  // The plan and the company's standing come first: without them nothing below applies.
  const workspace = workspaceState(company);
  if (!workspace.ok || company.suspendedAt || company.closingAt) {
    const reason = !workspace.ok ? workspace.reason : "The company's account is suspended, so Prospector does nothing until it is restored.";
    for (const area of AREAS) add(area, "unavailable", reason, "owner", !workspace.ok ? { label: "See plans", href: "/app/settings/billing" } : null);
    return { checkedAt: now, checks, can: { draft: false, find: false, import: false, verify: false, send: false, book: false }, works: reason };
  }

  // ── Discovery ──
  const views = await providerViews(ctx, company._id, settings?.sources ?? null);
  const area = hasCoverageConfig(coverageConfig(businessSettingsOf(company)));
  const finders = sourcesFor(views, "discovery");
  const discoveryViews = views.filter((v) => v.capabilities.includes("discovery"));
  if (!area) add("discovery", "needs_setup", "Set your service area first. Prospector only looks for businesses inside it.", "manager", { label: "Set your service area", href: withReturn("/app/settings/business", input.back) });
  else if (finders.length) add("discovery", "ready", `Prospector searches ${finders.map((v) => v.name).join(" and ")} for businesses in your service area. Finding businesses costs no credits.`, "nobody");
  else if (discoveryViews.every((v) => !v.enabled)) add("discovery", "needs_setup", "Every data source is turned off in Adjust strategy.", "owner", { label: "Turn a source on", href: withReturn("/app/agents/prospector/strategy", input.back) });
  else if (discoveryViews.some((v) => v.enabled && (v.state === "temporarily_unavailable" || v.state === "quota_exhausted"))) add("discovery", "limited", "Selestial's data source isn't answering right now. Prospector tries again within six hours; you can import your own list meanwhile.", "selestial", { label: "Import my list", href: `${campaignPath}?step=who&source=upload` });
  else add("discovery", "waiting_on_selestial", "Finding businesses automatically is waiting for Selestial's data provider approval. You can import your own list today.", "selestial", { label: "Import my list", href: `${campaignPath}?step=who&source=upload` });

  // ── Verification ──
  const card = activeRateCard();
  const verifyPrice = card ? priceOf(card, "prospector_email_verification", 1) : null;
  const verifiers = sourcesFor(views, "verification");
  const spend = settings ? await spendOf(ctx, company, settings.limits.monthlyCreditCap, now) : null;
  if (!verifiers.length) add("verification", "waiting_on_selestial", "Email verification is waiting for Selestial's verification provider. Prospector never writes to an address it couldn't verify, and a list you upload isn't proof of verification.", "selestial");
  else if (verifyPrice === null) add("verification", "waiting_on_selestial", "Paid verification isn't switched on yet: Selestial is still approving its price. Nothing is charged meanwhile.", "selestial");
  else if (spend && spend.remaining < verifyPrice) add("verification", "needs_setup", `This month's Prospector limit of ${spend.cap.toLocaleString()} credits is used up, so no more addresses are checked until next month or until the Owner raises it.`, "owner", { label: "Raise the monthly limit", href: withReturn("/app/agents/prospector/strategy", input.back) });
  else add("verification", "ready", `Every address is checked with ${verifiers.map((v) => v.name).join(" and ")} before anything is written to it, at ${verifyPrice} credit${verifyPrice === 1 ? "" : "s"} each.`, "nobody");
  const verifyOk = checks.at(-1)!.status === "ready";

  // ── Drafting ──
  const identity = Boolean(settings?.senderName?.trim() && (settings?.postalAddress?.trim().length ?? 0) >= 10);
  let commercial = 0;
  for (const id of settings?.serviceIds ?? []) {
    const row = await ctx.db.get(id);
    if (row && row.companyId === company._id && row.status === "active" && (COMMERCIAL_CATEGORIES as readonly string[]).includes(row.category)) commercial += 1;
  }
  const aiPrice = card ? priceOf(card, "prospector_message_draft", 1) : null;
  const aiNote = aiPrice === null ? "Emails are written by Prospector's rules from approved material. AI writing switches on once Selestial approves its price." : "AI writing is priced but not switched on in this build; emails are written by Prospector's rules.";
  if (!settings) add("drafting", "needs_setup", "Start a campaign to choose what Prospector may offer.", "manager", { label: "Start outreach", href: "/app/agents/prospector" });
  else if (!identity) add("drafting", "needs_setup", "Add your business name and a postal address. Every prospecting email must carry them.", "owner", { label: "Add them", href: withReturn("/app/agents/prospector/strategy", input.back) });
  else if (!commercial) add("drafting", "needs_setup", "Choose at least one published commercial service Prospector may offer. Nothing else is ever offered.", "manager", { label: "Choose services", href: withReturn("/app/agents/prospector/strategy", input.back) });
  else add("drafting", "ready", `Emails offer your ${commercial} published commercial service${commercial === 1 ? "" : "s"} and use one researched fact when there is one.`, "nobody", null, aiNote);

  // ── Sending ──
  const { connection: mailbox, shared, other } = await offeredMailboxOf(ctx, company._id);
  const view = mailboxView(mailbox);
  const authority = await authorityFor(ctx, company._id, "prospector.send_outreach", now);
  const outreach = settings ? outreachState(company, settings, now) : ({ ok: true } as const);
  if (company.pausedAgents.includes("prospector")) add("sending", "paused", "Prospector is paused. Nothing is researched or sent until the Owner resumes it.", "owner", { label: "Resume Prospector", href: "/app/agents/prospector" });
  else if (company.messagingPause) add("sending", "paused", "Messaging is paused by the Owner, so no email goes until it resumes.", "owner", { label: "Messaging settings", href: "/app/settings/messaging" });
  else if (!outreach.ok && outreach.code === "outreach_paused") add("sending", "paused", outreach.reason, "manager", { label: "Resume outreach", href: campaignPath });
  else if (view.state === "none" && other) add("sending", "needs_setup", otherInboxWords(other), "owner", { label: other.canSend ? "Turn on Outreach" : "Reconnect Gmail", href: withReturn("/app/settings/integrations?tool=gmail", input.back) });
  else if (view.state === "none") add("sending", "needs_setup", "Connect the Gmail account outreach should come from and give it the Outreach purpose. Prospector never sends from a shared Selestial address.", "owner", { label: "Connect your Gmail", href: withReturn("/app/settings/integrations?tool=gmail", input.back) });
  else if (view.state === "not_supported") add("sending", "unavailable", `${view.address} is a Microsoft 365 mailbox, and sending from Microsoft 365 isn't available yet. Connect a Gmail account for outreach.`, "owner", { label: "Connect a Gmail account", href: withReturn("/app/settings/integrations?tool=gmail", input.back) });
  else if (view.state === "needs_reconnect") add("sending", "needs_setup", `${view.address} needs reconnecting before anything is sent.`, "owner", { label: "Reconnect the mailbox", href: withReturn("/app/settings/integrations?tool=gmail", input.back) });
  else if (authority.kind === "level" && authority.level === "off") add("sending", "needs_setup", "First emails are turned off in Agent Controls.", "owner", { label: "Open Agent Controls", href: withReturn("/app/settings/agents", input.back) });
  else if (authority.kind === "paused") add("sending", "paused", "Prospector is paused in Agent Controls.", "owner", { label: "Open Agent Controls", href: "/app/settings/agents" });
  else if (authority.kind === "unavailable") add("sending", "unavailable", authority.why, "selestial");
  else if (!verifyOk) add("sending", "waiting_on_selestial", `Emails go from ${view.address} once addresses can be verified. Sending is waiting for Selestial's email verification.`, "selestial");
  else if (shared) add("sending", "ready", `Emails go from ${view.address}, the Gmail you already connected. Approving a campaign lets Prospector send from it, within your daily limit and sending hours, and every email is checked again just before it goes.`, "nobody");
  else add("sending", "ready", `Emails go from ${view.address}, within your daily limit and sending hours, and every one is checked again just before it goes.`, "nobody");
  const sendingNote = "Whether Google has finished reviewing Selestial's permission to send from Gmail isn't something this screen can confirm. Until it has, Google may show a warning when you connect and may limit volume.";
  if (view.state === "connected") checks.at(-1)!.note = sendingNote;

  // ── Replies ──
  if (replyAddressFor("0".repeat(32))) add("replies", "ready", "Replies come back to a private reply address Prospector reads, so it stops follow-ups and hands interest to Sales.", "nobody");
  else add("replies", "limited", "Replies land in your outreach mailbox. Prospector can read them there only once Google approves mailbox reading, which isn't confirmed; until then, check the mailbox yourself.", "selestial");

  // ── Destination ──
  const linksReady = salesLinksConfigured() && linkOrigin() !== null;
  const schedule = await scheduleReadiness(ctx, company);
  if (!input.campaign) add("destination", "unknown", "Chosen in a campaign's setup: a walkthrough, a quote request, or both.", "manager");
  else if (!linksReady) add("destination", "waiting_on_selestial", "Customer links aren't switched on for this deployment yet, so emails can't carry a working link.", "selestial");
  else if (input.campaign.ask !== "quote" && !schedule.ok) add("destination", "limited", `${schedule.why} Recipients can still ask for one, and Sales follows up.`, "manager", { label: "Set up walkthroughs", href: "/app/agents/prospector/strategy?part=hours" });
  else add("destination", "ready", input.campaign.ask === "quote" ? "The link opens a short quote request on your page. Sales follows up." : input.campaign.ask === "walkthrough" ? "The link opens your walkthrough times. A chosen time is saved on Calendar for Sales." : "The links open your walkthrough times and a short quote request. Both go to Sales.", "nobody");

  const status = (a: Area) => checks.find((c) => c.area === a)!.status;
  const can = {
    draft: true,
    find: status("discovery") === "ready",
    import: true,
    verify: verifyOk,
    send: status("sending") === "ready",
    book: linksReady && schedule.ok,
  };
  const parts = ["You can import companies and review matches."];
  if (can.find) parts[0] = "You can find businesses, import a list and review matches.";
  const sending = checks.find((c) => c.area === "sending")!;
  if (!can.send) parts.push(sending.status === "waiting_on_selestial" ? `Sending is waiting for Selestial's ${verifyOk ? "setup" : "email verification provider"}.` : sending.reason);
  return { checkedAt: now, checks, can, works: parts.join(" ") };
}
