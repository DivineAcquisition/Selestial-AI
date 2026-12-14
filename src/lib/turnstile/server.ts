import "server-only";

import { headers } from "next/headers";

import { turnstileConfig, widgetFor, type TurnstileForm, type TurnstileWidget } from "./config";
import { gateLog, TOKEN_FIELD, turnstileGate, type GateResult } from "./gate";

/**
 * The server side of Turnstile for a form's action and its page. Settings are read when the code runs, so the same
 * values decide what the page shows and what the action accepts. On Vercel a changed setting takes effect with the
 * next deployment (docs/website/03-cloudflare-rollout.md, "Turning it off").
 */

/** What the page passes to its form: the widget's public settings, or null for no widget. */
export function turnstileWidget(form: TurnstileForm): TurnstileWidget | null {
  return widgetFor(turnstileConfig(process.env), form);
}

/** The platform's address for the visitor, the same one the rate limits hash. Sent only to Siteverify. */
async function visitorAddress(): Promise<string | null> {
  const list = await headers();
  return list.get("x-forwarded-for")?.split(",")[0]?.trim() || list.get("x-real-ip")?.trim() || null;
}

/** The check, at the start of the form's server action. */
export async function checkTurnstile(form: TurnstileForm, data: FormData): Promise<GateResult> {
  const config = turnstileConfig(process.env);
  if (config.mode === "off") return { proceed: true, mode: "off", outcome: "skipped", reason: "off" };
  return turnstileGate({ config, form, token: data.get(TOKEN_FIELD), remoteIp: await visitorAddress() });
}

/** Records one submission's check and business outcome (gate.ts gateLog). Silent when the form isn't taking part. */
export function recordTurnstile(form: TurnstileForm, gate: GateResult, business: string): void {
  if (gate.mode === "off") return;
  console.info(JSON.stringify(gateLog({ form, gate, business, environment: process.env.VERCEL_ENV })));
}
