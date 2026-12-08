/**
 * A Selestial Partners referral link: /r/<code>?to=<destination>&l=<link id>. Records the visit on the server,
 * adds its click token to the first-party referral cookie and sends the visitor to an approved Selestial page.
 * The destination is chosen from a fixed list (convex/lib/partners/rules.ts DESTINATIONS), never taken from the
 * link, so a link can't send anyone off-site. A link without a destination opens account creation, so a referred
 * owner can sign up straight away. The code is also remembered on its own (REFERRAL_CODE_COOKIE), so the referral
 * still counts if the visit could not be recorded.
 */
import { ConvexHttpClient } from "convex/browser";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";

import { serverBackendUrl } from "@/lib/app/server-backend";
import { hostMap, hrefFor } from "@/lib/hosts";
import { cookieDomainFor } from "@/lib/attribution/browser";
import { cleanReferralCode, parseReferral, REFERRAL_CODE_COOKIE, REFERRAL_COOKIE, REFERRAL_DAYS, serializeReferral, withToken } from "@/lib/partners/referral";

import { api } from "../../../../convex/_generated/api";
import { destinationPath } from "../../../../convex/lib/partners/rules";

export const dynamic = "force-dynamic";

/** Where a link without `to` goes: account creation. */
const DEFAULT_DESTINATION = "signup";

async function record(code: string, linkId: string | null, destination: string | null): Promise<{ token: string | null; destination: string }> {
  const url = serverBackendUrl();
  const secret = process.env.PUBLIC_FORM_SECRET?.trim();
  if (!url || !secret) return { token: null, destination: destination ?? DEFAULT_DESTINATION };
  try {
    const client = new ConvexHttpClient(url);
    const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timed out")), 4000));
    return await Promise.race([client.mutation(api.partners.recordClick, { secret, code: code.slice(0, 40), ...(linkId ? { linkId: linkId.slice(0, 64) } : {}), ...(destination ? { destination: destination.slice(0, 20) } : {}) }), timeout]);
  } catch {
    // The visitor still reaches the site; the visit just isn't recorded.
    return { token: null, destination: destination ?? DEFAULT_DESTINATION };
  }
}

export async function GET(request: NextRequest, context: { params: Promise<{ code: string }> }) {
  const { code } = await context.params;
  const params = request.nextUrl.searchParams;
  const result = await record(code, params.get("l"), params.get("to"));
  const target = hrefFor(destinationPath(result.destination), hostMap(process.env));
  const response = NextResponse.redirect(new URL(target, request.url), 302);
  response.headers.set("cache-control", "private, no-store");
  response.headers.set("x-robots-tag", "noindex, nofollow");
  response.headers.set("referrer-policy", "no-referrer");
  const domain = cookieDomainFor(request.nextUrl.hostname).replace("; domain=", "");
  const options = { path: "/", maxAge: REFERRAL_DAYS * 86400, sameSite: "lax" as const, secure: request.nextUrl.protocol === "https:", ...(domain ? { domain } : {}) };
  if (result.token) {
    const jar = await cookies();
    const tokens = withToken(parseReferral(jar.get(REFERRAL_COOKIE)?.value), result.token);
    response.cookies.set(REFERRAL_COOKIE, serializeReferral(tokens), options);
  }
  // Remembered even when the visit was not recorded. The server still checks the code when the company is created.
  const clean = cleanReferralCode(code);
  if (clean) response.cookies.set(REFERRAL_CODE_COOKIE, clean, options);
  return response;
}
