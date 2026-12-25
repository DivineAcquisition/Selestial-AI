/**
 * The one door every outbound email goes through. Applicant email is sent from a Selestial sending
 * address with the company's name on it and the company's hiring inbox as Reply-To. The real provider is
 * the shared one in convex/lib/email/provider.ts. The mock answers from the address alone, so a test can
 * ask for a delivered message, a bounce, a provider that fails and recovers, or a send that dies half way.
 */
import { emailProvider as sharedEmailProvider } from "../email/provider";
import type { SendResult } from "./provider";
import { blocksExternal, DEMO_NOT_SENT, isPresenterDemo } from "../presenter/identity";

export type EmailInput = {
  to: string;
  /** Copied (CC), for mail a Selestial person should see go out. Each address is checked like `to`. */
  cc?: string[];
  fromName: string;
  replyTo: string;
  subject: string;
  text: string;
  idempotencyKey: string;
  attempt: number;
  /** A whole From from the sender registry (convex/lib/email/senders.ts). Without it, the old name-on-address From. */
  from?: string;
  /** The designed HTML. Without it, the text as simple HTML. */
  html?: string;
  /** List-Unsubscribe and the like, checked by the shared provider. */
  headers?: Record<string, string>;
  /** The company's own domain, verified in Selestial's records when the message was claimed (convex/lib/email/managed.ts). */
  verifiedCustomDomain?: string;
};

export type EmailResult = SendResult | { ok: false; retryable: false; problem: string; bounced: true };

export interface EmailProvider {
  name: string;
  send(input: EmailInput): Promise<EmailResult>;
}

/** What the mock was asked to send, newest last. For tests only. */
export const mockEmails: (EmailInput & { result: "accepted" | "failed" | "bounced" | "threw" })[] = [];

/**
 * Test addresses, by the part before the @:
 * bounce… the address rejects it. flaky… fails twice, then goes. crash… the send dies with no answer.
 * slow… accepted, but no delivery report ever comes. Anything else is accepted and delivered.
 */
export const mockEmailProvider: EmailProvider = {
  name: "mock-email",
  async send(input) {
    const local = input.to.slice(0, input.to.indexOf("@"));
    if (local.startsWith("crash")) {
      mockEmails.push({ ...input, result: "threw" });
      throw new Error("mock: connection lost");
    }
    if (local.startsWith("bounce")) {
      mockEmails.push({ ...input, result: "bounced" });
      return { ok: false, retryable: false, problem: "The address rejected the message.", bounced: true };
    }
    if (local.startsWith("flaky") && input.attempt < 3) {
      mockEmails.push({ ...input, result: "failed" });
      return { ok: false, retryable: true, problem: "The email service did not answer." };
    }
    mockEmails.push({ ...input, result: "accepted" });
    return { ok: true, providerMessageId: `mock-email-${input.idempotencyKey}`, delivered: !local.startsWith("slow") };
  },
};

/** The presenter demo's email door: never sends (see messagingProvider's presenterProvider). */
const presenterEmailProvider: EmailProvider = {
  name: "presenter-demo",
  async send() {
    return { ok: false, retryable: false, problem: DEMO_NOT_SENT };
  },
};

/** Selestial's notices to members, as the mock sent them: kept apart from mail to customers and applicants. */
export const mockNotices: (EmailInput & { result: "accepted" | "failed" | "bounced" | "threw" })[] = [];

/** The test double for notices: the same answers as the email mock, recorded in `mockNotices`. */
const mockNoticeProvider: EmailProvider = {
  name: "mock-email",
  async send(input) {
    const before = mockEmails.length;
    try {
      return await mockEmailProvider.send(input);
    } finally {
      // Moved, not copied: a test about a customer's mail never sees a member's notice.
      mockNotices.push(...mockEmails.splice(before));
    }
  },
};

/** The provider Selestial's notices to members go through: the shared one, or the notice mock in tests. */
export function noticeEmailProvider(): EmailProvider | null {
  if (blocksExternal()) return emailProvider();
  return process.env.EMAIL_PROVIDER?.trim().toLowerCase() === "mock" ? mockNoticeProvider : emailProvider();
}

/** An applicant email's text as simple HTML: the company is the sender, so it carries no Selestial branding. */
export function plainHtml(text: string): string {
  const escape = (value: string) => value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const paragraphs = text.split(/\n{2,}/).map((block) => `<p style="margin:0 0 14px 0;">${escape(block).replace(/\n/g, "<br>")}</p>`);
  return `<!doctype html><html><body style="margin:0;padding:24px;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:24px;color:#211A35;">${paragraphs.join("")}</body></html>`;
}

/**
 * The provider applicant email uses. "mock" is the applicant test double above (it can bounce). Every
 * real provider is the one shared email door, convex/lib/email/provider.ts, the same Resend connection
 * that sends member invitations. Null means email is not connected, including Resend set up only half.
 */
export function emailProvider(): EmailProvider | null {
  // The presenter demo simulates email (convex/messaging.ts deliver hands it to the demo outbox); unsafe demo settings: none.
  if (isPresenterDemo()) return presenterEmailProvider;
  if (blocksExternal()) return null;
  const name = process.env.EMAIL_PROVIDER?.trim().toLowerCase();
  if (name === "mock") return mockEmailProvider;
  const shared = sharedEmailProvider();
  if (!shared) return null;
  return {
    name: shared.name,
    async send(input) {
      // Until a company connects its own mailbox, applicant email goes from RECRUITER_EMAIL_FROM (for example
      // noreply@mail.selestial.io) under the company's name, with replies to the company's hiring inbox.
      const fromAddress = process.env.RECRUITER_EMAIL_FROM?.trim().toLowerCase() || undefined;
      const result = await shared.send({
        to: input.to,
        ...(input.cc?.length ? { cc: input.cc } : {}),
        subject: input.subject,
        text: input.text,
        html: input.html ?? plainHtml(input.text),
        idempotencyKey: input.idempotencyKey,
        ...(input.from ? { from: input.from } : { fromName: input.fromName, fromAddress }),
        replyTo: input.replyTo || undefined,
        ...(input.headers && Object.keys(input.headers).length ? { headers: input.headers } : {}),
        ...(input.verifiedCustomDomain ? { verifiedCustomDomain: input.verifiedCustomDomain } : {}),
      });
      // The provider took it. Whether it arrived comes later, from the webhook (convex/http.ts).
      return result.ok ? { ok: true, providerMessageId: result.providerMessageId, delivered: false } : result;
    },
  };
}
