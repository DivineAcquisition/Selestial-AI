import { ConvexError } from "convex/values";

import { NOT_ALLOWED, NOT_FOUND } from "../../../convex/lib/errors";
import { kindOfCode, type FailureKind } from "../../../convex/lib/failures";
import { publicMessage } from "../../../convex/lib/publicMessage";

/** Explicitly authored local validation copy. Never wrap a caught exception in this. */
export class InputNotice extends Error {}

const UNKNOWN = "We couldn't confirm the result. Check the latest activity before trying again.";
const NETWORK_WORDS = /failed to fetch|network|connection lost|websocket|load failed|timed? ?out/i;
const NETWORK = "Selestial couldn't be reached. Once you're back online, check whether the change went through before trying again.";

export function messageOf(error: unknown, unavailable = "This item is unavailable. Check that you’re in the right workspace or ask your administrator for help."): string {
  if (error instanceof InputNotice) return publicMessage(error.message) ?? UNKNOWN;
  if (error instanceof ConvexError && error.data && typeof error.data === "object") {
    const { code, message } = error.data as { code?: unknown; message?: unknown };
    if (code === "not_found" || code === "not_allowed" || code === "gone") {
      // The bare "Not found." / "Not allowed." a lookup throws for someone else's record says nothing useful, and the
      // same words for both keep a probe from learning which records exist. A message written for this person about
      // their own role or link ("This job was cancelled.", "Your role cannot approve templates.") is shown as written.
      const words = typeof message === "string" && message !== NOT_FOUND && message !== NOT_ALLOWED ? publicMessage(message) : null;
      return words ?? unavailable;
    }
    if (code === "invalid" || code === "limit" || code === "billing_locked" || code === "plan" || code === "recent_sign_in" || code === "conflict") {
      return publicMessage(message) ?? UNKNOWN;
    }
  }
  if (error instanceof Error && NETWORK_WORDS.test(error.message)) return NETWORK;
  return UNKNOWN;
}

/** The stable code the server put on a refusal ("limit", "invalid", …), or null for anything else. Never its words. */
export function codeOf(error: unknown): string | null {
  try {
    if (error instanceof ConvexError && error.data && typeof error.data === "object") {
      const { code } = error.data as { code?: unknown };
      return typeof code === "string" ? code : null;
    }
    const data = (error as { data?: { code?: unknown } } | null)?.data;
    return data && typeof data === "object" && typeof data.code === "string" ? data.code : null;
  } catch {
    return null;
  }
}

/**
 * What kind of failure this was (convex/lib/failures.ts), from its code and never from its words, except to
 * recognize a lost connection or the server's own uncaught "Server Error".
 */
export function failureKind(error: unknown): FailureKind {
  // The screen's own words about what was entered: a check that worked, never a failure to report.
  if (error instanceof InputNotice) return "invalid";
  const byCode = kindOfCode(codeOf(error));
  if (byCode) return byCode;
  if (typeof navigator !== "undefined" && navigator.onLine === false) return "network";
  const message = error instanceof Error ? error.message : "";
  if (NETWORK_WORDS.test(message)) return "network";
  if (/unauthenticated|not authenticated|sign(ed)? ?in again/i.test(message)) return "signed_out";
  if (/server error/i.test(message)) return "server";
  return "unknown";
}

