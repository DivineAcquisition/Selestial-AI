import { ConvexError } from "convex/values";

import { publicMessage } from "./publicMessage";

export const NOT_FOUND = "Not found.";
export const NOT_ALLOWED = "Not allowed.";

/**
 * What a person is shown when something they asked for cannot be done. A plain Error's message is hidden
 * in production; a ConvexError's data reaches the caller, so every message meant for a person uses this.
 * Never put provider responses, tokens or stack text in `message`.
 */
/** "gone": the company behind a page or a workspace is being deleted, or was. "recent_sign_in": the change needs the person to confirm it's them (convex/lib/recentSignIn.ts). */
export type UserErrorCode = "invalid" | "not_found" | "not_allowed" | "limit" | "billing_locked" | "gone" | "plan" | "recent_sign_in" | "conflict";
/** A plan allowance that was reached: what, how many are in use, the allowance, and the plan's public name. No price. */
export type PlanLimitData = { what: string; used: number; limit: number; plan: string };
export type UserErrorData = { code: UserErrorCode; message: string; limit?: PlanLimitData };

export function userError(message: string, code: UserErrorCode = "invalid", limit?: PlanLimitData) {
  const data: UserErrorData = { code, message: publicMessage(message) ?? "We couldn’t complete this request. Check the details or contact support." };
  if (limit) data.limit = limit;
  return new ConvexError<UserErrorData>(data);
}

export function notFound(): never {
  throw userError(NOT_FOUND, "not_found");
}

export function notAllowed(): never {
  throw userError(NOT_ALLOWED, "not_allowed");
}
