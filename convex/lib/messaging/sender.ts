/**
 * The name a company's agents write as, for Sales, Care and the runtime: the sender name set in its messaging settings,
 * else its public name in the booking rules, else its own name.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { customerFacingName } from "../booking/settings";
import { readProfile } from "../compliance/profile";

export async function agentSender(ctx: QueryCtx | MutationCtx, company: Doc<"companies">): Promise<string> {
  return (await readProfile(ctx, company._id)).messaging.senderName?.trim() || customerFacingName(ctx as QueryCtx, company);
}

/** Every name the business may be called by in a message, the one it writes as first. */
export async function agentNames(ctx: QueryCtx | MutationCtx, company: Doc<"companies">): Promise<string[]> {
  return [...new Set([await agentSender(ctx, company), await customerFacingName(ctx as QueryCtx, company), company.name])];
}
