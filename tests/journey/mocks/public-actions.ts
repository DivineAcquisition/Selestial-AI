/** The public pages' server actions (src/app/b/actions.ts, src/app/apply/actions.ts), answered by the bridge, which holds the secret as Selestial's server does. */
import { convexToJson, jsonToConvex } from "convex/values";

async function call(name: string, args: Record<string, unknown>): Promise<{ ok: true; value: Record<string, unknown> } | { ok: false; why: string }> {
  const answer = (await (await fetch("/__journey/public", { method: "POST", body: JSON.stringify({ name, args: convexToJson(args as never) }) })).json()) as { json?: string; error?: { message: string; data?: { message?: string } } };
  if (answer.error) return { ok: false, why: answer.error.data?.message ?? "That didn't go through. Please try again." };
  const value = (jsonToConvex(JSON.parse(answer.json!)) ?? {}) as Record<string, unknown>;
  return typeof value.refused === "string" ? { ok: false, why: value.refused } : { ok: true, value };
}
export async function startBooking(input: { handle: string; slug: string; postalCode: string; attribution: Record<string, unknown> }) {
  const { source, medium, campaign, referrer, landing } = input.attribution;
  const answer = await call("bookingPublic:start", { ...input, attribution: { source, medium, campaign, referrer, landing } });
  return answer.ok ? { ok: true as const, token: answer.value.token as string } : answer;
}
export async function signBookingAgreement(input: { token: string; signerName: string; drawn?: string; contentHash: string }) {
  const answer = await call("bookingPublic:sign", { ...input, userAgent: "journey" });
  return answer.ok ? { ok: true as const } : answer;
}
export async function startApplication(input: Record<string, unknown>) {
  const answer = await call("applyPublic:start", input);
  if (!answer.ok) return answer;
  return typeof answer.value.checkEmail === "string" ? { ok: true as const, checkEmail: answer.value.checkEmail } : { ok: true as const, token: answer.value.token as string };
}
const nothing = async () => undefined;
export { nothing as noteBookingReturn, nothing as noteBookingFailure, nothing as noteApplicationFailure };
export const unsubscribeFromBookingEmail = async () => ({ ok: false as const, why: "" });
export const signUpForTexts = async () => ({ ok: false as const, why: "" });
