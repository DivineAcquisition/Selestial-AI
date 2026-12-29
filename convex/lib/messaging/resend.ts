/**
 * Resend's webhook: delivery reports, bounces and complaints for email sent through the shared email
 * door (convex/lib/email/provider.ts). Route: convex/http.ts. Needs RESEND_WEBHOOK_SECRET.
 *
 * NOT VERIFIED against Resend itself in this build. The signing scheme and event shape follow Resend's
 * public documentation as understood when this was written.
 */

// ── The webhook: delivery reports, bounces and complaints ───────────────────────────────────────

const encoder = new TextEncoder();

function base64ToBytes(value: string): Uint8Array<ArrayBuffer> {
  const binary = atob(value);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Checks a webhook's signature (Resend signs with Svix: HMAC-SHA256 over "<id>.<timestamp>.<body>" with
 * the secret after its "whsec_" prefix). Refuses one older or newer than five minutes, so a captured
 * request cannot be replayed later.
 */
export async function verifyWebhook(input: { secret: string; id: string | null; timestamp: string | null; signature: string | null; body: string; now: number }): Promise<boolean> {
  const { id, timestamp, signature } = input;
  if (!id || !timestamp || !signature || !input.secret.startsWith("whsec_")) return false;
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds) || Math.abs(input.now / 1000 - seconds) > 300) return false;
  const key = await crypto.subtle.importKey("raw", base64ToBytes(input.secret.slice("whsec_".length)), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = bytesToBase64(new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(`${id}.${timestamp}.${input.body}`))));
  return signature.split(" ").some((part) => {
    const [version, value] = part.split(",");
    return version === "v1" && value !== undefined && same(value, expected);
  });
}

export type WebhookOutcome = { providerMessageId: string; outcome: "delivered" | "failed" | "bounced" | "complained" | "suppressed" | "delayed" } | null;

const OUTCOMES: Record<string, NonNullable<WebhookOutcome>["outcome"]> = {
  "email.delivered": "delivered",
  "email.bounced": "bounced",
  // The person marked it as spam. Kept apart from a bounce: the address works; they don't want this mail.
  "email.complained": "complained",
  "email.failed": "failed",
  // Resend refused to send because the address is on its own suppression list.
  "email.suppressed": "suppressed",
  "email.delivery_delayed": "delayed",
};

/** What a Resend event means for a message, or null for one that changes nothing (sent, opened, clicked). */
export function webhookOutcome(body: string): WebhookOutcome {
  let event: { type?: unknown; data?: { email_id?: unknown } };
  try {
    event = JSON.parse(body);
  } catch {
    return null;
  }
  const id = event.data?.email_id;
  if (typeof id !== "string" || !id) return null;
  const outcome = typeof event.type === "string" ? OUTCOMES[event.type] : undefined;
  return outcome ? { providerMessageId: id, outcome } : null;
}

/**
 * The email a click was in, or null for any other event. Resend reports clicks only for a domain with click tracking turned
 * on. The address opened, the reader's IP and their browser are in the event too: none of them is read.
 */
export function clickedEmailId(body: string): string | null {
  try {
    const event = JSON.parse(body) as { type?: unknown; data?: { email_id?: unknown } };
    const id = event.data?.email_id;
    return event.type === "email.clicked" && typeof id === "string" && id ? id : null;
  } catch {
    return null;
  }
}

/** The id of an email that arrived at the receiving domain, from the service's notice, or null for any other event. The notice carries no body. */
export function receivedEmailId(body: string): string | null {
  try {
    const event = JSON.parse(body) as { type?: unknown; data?: { email_id?: unknown } };
    const id = event.data?.email_id;
    return event.type === "email.received" && typeof id === "string" && /^[A-Za-z0-9-]{8,64}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

const noticeStrings = (value: unknown, max = 30): string[] => (Array.isArray(value) ? value.filter((row): row is string => typeof row === "string").slice(0, max).map((row) => row.slice(0, 320)) : []);

/** What the service's `email.received` notice carries (no body). */
export function receivedNotice(body: string): { emailId: string; from: string; to: string[]; cc: string[]; subject: string; messageId?: string; attachments: { id: string; filename: string; contentType: string }[] } | null {
  try {
    const event = JSON.parse(body) as { type?: unknown; data?: Record<string, unknown> };
    const data = event.data ?? {};
    const id = data.email_id;
    if (event.type !== "email.received" || typeof id !== "string" || !/^[A-Za-z0-9-]{8,64}$/.test(id)) return null;
    const attachments = (Array.isArray(data.attachments) ? data.attachments : [])
      .slice(0, 30)
      .map((row) => row as Record<string, unknown>)
      .filter((row) => typeof row.id === "string")
      .map((row) => ({ id: String(row.id).slice(0, 80), filename: String(row.filename ?? "attachment").slice(0, 200), contentType: String(row.content_type ?? "application/octet-stream").slice(0, 100) }));
    return { emailId: id, from: typeof data.from === "string" ? data.from.slice(0, 320) : "", to: [...noticeStrings(data.to), ...noticeStrings(data.received_for)], cc: noticeStrings(data.cc), subject: typeof data.subject === "string" ? data.subject.slice(0, 300) : "", ...(typeof data.message_id === "string" ? { messageId: data.message_id.slice(0, 300) } : {}), attachments };
  } catch {
    return null;
  }
}
