/**
 * Asks Cloudflare whether it knows this build's Turnstile secret, before the site is built (scripts/build.mjs;
 * docs/website/03-cloudflare-rollout.md §4.2). It sends Siteverify a token that can't be valid: a known secret answers
 * "invalid-input-response", an unknown one "invalid-input-secret". No visitor, form or record is involved.
 *
 * It proves the secret is a working one, not that it belongs to the same widget as the site key: only a passed check
 * of a real submission proves the pair.
 *
 * A refused secret fails the build when any form enforces (every submission would be refused) and is a warning when
 * forms only observe. Cloudflare not answering never fails a build. Neither the secret nor the answer is printed.
 */
const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

/** @returns {Promise<{ state: "off" | "recognised" | "refused" | "unknown"; enforcing: boolean }>} */
export async function checkSecret(env, fetchImpl = fetch) {
  const mode = env.TURNSTILE_MODE?.trim().toLowerCase() || "off";
  const secret = env.TURNSTILE_SECRET_KEY?.trim();
  const enforcing = mode !== "off" && (mode === "enforce" || /=\s*enforce\b/i.test(env.TURNSTILE_FORM_MODES ?? ""));
  // Missing or malformed settings are next.config.ts's to refuse (assertTurnstileBuild).
  if (mode === "off" || !secret) return { state: "off", enforcing };
  try {
    const response = await fetchImpl(SITEVERIFY_URL, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ secret, response: "selestial-build-check" }),
      redirect: "error",
      signal: AbortSignal.timeout(5000),
    });
    const answer = await response.json();
    const codes = Array.isArray(answer?.["error-codes"]) ? answer["error-codes"] : [];
    if (codes.includes("invalid-input-secret") || codes.includes("missing-input-secret")) return { state: "refused", enforcing };
    // Cloudflare's always-pass and already-used test secrets answer those instead.
    if (answer?.success === true || codes.includes("invalid-input-response") || codes.includes("timeout-or-duplicate")) return { state: "recognised", enforcing };
  } catch {
    // No answer: nothing learned.
  }
  return { state: "unknown", enforcing };
}

/** What the build log says, and whether the build may go on. */
export function verdict({ state, enforcing }) {
  if (state === "off") return { ok: true, line: null };
  if (state === "recognised") return { ok: true, line: "Turnstile: Cloudflare recognises the secret key. (That it matches the site key is shown by the first passed check.)" };
  if (state === "unknown") return { ok: true, line: "Turnstile: Cloudflare didn't answer the secret key check. Look for a passed check in Staff › Growth › Search." };
  return enforcing
    ? { ok: false, line: "Turnstile: Cloudflare refuses TURNSTILE_SECRET_KEY and a form is set to enforce, so every submission would be refused. The build stops here." }
    : { ok: true, line: "WARNING. Turnstile: Cloudflare refuses TURNSTILE_SECRET_KEY. Forms still save (observe), but no check can pass. Fix the key before enforcing." };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const result = verdict(await checkSecret(process.env));
  if (result.line) (result.ok ? console.log : console.error)(result.line);
  process.exit(result.ok ? 0 : 1);
}
