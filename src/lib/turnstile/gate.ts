/**
 * The decision at a form's trusted boundary: the server action, before the form's own checks and before anything is
 * written, sent, scheduled or counted (docs/website/03-cloudflare-rollout.md). Pure; src/lib/turnstile/server.ts
 * gives it the request's settings and address.
 *
 *   off            no check at all: the form runs exactly as before.
 *   observe        the token is checked when one came, the outcome is recorded, and the submission always goes on.
 *   enforce        only a "passed" check goes on. Anything else is refused with the visitor's answers kept.
 *   misconfigured  enforce-or-observe with settings that can't be used: never treated as off. Enforced submissions
 *                  are refused (the build normally stops this before it reaches anyone); observe goes on, recorded.
 */
import type { BusinessResult, Sample } from "../../../convex/lib/formVerification/words";
import { hostName } from "../hosts";

import { formMode, type FormMode, type TurnstileConfig, type TurnstileForm } from "./config";

export { TOKEN_FIELD } from "./config";
import { verifyTurnstile, type Outcome, type Reason, type VerifyInput } from "./verify";

/** What the visitor reads when the check fails. Their answers stay in the form. */
export const VERIFY_MESSAGE = "We couldn’t verify your request. Your answers are still here. Please try again.";

export type GateResult = {
  proceed: boolean;
  mode: FormMode;
  outcome: Outcome | "skipped";
  reason: Reason | "off" | "misconfigured";
  /** Shown to the visitor when the submission is refused. */
  message?: string;
};

/** A decision with what the log and the counts need: a random id for this submission alone, the form's host, the time taken. */
export type CheckedGate = GateResult & { id: string; host: string; ms: number };

/** The request's host when it is one of the form's own, else "other": a Host header is only ever a claim. */
export function approvedHost(config: TurnstileConfig, form: TurnstileForm, host: string | null | undefined): string {
  const name = hostName(host ?? "");
  return config.formHostnames[form].includes(name) ? name : "other";
}

export async function turnstileGate(input: { config: TurnstileConfig; form: TurnstileForm; token: unknown; remoteIp?: string | null; fetchImpl?: VerifyInput["fetchImpl"]; now?: VerifyInput["now"] }): Promise<GateResult> {
  const mode = formMode(input.config, input.form);
  if (mode === "off") return { proceed: true, mode, outcome: "skipped", reason: "off" };
  if (mode === "misconfigured" || !input.config.secret) {
    // Observe never adds a requirement, even broken. Enforce never fails open for a form it names.
    const enforcing = input.config.modes[input.form] === "enforce";
    return enforcing ? { proceed: false, mode: "misconfigured", outcome: "unavailable", reason: "misconfigured", message: VERIFY_MESSAGE } : { proceed: true, mode: "misconfigured", outcome: "skipped", reason: "misconfigured" };
  }
  const check = await verifyTurnstile({ token: input.token, form: input.form, secret: input.config.secret, hostnames: input.config.formHostnames[input.form], testKeys: input.config.testKeys, remoteIp: input.remoteIp, fetchImpl: input.fetchImpl, now: input.now });
  if (mode === "observe" || check.outcome === "passed") return { proceed: true, mode, outcome: check.outcome, reason: check.reason };
  return { proceed: false, mode, outcome: check.outcome, reason: check.reason, message: VERIFY_MESSAGE };
}

/**
 * One line for the platform's logs, counted by environment, form, mode and outcome, and the business result kept
 * apart from the check's (a passed check is not a saved lead). Nothing from the form, the token or the address.
 */
export function gateLog(input: { form: TurnstileForm; gate: CheckedGate; business: BusinessResult; sample: Sample; environment: string | undefined; deployment: string }) {
  const { gate } = input;
  return { event: "turnstile", id: gate.id, environment: input.environment ?? "local", deployment: input.deployment, host: gate.host, form: input.form, mode: gate.mode, outcome: gate.outcome, reason: gate.reason, proceeded: gate.proceed, business: input.business, sample: input.sample, ms: gate.ms };
}
