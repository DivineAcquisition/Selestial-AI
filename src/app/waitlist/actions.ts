"use server";

import { createHash } from "node:crypto";

import { ConvexHttpClient } from "convex/browser";
import { headers } from "next/headers";

import { serverBackendUrl } from "@/lib/app/server-backend";
import { submitWaitlist, type SaveWaitlist, type WaitlistState } from "@/lib/pricing/waitlist-submit";

import { api } from "../../../convex/_generated/api";

/** Saving needs the backend's address and the secret this server shares with it. The secret never leaves the server. */
function saver(): SaveWaitlist {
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
      return await Promise.race([client.mutation(api.waitlist.join, { ...entry, secret }), timeout]);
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

/** Stores one waitlist request. It never reports success for a request that was not saved. */
export async function joinWaitlist(_previous: WaitlistState, form: FormData): Promise<WaitlistState> {
  return submitWaitlist(form, await visitorKey(), saver());
}
