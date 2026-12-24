"use server";

import { createHash, randomBytes } from "node:crypto";

import { ConvexHttpClient } from "convex/browser";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { serverBackendUrl } from "@/lib/app/server-backend";
import { AUTH, withNext } from "@/lib/auth/routes";
import { hostMap, hrefFor } from "@/lib/hosts";
import { checkTurnstile, recordTurnstile } from "@/lib/turnstile/server";

import { api } from "../../../convex/_generated/api";
import type { StartClaimResult } from "../../../convex/founding";

export type ClaimState = { status: "idle" } | { status: "invalid" | "closed" | "limited" | "failed" | "unconfigured" | "unverified" };

/** Where a started claim continues: account creation (or sign-in), then the claim inside the workspace. */
export async function claimDestination(claimKey: string): Promise<string> {
  return hrefFor(withNext(AUTH.signup, `/app/founding?claim=${encodeURIComponent(claimKey)}`), hostMap(process.env));
}

async function visitorKey(): Promise<string> {
  const list = await headers();
  const address = list.get("x-forwarded-for")?.split(",")[0]?.trim() || list.get("x-real-ip")?.trim() || "unknown";
  return createHash("sha256").update(address).digest("hex").slice(0, 32);
}

const field = (form: FormData, name: string) => String(form.get(name) ?? "").slice(0, 200);

/**
 * Starts a founding claim and sends the person on to create their account. It never reports a claim that
 * was not saved, and a saved claim is only answers: the founding place is decided at checkout.
 *
 * Turnstile, when this form takes part (src/lib/turnstile/config.ts), is checked first and only here: a refused check
 * starts no claim, and nothing after it (account creation, sign-in, checkout) is ever behind it.
 */
export async function startFoundingClaim(_previous: ClaimState, form: FormData): Promise<ClaimState> {
  const gate = await checkTurnstile("founding_claim", form);
  if (!gate.proceed) {
    recordTurnstile("founding_claim", gate, "not_submitted");
    return { status: "unverified" };
  }
  // Never the live backend from a preview (src/lib/app/server-backend.ts).
  const url = serverBackendUrl();
  const secret = process.env.PUBLIC_FORM_SECRET?.trim();
  if (!url || !secret) {
    recordTurnstile("founding_claim", gate, "not_saved");
    return { status: "unconfigured" };
  }
  const claimKey = randomBytes(24).toString("base64url");
  let result: StartClaimResult;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const client = new ConvexHttpClient(url);
    result = await Promise.race([
      client.mutation(api.founding.startClaim, {
        secret,
        claimKey,
        companyName: field(form, "companyName"),
        currentSoftware: field(form, "currentSoftware"),
        teamSize: field(form, "teamSize"),
        priority: field(form, "priority"),
        attribution: { source: field(form, "utm_source") || undefined, medium: field(form, "utm_medium") || undefined, campaign: field(form, "utm_campaign") || undefined },
        visitorKey: await visitorKey(),
      }),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("timed out")), 8000);
      }),
    ]);
  } catch {
    recordTurnstile("founding_claim", gate, "not_saved");
    return { status: "failed" };
  } finally {
    clearTimeout(timer);
  }
  recordTurnstile("founding_claim", gate, result.status === "started" ? "saved" : result.status === "invalid" || result.status === "limited" ? result.status : "not_saved");
  if (result.status !== "started") return { status: result.status };
  redirect(await claimDestination(result.claimKey));
}
