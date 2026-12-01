/** The task that says clients are waiting while Care is paused (lib/clientCare/intake.ts). Its own module: no imports. */
import type { Id } from "../../_generated/dataModel";

export const PAUSED_WAITING_KEY = (companyId: Id<"companies">) => `care.paused:${companyId}`;
