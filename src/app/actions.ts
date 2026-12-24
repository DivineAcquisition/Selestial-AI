"use server";

import { createHash } from "node:crypto";

import { ConvexHttpClient } from "convex/browser";
import { headers } from "next/headers";

import { submitEarlyAccess, type EarlyAccessState, type Save } from "@/lib/early-access";
import { serverBackendUrl } from "@/lib/app/server-backend";
import { checkTurnstile, recordTurnstile } from "@/lib/turnstile/server";

import { api } from "../../convex/_generated/api";
import type { BusinessResult } from "../../convex/lib/formVerification/words";

/**
 * Saving needs the Convex address and the secret this server shares with it. Without both, the form says
 * requests are not open. The secret never leaves the server.
 */
function saver(): Save {
  // Never the live backend from a preview (src/lib/app/server-backend.ts).
  const url = serverBackendUrl();
  const secret = process.env.PUBLIC_FORM_SECRET?.trim();
  if (!url || !secret) return null;
  return async (entry) => {
    const client = new ConvexHttpClient(url);
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("timed out")), 8000);
    });
    try {
      return await Promise.race([client.mutation(api.earlyAccess.request, { ...entry, secret }), timeout]);
    } finally {
      clearTimeout(timer);
    }
  };
}

/** The visitor's address is only ever kept as a hash, and only to slow down a flood of requests. */
async function visitorKey(): Promise<string> {
  const list = await headers();
  const address = list.get("x-forwarded-for")?.split(",")[0]?.trim() || list.get("x-real-ip")?.trim() || "unknown";
  return createHash("sha256").update(address).digest("hex").slice(0, 32);
}

/**
 * Stores one early-access request in Convex. It never reports success for a request that was not saved. Turnstile,
 * when this form takes part (src/lib/turnstile/config.ts), is checked first: a refused check writes nothing.
 */
export async function requestEarlyAccess(_previous: EarlyAccessState, form: FormData): Promise<EarlyAccessState> {
  const gate = await checkTurnstile("early_access", form);
  if (!gate.proceed) {
    recordTurnstile("early_access", gate, "not_submitted");
    return { status: "error", message: gate.message ?? "", verification: "failed" };
  }
  let became: BusinessResult = "not_saved";
  const result = await submitEarlyAccess(form, await visitorKey(), saver(), (what) => (became = what));
  recordTurnstile("early_access", gate, became);
  return result;
}
