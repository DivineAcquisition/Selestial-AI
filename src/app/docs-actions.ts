"use server";

import { createHash } from "node:crypto";

import { ConvexHttpClient } from "convex/browser";
import { headers } from "next/headers";

import { serverBackendUrl } from "@/lib/app/server-backend";

import { api } from "../../convex/_generated/api";
import { DOC_SIGNALS, type DocSignal } from "../../convex/lib/docs/schema";

/**
 * One count from the documentation (convex/docs.ts signal). The reader's address is kept only as a short hash, only
 * to slow a flood, and never stored with the count. Nothing is sent when the backend or the shared secret is missing,
 * and a failure is silent: a count is never worth an error on a page someone is reading.
 */
export async function recordDocSignal(kind: DocSignal, subject: string): Promise<void> {
  if (!(DOC_SIGNALS as readonly string[]).includes(kind) || typeof subject !== "string" || subject.length > 200) return;
  const url = serverBackendUrl();
  const secret = process.env.PUBLIC_FORM_SECRET?.trim();
  if (!url || !secret) return;
  const list = await headers();
  const address = list.get("x-forwarded-for")?.split(",")[0]?.trim() || list.get("x-real-ip")?.trim() || "unknown";
  const visitorKey = createHash("sha256").update(`docs:${address}`).digest("hex").slice(0, 32);
  try {
    const client = new ConvexHttpClient(url);
    await Promise.race([client.mutation(api.docs.signal, { kind, subject, visitorKey, secret }), new Promise((resolve) => setTimeout(resolve, 4000))]);
  } catch {
    // Counting is best effort.
  }
}
