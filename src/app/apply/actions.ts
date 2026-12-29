"use server";

import { createHmac } from "node:crypto";

import { ConvexHttpClient } from "convex/browser";
import { ConvexError } from "convex/values";
import { headers } from "next/headers";

import { failureKind } from "@/lib/app/request-error";
import { serverBackendUrl } from "@/lib/app/server-backend";

import { api } from "../../../convex/_generated/api";
import { steady } from "../../../convex/agents/runtime/steady";
import { WATCHED_KINDS } from "../../../convex/lib/failures";

/**
 * Starting an application on a company's public page goes through Selestial's own server, which adds a
 * keyed hash of the visitor's network address (never the address) for rate limits, and the secret it
 * shares with Convex. Nothing else passes through here.
 */
function client(): { client: ConvexHttpClient; secret: string } | null {
  const url = serverBackendUrl();
  const secret = process.env.PUBLIC_FORM_SECRET?.trim();
  if (!url || !secret) return null;
  return { client: new ConvexHttpClient(url), secret };
}

async function visitorKey(secret: string): Promise<string> {
  const list = await headers();
  const address = list.get("x-forwarded-for")?.split(",")[0]?.trim() || list.get("x-real-ip")?.trim() || "unknown";
  return createHmac("sha256", secret).update(`apply:${address}`).digest("hex").slice(0, 40);
}

/**
 * A send that failed on Selestial's side is told to staff: which form and which kind of failure, never the visitor, the
 * company or what was typed (convex/clientFailures.ts reportPublicForm). Only this server can send it, a refusal is
 * never sent, and it can't fail or slow the answer the visitor gets by more than a moment.
 */
async function noteFailure(c: { client: ConvexHttpClient; secret: string }, form: "application", error: unknown): Promise<void> {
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

/** Before each further try. Together about four seconds: the visitor is waiting on the button. */
const START_AGAIN_MS = [250, 700, 1_500, 2_000];

export type StartResult = { ok: true; token: string } | { ok: true; checkEmail: string } | { ok: false; why: string };

export async function startApplication(input: { handle: string; slug: string; name: string; email: string; website: string }): Promise<StartResult> {
  const c = client();
  if (!c) return { ok: false, why: "Online applications aren't available right now. Please contact the company." };
  try {
    const asked = { secret: c.secret, handle: input.handle.slice(0, 60), slug: input.slug.slice(0, 60), name: input.name.slice(0, 200), email: input.email.slice(0, 200), website: input.website.slice(0, 200), visitorKey: await visitorKey(c.secret) };
    // When many people press Start at once, the database can turn one away for a moment, with nothing kept. Asked again
    // here, they get the form; before, they were shown an error (convex/agents/runtime/steady.ts).
    const result = await steady(() => c.client.mutation(api.applyPublic.start, asked, { skipQueue: true }), START_AGAIN_MS);
    if ("refused" in result) return { ok: false, why: result.refused as string };
    if ("checkEmail" in result) return { ok: true, checkEmail: result.checkEmail as string };
    return { ok: true, token: result.token };
  } catch (error) {
    await noteFailure(c, "application", error);
    return { ok: false, why: why(error) };
  }
}

/**
 * The last step runs from the visitor's own link, straight to the backend. When it fails on Selestial's side the page says so
 * here, with its link and the kind of failure and nothing else. A link that opens nothing records nothing.
 */
export async function noteApplicationFailure(input: { token: string; kind: string }): Promise<void> {
  const c = client();
  if (!c || typeof input.token !== "string" || typeof input.kind !== "string") return;
  await c.client.mutation(api.clientFailures.reportPublicForm, { secret: c.secret, form: "application_send", kind: input.kind.slice(0, 20), token: input.token.slice(0, 200) }).catch(() => undefined);
}
