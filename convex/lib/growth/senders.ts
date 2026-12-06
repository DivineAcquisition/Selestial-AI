/**
 * Selestial's acquisition sender identity (docs/growth/00-architecture.md, "Sender identity"). Explicit and separate:
 * Growth never texts from the sign-in code or notice numbers (they take no replies) and never from a company's
 * number, and its email goes from its own configured address, with replies routed back to the Growth thread.
 *
 * Deployment settings (server-side only; never returned to a client):
 *   GROWTH_EMAIL_FROM        e.g. malik@grow.selestial.io (must be on a domain verified with the mail provider)
 *   GROWTH_REPLY_DOMAIN      e.g. reply.selestial.io: replies to g-<threadKey>@ this domain reach the Growth inbox
 *   GROWTH_SMS_FROM          a Telnyx number in +E.164 form, on its own messaging profile, verified for A2P/toll-free
 *   GROWTH_SMS_PROFILE_ID    that number's Telnyx messaging profile id
 *
 * Until a sender is set, messages wait with that reason in words. They are never sent from another identity.
 */
import { addressOf, displayName, isVerifiedFrom } from "../email/senders";
import { platformNumbers } from "../platform/senders";

const E164 = /^\+[1-9]\d{9,14}$/;
const MOCK_FROM = "growth@mail.selestial.test";
const MOCK_REPLY_DOMAIN = "reply.selestial.test";

function env(name: string) {
  return process.env[name]?.trim() || undefined;
}
const mockEmail = () => env("EMAIL_PROVIDER")?.toLowerCase() === "mock";
const mockSms = () => env("MESSAGING_PROVIDER")?.toLowerCase() === "mock";

export type GrowthEmailSender = { ok: true; from: string; replyDomain: string | null } | { ok: false; words: string };
export type GrowthSmsSender = { ok: true; from: string; messagingProfileId: string } | { ok: false; words: string };

export function growthEmailSender(senderName: string): GrowthEmailSender {
  const address = addressOf(env("GROWTH_EMAIL_FROM")) ?? (mockEmail() ? MOCK_FROM : null);
  if (!address) return { ok: false, words: "Growth's sending address (GROWTH_EMAIL_FROM) isn't set up yet, so email waits." };
  const name = displayName(senderName) || "Selestial";
  const from = `"${name}" <${address}>`;
  if (!mockEmail() && !isVerifiedFrom(from)) return { ok: false, words: "Growth's sending address isn't on a verified sending domain." };
  return { ok: true, from, replyDomain: replyDomain() };
}

export function replyDomain(): string | null {
  const domain = env("GROWTH_REPLY_DOMAIN")?.toLowerCase() ?? (mockEmail() ? MOCK_REPLY_DOMAIN : null);
  return domain && /^([a-z0-9-]+\.)+[a-z]{2,}$/.test(domain) ? domain : null;
}

/** The reply address for a thread, or null when replies can't be routed (then email waits rather than going unanswerable). */
export function replyAddress(replyKey: string | undefined): string | null {
  const domain = replyDomain();
  return domain && replyKey ? `g-${replyKey}@${domain}` : null;
}

/** The thread key in a Growth reply address among the recipients, if any. */
export function replyKeyIn(recipients: readonly string[]): string | null {
  const domain = replyDomain();
  if (!domain) return null;
  for (const recipient of recipients) {
    const address = addressOf(recipient);
    const match = address?.match(/^g-([0-9a-f]{32})@(.+)$/);
    if (match && match[2] === domain) return match[1];
  }
  return null;
}

export function growthSmsSender(): GrowthSmsSender {
  const from = env("GROWTH_SMS_FROM") ?? "";
  const messagingProfileId = env("GROWTH_SMS_PROFILE_ID") ?? "";
  if (!from && mockSms()) return { ok: true, from: "+15550109000", messagingProfileId: "mock-growth" };
  if (!E164.test(from) || !messagingProfileId) return { ok: false, words: "Growth's texting number (GROWTH_SMS_FROM and GROWTH_SMS_PROFILE_ID) isn't set up yet, so texts wait." };
  if (platformNumbers().includes(from)) return { ok: false, words: "Growth's texting number is one of Selestial's no-reply numbers. Use a separate number for acquisition." };
  return { ok: true, from, messagingProfileId };
}

/** The number a text to Growth arrives at, or null. */
export function growthNumber(): string | null {
  const sender = growthSmsSender();
  return sender.ok ? sender.from : null;
}

/** For settings: what is configured, in words, never the values of secrets. */
export function senderStatus(senderName: string) {
  const email = growthEmailSender(senderName);
  const sms = growthSmsSender();
  return {
    email: email.ok ? { ready: true, from: email.from, replies: email.replyDomain ? "Replies come back to the Growth inbox" : "Replies can't be routed: GROWTH_REPLY_DOMAIN isn't set" } : { ready: false, words: email.words },
    sms: sms.ok ? { ready: true, from: sms.from } : { ready: false, words: sms.words },
    mock: { email: mockEmail(), sms: mockSms() },
  };
}

export { E164 };
