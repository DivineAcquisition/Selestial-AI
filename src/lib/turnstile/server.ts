import "server-only";

import { headers } from "next/headers";
import { after } from "next/server";

import type { BusinessResult, Sample } from "../../../convex/lib/formVerification/words";
import { formMode, TURNSTILE_FORMS, turnstileConfig, widgetFor, type FormMode, type TurnstileForm, type TurnstileWidget } from "./config";
import { countSubmission } from "./count";
import { approvedHost, gateLog, TOKEN_FIELD, turnstileGate, type CheckedGate } from "./gate";

/**
 * The server side of Turnstile for a form's action and its page. Settings are read when the code runs, so the same
 * values decide what the page shows and what the action accepts. On Vercel a changed setting takes effect with the
 * next deployment (docs/website/03-cloudflare-rollout.md, "Turning it off").
 */

/** What the page passes to its form: the widget's public settings, or null for no widget. */
export function turnstileWidget(form: TurnstileForm): TurnstileWidget | null {
  return widgetFor(turnstileConfig(process.env), form);
}

/** The site's commit, short: which deployment made a decision. */
const deployment = () => process.env.VERCEL_GIT_COMMIT_SHA?.trim().slice(0, 7) || "local";

/** The check, at the start of the form's server action. `submitted` is the form's data, or the token itself. */
export async function checkTurnstile(form: TurnstileForm, submitted: FormData | string | null | undefined): Promise<CheckedGate> {
  const config = turnstileConfig(process.env);
  if (formMode(config, form) === "off") return { proceed: true, mode: "off", outcome: "skipped", reason: "off", id: "", host: "", ms: 0 };
  const list = await headers();
  // The platform's address for the visitor, the same one the rate limits hash. Sent only to Siteverify.
  const remoteIp = list.get("x-forwarded-for")?.split(",")[0]?.trim() || list.get("x-real-ip")?.trim() || null;
  const started = Date.now();
  const gate = await turnstileGate({ config, form, token: submitted instanceof FormData ? submitted.get(TOKEN_FIELD) : submitted, remoteIp });
  return { ...gate, id: crypto.randomUUID().slice(0, 13), host: approvedHost(config, form, list.get("host")), ms: Date.now() - started };
}

/**
 * Records one submission's check and what became of it: a log line now (gate.ts gateLog), and a daily count once the
 * visitor has been answered (count.ts). Silent when the form isn't taking part, and never able to fail a submission.
 */
export function recordTurnstile(form: TurnstileForm, gate: CheckedGate, business: BusinessResult, sample: Sample = "live"): void {
  if (gate.mode === "off") return;
  console.info(JSON.stringify(gateLog({ form, gate, business, sample, environment: process.env.VERCEL_ENV, deployment: deployment() })));
  try {
    after(() => countSubmission({ form, gate, business, sample, deployment: deployment() }));
  } catch {
    // No request to run after: the log line stands on its own.
  }
}

/** What Staff › Growth › Search says about this deployment's settings. Modes and host names only: no key, whole or part. */
export type VerificationSettings = { environment: string; deployment: string; testKeys: boolean; problems: readonly string[]; forms: { form: TurnstileForm; mode: FormMode; hosts: readonly string[] }[] };

export function verificationSettings(): VerificationSettings {
  const config = turnstileConfig(process.env);
  return {
    environment: process.env.VERCEL_ENV ?? "local",
    deployment: deployment(),
    testKeys: config.testKeys,
    problems: config.mode === "off" ? [] : config.problems,
    forms: TURNSTILE_FORMS.map((form) => ({ form, mode: formMode(config, form), hosts: config.formHostnames[form] })),
  };
}
