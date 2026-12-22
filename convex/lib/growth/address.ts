/**
 * Whether Selestial's postal address is settled enough to start NEW promotional email. The address on Growth email and
 * the one in the verified trust record must be the same. Until they are, nothing already live is paused and it keeps
 * the address it has; only turning on another email journey, or email for live automation, is refused.
 */
import type { QueryCtx } from "../../_generated/server";
import { SELESTIAL_POSTAL_ADDRESS, sameAddress } from "../email/platformIdentity";
import { SEED } from "../trust/seed";

export async function promotionalAddressProblem(ctx: Pick<QueryCtx, "db">): Promise<string | null> {
  const row = await ctx.db
    .query("trustSettings")
    .withIndex("by_key", (q) => q.eq("key", "public"))
    .unique();
  const settings = row ?? SEED.settings;
  if (settings.verified.mailingAddress && sameAddress(settings.mailingAddress, SELESTIAL_POSTAL_ADDRESS)) return null;
  return `New promotional email can't be turned on yet: Selestial's mailing address isn't confirmed. Growth email shows “${SELESTIAL_POSTAL_ADDRESS}”, and the trust record shows “${settings.mailingAddress}”${settings.verified.mailingAddress ? "" : ", not verified"}. Confirm the full address, then make both the same (Staff › Trust › Mailing address, and convex/lib/email/platformIdentity.ts). Anything already live keeps running.`;
}
