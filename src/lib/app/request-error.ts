import { ConvexError } from "convex/values";

import { publicMessage } from "../../../convex/lib/publicMessage";

/** Explicitly authored local validation copy. Never wrap a caught exception in this. */
export class InputNotice extends Error {}

const UNKNOWN = "We couldn't confirm the result. Check the latest activity before trying again.";
const NETWORK = "Selestial couldn't be reached. Once you're back online, check whether the change went through before trying again.";

export function messageOf(error: unknown, unavailable = "This item is unavailable. Check that you’re in the right workspace or ask your administrator for help."): string {
  if (error instanceof InputNotice) return publicMessage(error.message) ?? UNKNOWN;
  if (error instanceof ConvexError && error.data && typeof error.data === "object") {
    const { code, message } = error.data as { code?: unknown; message?: unknown };
    if (code === "not_found" || code === "not_allowed" || code === "gone") {
      return unavailable;
    }
    if (code === "invalid" || code === "limit" || code === "billing_locked" || code === "plan") {
      return publicMessage(message) ?? UNKNOWN;
    }
  }
  if (error instanceof Error && /failed to fetch|network|connection lost|websocket|load failed|timed? ?out/i.test(error.message)) return NETWORK;
  return UNKNOWN;
}
