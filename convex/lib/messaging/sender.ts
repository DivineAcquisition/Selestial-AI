/**
 * The name a company's agents write as, for Sales, Care and the runtime: the sender name set in its messaging settings,
 * else its public name in the booking rules, else its own name.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { customerFacingName } from "../booking/settings";
import { readProfile } from "../compliance/profile";
import { knownFirstName } from "../greeting";

export async function agentSender(ctx: QueryCtx | MutationCtx, company: Doc<"companies">): Promise<string> {
  return (await readProfile(ctx, company._id)).messaging.senderName?.trim() || customerFacingName(ctx as QueryCtx, company);
}

/** Every name the business may be called by in a message, the one it writes as first. */
export async function agentNames(ctx: QueryCtx | MutationCtx, company: Doc<"companies">): Promise<string[]> {
  return [...new Set([await agentSender(ctx, company), await customerFacingName(ctx as QueryCtx, company), company.name])];
}

/** The name the Owner gave the assistant that writes to clients, or null: it then writes as the business. */
export async function agentName(ctx: QueryCtx | MutationCtx, company: Pick<Doc<"companies">, "_id">): Promise<string | null> {
  return knownFirstName((await readProfile(ctx, company._id)).messaging.assistantName);
}
