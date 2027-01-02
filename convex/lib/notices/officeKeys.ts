/** Names shared by the office notices and what writes them, kept apart so neither has to load the other. Pure. */
import type { Id } from "../../_generated/dataModel";

/** The Sales to-do about one booking request (lib/booking/handoff.ts). */
export const requestTaskKey = (sessionId: Id<"bookingSessions">) => `booking-request:${sessionId}`;
