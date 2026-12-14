/**
 * The complaint rule a request was acknowledged under (lib/clientCare/complaintRule.ts): the revision of "Handle a
 * client's complaint", the hours to each promised update and the serious-concern check. On its own so the companies
 * and careRequests tables and the screen can share it without loading Care's schema.
 */
import { v } from "convex/values";

export const complaintPinValidator = v.object({ revision: v.number(), waits: v.array(v.number()), seriousHours: v.number() });
