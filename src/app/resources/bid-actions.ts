"use server";

import { createHash, randomBytes } from "node:crypto";

import { ConvexHttpClient } from "convex/browser";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { serverBackendUrl } from "@/lib/app/server-backend";
import { AUTH, withNext } from "@/lib/auth/routes";
import { hostMap, hrefFor } from "@/lib/hosts";
import { BID_FIELD, bidFor, type BidForm } from "@/lib/resources/bid";
import { readForm } from "@/lib/resources/numbers";

import { api } from "../../../convex/_generated/api";

export type ContinueState = { status: "idle" | "invalid" | "limited" | "failed" };

async function visitorKey(): Promise<string> {
  const list = await headers();
  const address = list.get("x-forwarded-for")?.split(",")[0]?.trim() || list.get("x-real-ip")?.trim() || "unknown";
  return createHash("sha256").update(address).digest("hex").slice(0, 32);
}

/**
 * Sends the calculator's numbers to Selestial because the visitor asked to, then on to create an account or sign in.
 * The address they go to carries a random key and none of the numbers (convex/commercialHandoff.ts).
 */
export async function continueBid(form: BidForm): Promise<ContinueState> {
  const { at, ready } = readForm(BID_FIELD, form);
  if (!ready || !bidFor(form).answer) return { status: "invalid" };
  // Never the live backend from a preview (src/lib/app/server-backend.ts).
  const url = serverBackendUrl();
  const secret = process.env.PUBLIC_FORM_SECRET?.trim();
  if (!url || !secret) return { status: "failed" };
  const key = randomBytes(24).toString("base64url");
  try {
    const numbers = { people: at.people!, hours: at.hours!, visits: at.visits!, area: at.area ?? null, pay: at.pay!, payroll: at.payroll!, supplies: at.supplies!, other: at.other!, overhead: at.overhead!, margin: at.margin! };
    const result = await new ConvexHttpClient(url).mutation(api.commercialHandoff.start, { secret, key, numbers, visitorKey: await visitorKey() });
    if (result.status !== "started") return { status: result.status };
  } catch {
    return { status: "failed" };
  }
  redirect(hrefFor(withNext(AUTH.signup, `/app/agents/sales/bid?key=${key}`), hostMap(process.env)));
}
