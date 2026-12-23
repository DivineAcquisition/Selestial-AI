import "server-only";

import { ConvexHttpClient } from "convex/browser";

import { serverBackendUrl } from "@/lib/app/server-backend";

import { api } from "../../../convex/_generated/api";
import type { BusinessResult, Sample } from "../../../convex/lib/formVerification/words";
import type { TurnstileForm } from "./config";
import type { CheckedGate } from "./gate";

/** A count gives up quickly: nobody is waiting for it, and it must not keep the server's function running. */
const TIMEOUT_MS = 4000;

/**
 * Adds one submission to the day's counts (convex/formVerification.ts). Runs after the visitor has been answered, and
 * never throws: a lost count is a log line, never a lost lead.
 */
export async function countSubmission(input: { form: TurnstileForm; gate: CheckedGate; business: BusinessResult; sample: Sample; deployment: string }): Promise<void> {
  const { gate } = input;
  if (gate.mode === "off" || gate.reason === "off") return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const url = serverBackendUrl();
    const secret = process.env.PUBLIC_FORM_SECRET?.trim();
    if (!url || !secret) return;
    const count = new ConvexHttpClient(url).mutation(api.formVerification.record, {
      secret,
      form: input.form,
      mode: gate.mode,
      outcome: gate.outcome,
      reason: gate.reason,
      business: input.business,
      sample: input.sample,
      host: gate.host,
      ms: gate.ms,
      deployment: input.deployment,
    });
    await Promise.race([count, new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("timed out")), TIMEOUT_MS)))]);
  } catch {
    console.warn(JSON.stringify({ event: "turnstile_count_failed", id: gate.id, form: input.form }));
  } finally {
    clearTimeout(timer);
  }
}
