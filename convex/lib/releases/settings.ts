/**
 * Whether product news may be sent, and from where. It starts off. An email really goes only when all of these agree at the
 * moment it goes: an admin turned sending on in HQ, nothing is paused, the deployment says RELEASE_EMAILS=on, the news
 * address is set and verified, and unsubscribe links can be made. Anything missing makes it wait, with the reason in words.
 *
 * Deployment settings, on Convex (docs/foundation/08-configuration.md):
 *   RELEASE_EMAILS       "on" lets approved product news really go
 *   RELEASE_EMAIL_FROM   the news address (lib/email/senders.ts newsSender). No fallback.
 *   DOCS_ORIGIN          where the changelog is, the same value the site has
 *   UPDATES_ORIGIN       where the weekly updates page is, the same value the site has. Without it, links go to /updates
 *                        on the public site
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { emailProvider } from "../email/provider";
import { isVerifiedFrom, mockSending, newsSender, platformSender } from "../email/senders";
import { promotionalAddressProblem } from "../growth/address";
import { appOrigin } from "../invitations";
import { unsubscribeFromNews } from "../notify/unsubscribe";
import { CHANGELOG } from "../docs/changelog";
import type { Origins } from "./content";
import type { Reach } from "./schema";
import { DEFAULT_MONTHLY, DEFAULT_TIMEZONE, DEFAULT_WEEKLY } from "./schedule";

type Ctx = QueryCtx | MutationCtx;
export type ReleaseSettings = Omit<Doc<"releaseSettings">, "_id" | "_creationTime">;

const defaults = (): ReleaseSettings => ({ key: "main", sending: false, timezone: DEFAULT_TIMEZONE, weekly: { ...DEFAULT_WEEKLY }, monthly: { ...DEFAULT_MONTHLY }, history: CHANGELOG.map((entry) => entry.id), updatedAt: 0 });

const row = (ctx: Ctx) =>
  ctx.db
    .query("releaseSettings")
    .withIndex("by_key", (q) => q.eq("key", "main"))
    .first();

export async function releaseSettings(ctx: Ctx): Promise<ReleaseSettings> {
  return (await row(ctx)) ?? defaults();
}

/** The settings as a row. The first time, everything already in the changelog is noted as history, so no digest ever gathers it. */
export async function ensureSettings(ctx: MutationCtx): Promise<Doc<"releaseSettings">> {
  const found = await row(ctx);
  if (found) return found;
  const id = await ctx.db.insert("releaseSettings", { ...defaults(), updatedAt: Date.now() });
  return (await ctx.db.get(id))!;
}

const env = (name: string) => process.env[name]?.trim() || undefined;
const origin = (value: string | undefined) => (value && /^https?:\/\/[^\s/]+\/?$/.test(value) ? value.replace(/\/+$/, "") : null);

/** Selestial's own hosts, as this deployment knows them. Null until they are set: a link is never guessed. */
export function origins(): Origins | null {
  const site = origin(env("SITE_ORIGIN"));
  const docs = origin(env("DOCS_ORIGIN")) ?? site;
  const app = appOrigin();
  const updates = origin(env("UPDATES_ORIGIN"));
  return docs && app ? { docs, app, site: site ?? docs, ...(updates ? { updates } : {}) } : null;
}

export const deploymentAllows = () => env("RELEASE_EMAILS")?.toLowerCase() === "on";

export type Ready = { id: string; label: string; ok: boolean; words: string };

/** Everything that has to be in place before an admin can turn sending on. Names settings, never their values. */
export async function readiness(ctx: Ctx): Promise<Ready[]> {
  const provider = emailProvider();
  const sender = newsSender();
  const links = await unsubscribeFromNews("check");
  const address = await promotionalAddressProblem(ctx);
  const report = mockSending()
    ? true
    : (await ctx.db
        .query("providerReceipts")
        .withIndex("by_provider_event", (q) => q.eq("provider", "resend"))
        .first()) !== null;
  const secret = mockSending() || Boolean(env("RESEND_WEBHOOK_SECRET"));
  return [
    { id: "deployment", label: "This deployment", ok: deploymentAllows(), words: deploymentAllows() ? "RELEASE_EMAILS is on here." : "RELEASE_EMAILS isn’t “on” here, so nothing can go." },
    { id: "provider", label: "Email service", ok: provider !== null, words: provider ? "Connected." : "Email isn’t connected on this deployment." },
    { id: "sender", label: "News address", ok: sender.ok && isVerifiedFrom(sender.from), words: sender.ok ? `Set to ${sender.from}. Replies go to ${sender.replyTo}. The email service decides whether its domain is verified: check it there.` : sender.words },
    { id: "webhook", label: "Delivery reports", ok: secret && report, words: !secret ? "RESEND_WEBHOOK_SECRET isn’t set, so bounces and spam reports wouldn’t arrive." : report ? "At least one signed report has arrived from the email service." : "No signed report has ever arrived. Check the webhook at the email service." },
    { id: "unsubscribe", label: "Unsubscribe", ok: Boolean(links?.headers["List-Unsubscribe"]), words: links?.headers["List-Unsubscribe"] ? "A link and the mail program’s own button can be made for every email. Try both on the first real edition." : "Unsubscribe links can’t be made: ACTION_LINK_SECRET or CONVEX_SITE_URL is missing." },
    { id: "address", label: "Postal address", ok: address === null, words: address ?? "Confirmed, and the same in the trust record." },
    { id: "origins", label: "Links", ok: origins() !== null, words: origins() ? "The changelog and the app both have an address." : "DOCS_ORIGIN and APP_ORIGIN are needed on this deployment." },
  ];
}

/** Who an edition is from. News has an address of its own; a service notice comes from where every account notice does. */
export const senderFor = (reach: Reach | undefined) => (reach === "affected" ? platformSender() : newsSender());

/** Whether an approved email may go this second. Asked again for every address. */
export async function sendingOpen(ctx: Ctx, settings?: ReleaseSettings, reach?: Reach): Promise<{ ok: true } | { ok: false; words: string }> {
  const now = settings ?? (await releaseSettings(ctx));
  if (now.paused) return { ok: false, words: `Every update email is paused: ${now.paused.reason}` };
  if (!now.sending) return { ok: false, words: "Sending is off in Release notes settings." };
  if (!deploymentAllows()) return { ok: false, words: "RELEASE_EMAILS isn’t “on” for this deployment." };
  if (!emailProvider()) return { ok: false, words: "Email isn’t connected on this deployment." };
  const sender = senderFor(reach);
  if (!sender.ok) return { ok: false, words: sender.words };
  if (!origins()) return { ok: false, words: "The changelog’s address isn’t set on this deployment." };
  return { ok: true };
}
