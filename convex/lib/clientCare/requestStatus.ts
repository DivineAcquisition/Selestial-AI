/**
 * A Care request's statuses, with no imports, so the send policy and Retention can read which are open without
 * pulling in the schema graph (lib/messaging/policy.ts, lib/retention/concerns.ts).
 *
 * new: received, not yet worked. in_progress: Care (or a person) is working it. waiting_*: on someone, with
 * the reason kept separately so the screen can say it. resolved: the outcome is on the record and the client
 * was told. closed_no_action: closed for a stated reason (a duplicate, nothing to do, the client withdrew it).
 */
export const REQUEST_STATUSES = ["new", "in_progress", "waiting_customer", "waiting_team", "waiting_owner", "resolved", "closed_no_action"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export const OPEN_STATUSES: readonly RequestStatus[] = ["new", "in_progress", "waiting_customer", "waiting_team", "waiting_owner"];
