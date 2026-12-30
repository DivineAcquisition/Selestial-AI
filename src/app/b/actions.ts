"use server";

import { createHmac } from "node:crypto";

import { ConvexHttpClient } from "convex/browser";
import { ConvexError } from "convex/values";
import { headers } from "next/headers";

import { failureKind } from "@/lib/app/request-error";
import { serverBackendUrl } from "@/lib/app/server-backend";
import { VERIFY_MESSAGE } from "@/lib/turnstile/gate";
import { checkTurnstile, recordTurnstile } from "@/lib/turnstile/server";

import { api } from "../../../convex/_generated/api";
import { steady } from "../../../convex/agents/runtime/steady";
import { WATCHED_KINDS } from "../../../convex/lib/failures";

/**
 * The two booking steps that go through Selestial's own server: starting a session and signing the
 * agreement. The server adds a keyed hash of the visitor's network address (never the address) for rate
 * limits and signing evidence, and the secret it shares with Convex. Nothing else passes through here.
 */
function client(): { client: ConvexHttpClient; secret: string } | null {
  // Never the live backend from a preview (src/lib/app/server-backend.ts).
  const url = serverBackendUrl();
  const secret = process.env.PUBLIC_FORM_SECRET?.trim();
  if (!url || !secret) return null;
  return { client: new ConvexHttpClient(url), secret };
}

async function visitor(secret: string): Promise<{ key: string; userAgent: string }> {
  const list = await headers();
  const address = list.get("x-forwarded-for")?.split(",")[0]?.trim() || list.get("x-real-ip")?.trim() || "unknown";
  return { key: createHmac("sha256", secret).update(`booking:${address}`).digest("hex").slice(0, 40), userAgent: (list.get("user-agent") ?? "").slice(0, 300) };
}

/**
 * A send that failed on Selestial's side is told to staff: which form and which kind of failure, never the visitor, the
 * company or what was typed (convex/clientFailures.ts reportPublicForm). Only this server can send it, a refusal is
 * never sent, and it can't fail or slow the answer the visitor gets by more than a moment.
 */
async function noteFailure(c: { client: ConvexHttpClient; secret: string }, form: "booking" | "booking_agreement" | "texts", error: unknown): Promise<void> {
  const kind = failureKind(error);
  if (!WATCHED_KINDS.has(kind)) return;
  await Promise.race([c.client.mutation(api.clientFailures.reportPublicForm, { secret: c.secret, form, kind }).then(() => undefined, () => undefined), new Promise<void>((resolve) => setTimeout(resolve, 1500))]);
}

function why(error: unknown): string {
  if (error instanceof ConvexError) {
    const data = error.data as { message?: unknown } | undefined;
    if (data && typeof data.message === "string") return data.message;
  }
  return "That didn't go through. Please try again.";
}

/** Before each further try when the database turned one away for a moment, with nothing kept. Together about four seconds: the visitor is waiting. */
const AGAIN_MS = [250, 700, 1_500, 2_000];

export type Attribution = { source: string; medium: string; campaign: string; referrer: string; landing: string; content?: string; clickKind?: "gclid" | "gbraid" | "wbraid" | "fbclid"; platformId?: string };

/** What a link to the page named. Only these words are ever read from an address, and the server checks each one. */
export type Wanted = { service?: string; size?: string; every?: string; ref?: string };

export async function startBooking(input: { handle: string; slug: string; postalCode: string; attribution: Attribution; wanted?: Wanted }): Promise<{ ok: true; token: string } | { ok: false; why: string }> {
  const c = client();
  if (!c) return { ok: false, why: "Online booking isn't available right now. Please contact the company." };
  try {
    const { key } = await visitor(c.secret);
    const asked = { secret: c.secret, handle: input.handle, slug: input.slug, postalCode: input.postalCode, attribution: input.attribution, visitorKey: key, ...(input.wanted ? { wanted: input.wanted } : {}) };
    const result = await steady(() => c.client.mutation(api.bookingPublic.start, asked, { skipQueue: true }), AGAIN_MS);
    if ("refused" in result) return { ok: false, why: result.refused as string };
    return { ok: true, token: result.token };
  } catch (error) {
    await noteFailure(c, "booking", error);
    return { ok: false, why: why(error) };
  }
}

