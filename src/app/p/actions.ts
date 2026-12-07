"use server";

import { ConvexHttpClient } from "convex/browser";

import { serverBackendUrl } from "@/lib/app/server-backend";

import { api } from "../../../convex/_generated/api";

/**
 * Opting out of a company's prospecting emails from the link in one. The key names the email's thread; the server
 * adds the secret it shares with Convex. Nothing else passes through here.
 */
export async function unsubscribeFromProspecting(input: { token: string }): Promise<{ ok: true } | { ok: false; why: string }> {
  // Never the live backend from a preview (src/lib/app/server-backend.ts).
  const url = serverBackendUrl();
  const secret = process.env.PUBLIC_FORM_SECRET?.trim();
  if (!url || !secret) return { ok: false, why: "This can't be done from the link right now. Reply \"unsubscribe\" to the email instead." };
  try {
    return await new ConvexHttpClient(url).mutation(api.prospectorOptOut.unsubscribe, { secret, token: input.token.slice(0, 64) });
  } catch {
    return { ok: false, why: "That didn't go through. Please try again, or reply \"unsubscribe\" to the email." };
  }
}
