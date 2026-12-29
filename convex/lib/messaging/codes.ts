/**
 * Messages that carry a one-time code a person just asked for on their own private link. The code travels only in the
 * scheduled call, never in the stored message; it goes now or not at all, is never held for later or checked again with the
 * provider, and is not the company's outgoing work.
 */
import type { Doc } from "../../_generated/dataModel";

const CODES: ReadonlySet<Doc<"messages">["purpose"]> = new Set<Doc<"messages">["purpose"]>(["verification_code", "booking_code"]);

export const isCode = (message: Pick<Doc<"messages">, "purpose">): boolean => CODES.has(message.purpose);