/** A visitor with a booking already open came back through a campaign link. Nothing waits for it, and it never fails their booking. */
export async function noteBookingReturn(input: { token: string; attribution: Attribution }): Promise<void> {
  const c = client();
  if (!c) return;
  const { key } = await visitor(c.secret);
  await c.client.mutation(api.bookingPublic.returned, { secret: c.secret, token: input.token, attribution: input.attribution, visitorKey: key }).catch(() => undefined);
}

export async function signBookingAgreement(input: { token: string; signerName: string; drawn?: string; contentHash: string }): Promise<{ ok: true } | { ok: false; why: string }> {
  const c = client();
  if (!c) return { ok: false, why: "Signing isn't available right now. Please contact the company." };
  try {
    const { key, userAgent } = await visitor(c.secret);
    const signed = { secret: c.secret, token: input.token, signerName: input.signerName, drawn: input.drawn, contentHash: input.contentHash, visitorKey: key, userAgent };
    const result = await steady(() => c.client.mutation(api.bookingPublic.sign, signed, { skipQueue: true }), AGAIN_MS);
    if ("refused" in result) return { ok: false, why: result.refused as string };
    return { ok: true };
  } catch (error) {
    await noteFailure(c, "booking_agreement", error);
    return { ok: false, why: why(error) };
  }
}

export async function unsubscribeFromBookingEmail(input: { token: string }): Promise<{ ok: true } | { ok: false; why: string }> {
  const c = client();
  if (!c) return { ok: false, why: "This isn't available right now. Please contact the company directly." };
  try {
    await c.client.mutation(api.bookingPublic.unsubscribe, { secret: c.secret, token: input.token.slice(0, 200) });
    return { ok: true };
  } catch (error) {
    return { ok: false, why: why(error) };
  }
}

/**
 * Someone agrees to a company's texts on its sign-up page. The page version they saw is sent with it, so
 * the permission is recorded against exactly that wording.
 *
 * Turnstile, when this form takes part (src/lib/turnstile/config.ts), is checked first: a refused check records no
 * permission. A passed one says a person is likely there, never that the number is theirs. STOP and HELP are the
 * texting side's own and never come through here.
 */
export async function signUpForTexts(input: { handle: string; version: number; name: string; phone: string; texts: boolean; marketing: boolean; verification?: string }): Promise<{ ok: true; words: string } | { ok: false; why: string }> {
  const gate = await checkTurnstile("texts", input.verification);
  if (!gate.proceed) {
    recordTurnstile("texts", gate, "not_submitted");
    return { ok: false, why: gate.message ?? VERIFY_MESSAGE };
  }
  const c = client();
  if (!c) {
    recordTurnstile("texts", gate, "not_saved");
    return { ok: false, why: "Sign-up isn't available right now. Please contact the business directly." };
  }
  try {
    const { key } = await visitor(c.secret);
    const agreed = { secret: c.secret, handle: input.handle.slice(0, 60), version: input.version, name: input.name.slice(0, 120), phone: input.phone.slice(0, 40), texts: input.texts === true, marketing: input.marketing === true, visitorKey: key };
    const result = await steady(() => c.client.mutation(api.textingPublic.signup, agreed, { skipQueue: true }), AGAIN_MS);
    recordTurnstile("texts", gate, "refused" in result ? "invalid" : "saved");
    if ("refused" in result) return { ok: false, why: result.refused };
    return { ok: true, words: result.words };
  } catch (error) {
    await noteFailure(c, "texts", error);
    recordTurnstile("texts", gate, "not_saved");
    return { ok: false, why: why(error) };
  }
}

/**
 * The last step runs from the visitor's own link, straight to the backend. When it fails on Selestial's side the page says so
 * here, with its link and the kind of failure and nothing else. A link that opens nothing records nothing.
 */
export async function noteBookingFailure(input: { token: string; kind: string }): Promise<void> {
  const c = client();
  if (!c || typeof input.token !== "string" || typeof input.kind !== "string") return;
  await c.client.mutation(api.clientFailures.reportPublicForm, { secret: c.secret, form: "booking_send", kind: input.kind.slice(0, 20), token: input.token.slice(0, 200) }).catch(() => undefined);
}
