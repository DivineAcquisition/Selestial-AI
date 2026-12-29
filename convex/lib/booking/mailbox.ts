/** Which door a company's booking email leaves by, and whether there is one. */
import type { Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { emailProvider } from "../messaging/email";

/** The company's own Gmail, when it is connected and may send. */
export async function ownMailbox(ctx: QueryCtx | MutationCtx, companyId: Id<"companies">) {
  return (
    await ctx.db
      .query("mailboxConnections")
      .withIndex("by_company", (q) => q.eq("companyId", companyId))
      .take(20)
  ).find((row) => row.provider === "gmail" && row.canSend && row.status === "connected");
}

/** Whether a code can be emailed at all. Where it can't, credit isn't offered: nobody is told to wait for an email that never comes. */
export const canEmail = async (ctx: QueryCtx | MutationCtx, companyId: Id<"companies">): Promise<boolean> => emailProvider() !== null || (await ownMailbox(ctx, companyId)) !== undefined;
