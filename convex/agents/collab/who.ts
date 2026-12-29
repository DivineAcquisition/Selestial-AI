/**
 * Who may see agents' shared work. A conversation id opens nothing by itself, and neither does taking part: every read
 * checks the person again, as they are now.
 *
 *   member     it came from one person's own chat with an agent: that person, and the Owner, exactly as the run log shows
 *              the same chat's runs (agentRuntime.ts). For anyone else it isn't there: no title, no count, no search hit
 *   managers   the Owner, and a manager whose areas include every agent in it. Never office staff
 *
 * Someone limited to some branches reads none of it: the tables are hidden from them (lib/branches/rules.ts). A Selestial
 * support session never sees a member's own.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import { memberMayUse } from "../../lib/areas";
import { isManager, isOwner, type Role } from "../../lib/roles";
import { AGENT_AREAS } from "../runtime/person";
import type { Conversation } from "./store";

export type Reader = { member: Doc<"members">; role: Role; company: Doc<"companies">; companyId: Id<"companies">; support?: unknown };

export function maySee(reader: Reader, conversation: Pick<Conversation, "companyId" | "audience" | "memberId" | "participants">): boolean {
  if (conversation.companyId !== reader.companyId) return false;
  if (reader.member.scope) return false;
  if (conversation.audience === "member") {
    if (reader.support) return false;
    if (conversation.memberId !== reader.member._id && !isOwner(reader.role)) return false;
  } else if (!isManager(reader.role)) return false;
  return conversation.participants.every((agent) => memberMayUse(reader.member, reader.role, AGENT_AREAS[agent]));
}

/**
 * Whether this person may act in it: answer, add, pause or cancel. The Owner may, in work from someone else's chat too, so it
 * isn't stuck while that person is away. It is said and recorded under the Owner's own name, never the other person's.
 */
export function mayTakePart(reader: Reader, conversation: Conversation): boolean {
  if (reader.support || !maySee(reader, conversation)) return false;
  return conversation.audience === "managers" ? isManager(reader.role) : conversation.memberId === reader.member._id || isOwner(reader.role);
}
