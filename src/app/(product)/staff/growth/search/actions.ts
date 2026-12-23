"use server";

/**
 * This deployment's Turnstile settings, for Staff › Growth › Search. Only this website's server can read them, and a
 * staff page is only hidden in the browser, so they are never part of the page: the backend is asked first, as the
 * signed-in person, for the staff numbers. Nobody who can't read those is told the settings.
 */
import { auth } from "@clerk/nextjs/server";
import { ConvexHttpClient } from "convex/browser";

import { serverBackendUrl } from "@/lib/app/server-backend";
import { recordToken } from "@/lib/auth/record-token";
import { verificationSettings, type VerificationSettings } from "@/lib/turnstile/server";

import { api } from "../../../../../../convex/_generated/api";

export async function readVerificationSettings(): Promise<VerificationSettings | null> {
  try {
    const url = serverBackendUrl();
    const session = await auth();
    if (!url || !session.userId) return null;
    const token = await recordToken((options) => session.getToken(options), false);
    if (!token) return null;
    const client = new ConvexHttpClient(url);
    client.setAuth(token);
    await client.query(api.formVerification.overview, {});
    return verificationSettings();
  } catch {
    return null;
  }
}
