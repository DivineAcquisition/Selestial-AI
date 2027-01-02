/**
 * Whether a message reached the person it was written to, by its status. Whatever tells someone, or an agent, what a
 * customer was told asks here: a reply that waits, failed or may not have gone is not something they know.
 */
import type { Doc } from "../../_generated/dataModel";

type Outgoing = Pick<Doc<"messages">, "status" | "problem">;

/** The provider has it. One that waits, failed or may not have gone is not something the client was told. */
export const wentOut = (message: Pick<Doc<"messages">, "status">): boolean => message.status === "sent" || message.status === "delivered";
/** It never went and won't by itself, so it answered nobody. One that waits, or whose fate nobody knows, is neither. */
export const neverWent = (message: Pick<Doc<"messages">, "status">): boolean => message.status === "failed" || message.status === "not_sent";

/** Why a message isn't something the client was told, or null when it is. */
export function unsaidWords(message: Outgoing): string | null {
  switch (message.status) {
    case "sent":
    case "delivered":
      return null;
    case "queued":
    case "sending":
      return "Waiting to go. They haven't had it yet.";
    case "held":
      return `Held, so they haven't had it. ${message.problem ?? ""}`.trim();
    case "unconfirmed":
      return "Not known whether it went. Don't rely on it and don't send it again.";
    case "failed":
      return `It didn't go, so they never had it. ${message.problem ?? ""}`.trim();
    case "not_sent":
      return `Never sent, so they never had it. ${message.problem ?? ""}`.trim();
  }
}
