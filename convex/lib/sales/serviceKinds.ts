/**
 * The kinds of work Sales quotes for. A leaf module (it reads only Convex's validators), so screens can use it
 * without loading the backend; lib/sales/agentSchema.ts re-exports it for the tables that store a kind.
 */
import { literals } from "../statuses";

/** Which questions apply. It follows the service once one is chosen. */
export const SERVICE_KINDS = ["residential", "commercial", "short_term_rental"] as const;
export type ServiceKind = (typeof SERVICE_KINDS)[number];
export const serviceKindValidator = literals(SERVICE_KINDS);
