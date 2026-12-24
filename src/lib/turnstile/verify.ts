/**
 * One Siteverify check (developers.cloudflare.com/turnstile/get-started/server-side-validation, read December 14,
 * 2026). Pure apart from the fetch it is handed, so every answer Cloudflare can give is tested.
 *
 * What Cloudflare says, and what this does about it:
 *  - Tokens are at most 2048 characters, valid for 300 seconds, and meant for one validation. A replay is refused
 *    with `timeout-or-duplicate`, but only once the first redemption has spread (99% after 5 seconds): two requests
 *    close together can both pass. So a token is never the business key: the write itself is idempotent
 *    (one waitlist entry per plan and address, one early-access row per address; convex/waitlist.ts, earlyAccess.ts).
 *  - `idempotency_key` lets the SAME validation be retried safely. One key is made per check and reused only by that
 *    check's own retry, which happens only when Cloudflare didn't answer or answered `internal-error` / 5xx.
 *  - A passing answer is checked for the exact action (the form) and an expected host name. With Cloudflare's test
 *    keys every answer is the dummy one, so those two checks are skipped there; test keys are refused in production.
 *
 * Never logged or returned: the secret, the token, the visitor's address, or anything else from the form.
 */
import type { TurnstileForm } from "./config";

export const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";
export const MAX_TOKEN_LENGTH = 2048;
/** Per attempt. Two attempts at most, so a check never holds a submission for more than about 8 seconds. */
export const ATTEMPT_TIMEOUT_MS = 3500;
/** Cloudflare's own validity window. A pass older than this (by its challenge_ts) is treated as expired. */
export const TOKEN_LIFETIME_MS = 300_000;
/** How far ahead of ours Cloudflare's clock may be. A pass from further in the future isn't one we can date. */
export const CLOCK_SKEW_MS = 60_000;

/**
 * passed       Siteverify accepted the token for this form and host.
 * missing      no token came with the submission.
 * rejected     Siteverify refused it, or it was for another form or host: the visitor should try the check again.
 * expired      older than five minutes or already used: the widget should make a fresh one.
 * unavailable  Cloudflare didn't answer, or refused OUR request (secret, format): not the visitor's fault.
 */
export type Outcome = "passed" | "missing" | "rejected" | "expired" | "unavailable";

/** A short code for counts and logs. Never contains anything from the request. */
export type Reason =
  | "ok"
  | "no_token"
  | "token_too_long"
  | "invalid_token"
  | "expired_or_used"
  | "wrong_action"
  | "wrong_host"
  | "stale"
  | "secret_rejected"
  | "bad_request"
  | "cloudflare_error"
  | "no_answer";

export type Verification = { outcome: Outcome; reason: Reason; attempts: number };

type Answer = { success?: unknown; "error-codes"?: unknown; action?: unknown; hostname?: unknown; challenge_ts?: unknown; metadata?: unknown };

export type VerifyInput = {
  token: unknown;
  form: TurnstileForm;
  secret: string;
  hostnames: readonly string[];
  testKeys: boolean;
  /** The visitor's address as the platform reports it. Optional: sent to Cloudflare only, never stored or logged. */
  remoteIp?: string | null;
  fetchImpl?: typeof fetch;
  now?: () => number;
  newKey?: () => string;
};

const TOKEN_CHARS = /^[A-Za-z0-9._\-:+/=]+$/;

export async function verifyTurnstile(input: VerifyInput): Promise<Verification> {
  const token = typeof input.token === "string" ? input.token.trim() : "";
  if (!token) return { outcome: "missing", reason: "no_token", attempts: 0 };
  if (token.length > MAX_TOKEN_LENGTH) return { outcome: "rejected", reason: "token_too_long", attempts: 0 };
  if (!TOKEN_CHARS.test(token)) return { outcome: "rejected", reason: "invalid_token", attempts: 0 };

  const send = input.fetchImpl ?? fetch;
  const now = input.now ?? Date.now;
  const idempotencyKey = (input.newKey ?? (() => crypto.randomUUID()))();
  const remoteIp = input.remoteIp && /^[0-9a-fA-F:.]{2,45}$/.test(input.remoteIp) ? input.remoteIp : undefined;
  const body = JSON.stringify({ secret: input.secret, response: token, idempotency_key: idempotencyKey, ...(remoteIp ? { remoteip: remoteIp } : {}) });

  let attempts = 0;
  let answer: Answer | null = null;
  let failure: Reason = "no_answer";
  while (attempts < 2 && !answer) {
    attempts += 1;
    try {
      const response = await send(SITEVERIFY_URL, { method: "POST", headers: { "content-type": "application/json" }, body, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(ATTEMPT_TIMEOUT_MS) });
      const parsed = response.status < 500 ? ((await response.json().catch(() => null)) as Answer | null) : null;
      const codes = parsed && Array.isArray(parsed["error-codes"]) ? parsed["error-codes"] : [];
      // Cloudflare's own failure: the same validation may be asked again, with the same idempotency key.
      if (!parsed || typeof parsed !== "object" || (parsed.success !== true && codes.includes("internal-error"))) {
        failure = "cloudflare_error";
        continue;
      }
      answer = parsed;
    } catch {
      // No answer in time, or the connection failed: asked once more with the same key.
      failure = "no_answer";
    }
  }
  if (!answer) return { outcome: "unavailable", reason: failure, attempts };

  const codes = (Array.isArray(answer["error-codes"]) ? answer["error-codes"] : []).map(String);
  if (answer.success !== true) {
    if (codes.includes("missing-input-secret") || codes.includes("invalid-input-secret")) return { outcome: "unavailable", reason: "secret_rejected", attempts };
    if (codes.includes("bad-request")) return { outcome: "unavailable", reason: "bad_request", attempts };
    if (codes.includes("timeout-or-duplicate")) return { outcome: "expired", reason: "expired_or_used", attempts };
    return { outcome: "rejected", reason: "invalid_token", attempts };
  }
  if (!input.testKeys) {
    // Cloudflare marks an answer made with its test keys. Settings refuse those keys on production; so does this.
    if ((answer.metadata as { result_with_testing_key?: unknown } | null | undefined)?.result_with_testing_key === true) return { outcome: "unavailable", reason: "secret_rejected", attempts };
    if (answer.action !== input.form) return { outcome: "rejected", reason: "wrong_action", attempts };
    const host = typeof answer.hostname === "string" ? answer.hostname.toLowerCase() : "";
    if (!input.hostnames.includes(host)) return { outcome: "rejected", reason: "wrong_host", attempts };
    const solved = typeof answer.challenge_ts === "string" ? Date.parse(answer.challenge_ts) : NaN;
    if (!Number.isFinite(solved) || now() - solved > TOKEN_LIFETIME_MS || solved - now() > CLOCK_SKEW_MS) return { outcome: "expired", reason: "stale", attempts };
  }
  return { outcome: "passed", reason: "ok", attempts };
}
