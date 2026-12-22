"use server";

/**
 * The demo confirmation page's writes (convex/demoBookings.ts). They run on Selestial's web server, which
 * holds PUBLIC_FORM_SECRET and passes only a hash of the visitor's network address for rate limits. None of
 * them is trusted to prove a booking: Cal.com's signed webhook does that.
 */
import { createHash } from "node:crypto";

import { ConvexHttpClient } from "convex/browser";
import { headers } from "next/headers";

import { serverBackendUrl } from "@/lib/app/server-backend";
import { journeyFromRequest } from "@/lib/attribution/request";
import { AUTH, withNext } from "@/lib/auth/routes";
import { hostMap, hrefFor } from "@/lib/hosts";

import { api } from "../../../../convex/_generated/api";
import type { DemoFocus } from "../../../../convex/lib/demo/booking";

async function visitorKey(): Promise<string> {
  const list = await headers();
  const address = list.get("x-forwarded-for")?.split(",")[0]?.trim() || list.get("x-real-ip")?.trim() || "unknown";
  return createHash("sha256").update(address).digest("hex").slice(0, 32);
}

function client(): { client: ConvexHttpClient; secret: string } | null {
  // Never the live backend from a preview (src/lib/app/server-backend.ts).
  const url = serverBackendUrl();
  const secret = process.env.PUBLIC_FORM_SECRET?.trim();
  return url && secret ? { client: new ConvexHttpClient(url), secret } : null;
}

async function within<T>(work: Promise<T>, ms = 8000): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("timed out")), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * What this request carries about the visitor (src/lib/attribution/request.ts): campaign visits, the cookie choice,
 * Meta's browser cookies under an advertising "yes", and the user agent. Read from the request itself, so the
 * booking can be counted on the server even if the visitor closes the page at once.
 */
async function requestJourney(search?: string) {
  const list = await headers();
  return journeyFromRequest({ cookieHeader: list.get("cookie"), gpc: list.get("sec-gpc") === "1", userAgent: list.get("user-agent"), search, now: Date.now() });
}

const plain = (value: string | undefined) => (value && /^[\w.-]{1,80}$/.test(value) ? value : undefined);

/** The calendar reported a booking: a confirmation link key for it. The booking itself is confirmed by Cal.com's webhook. */
export async function confirmBooking(uid: string, attribution: { source?: string; medium?: string; campaign?: string }, search?: string): Promise<{ status: "ok"; key: string } | { status: "failed" }> {
  const backend = client();
  if (!backend) return { status: "failed" };
  try {
    const result = await within(backend.client.mutation(api.demoBookings.confirm, { secret: backend.secret, uid: String(uid).slice(0, 120), visitorKey: await visitorKey(), attribution: { source: plain(attribution.source), medium: plain(attribution.medium), campaign: plain(attribution.campaign) }, journey: await requestJourney(search) }));
    return result.status === "ok" ? result : { status: "failed" };
  } catch {
    return { status: "failed" };
  }
}

/** The visitor made or changed their cookie choice on the confirmation page: the booking gets the choice as it stands now. */
export async function noteBookingConsent(key: string): Promise<{ status: "ok" } | { status: "failed" }> {
  const backend = client();
  if (!backend) return { status: "failed" };
  try {
    const result = await within(backend.client.mutation(api.demoBookings.noteConsent, { secret: backend.secret, key: String(key).slice(0, 80), visitorKey: await visitorKey(), journey: await requestJourney() }));
    return result.status === "ok" ? { status: "ok" } : { status: "failed" };
  } catch {
    return { status: "failed" };
  }
}

export async function saveFocus(key: string, focus: DemoFocus): Promise<{ status: "saved" } | { status: "failed" }> {
  const backend = client();
  if (!backend) return { status: "failed" };
  try {
    const result = await within(backend.client.mutation(api.demoBookings.saveFocus, { secret: backend.secret, key: String(key).slice(0, 80), focus, visitorKey: await visitorKey() }));
    return result.status === "saved" ? { status: "saved" } : { status: "failed" };
  } catch {
    return { status: "failed" };
  }
}

/** The optional box for appointment texts. The number is checked against the booking on the backend and is never logged or kept here. */
export async function chooseTexts(key: string, agreed: boolean, phone: string): Promise<{ status: "on" | "off" | "different_number" | "failed" }> {
  const backend = client();
  if (!backend) return { status: "failed" };
  try {
    const result = await within(backend.client.mutation(api.demoTexts.choose, { secret: backend.secret, key: String(key).slice(0, 80), agreed: agreed === true, ...(agreed ? { phone: String(phone).slice(0, 40) } : {}), visitorKey: await visitorKey() }));
    return { status: result.status === "invalid" || result.status === "limited" ? "failed" : result.status };
  } catch {
    return { status: "failed" };
  }
}

/**
 * "Start Recruiter for $39": a short-lived handoff key for this booking, and where to go with it: account
 * creation or sign-in, then /app/recruiter-start, which links the booking and checks everything on the server.
 */
export async function startRecruiter(key: string): Promise<{ status: "ok"; to: string } | { status: "failed" }> {
  const backend = client();
  if (!backend) return { status: "failed" };
  try {
    const result = await within(backend.client.mutation(api.demoBookings.handoff, { secret: backend.secret, key: String(key).slice(0, 80), visitorKey: await visitorKey() }));
    if (result.status !== "ok") return { status: "failed" };
    return { status: "ok", to: hrefFor(withNext(AUTH.signup, `/app/recruiter-start?handoff=${encodeURIComponent(result.handoff)}`), hostMap(process.env)) };
  } catch {
    return { status: "failed" };
  }
}
