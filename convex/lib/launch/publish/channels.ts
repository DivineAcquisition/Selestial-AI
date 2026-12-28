/**
 * What customer email needs before any of it can go: the business's own address on file (Settings, Email and texting).
 * Set once, from the address the Owner confirmed in setup. One they set themselves stands, and with none, nothing is made up:
 * each workflow then says that email isn't ready.
 */
import { readProfile, writeProfile } from "../../compliance/profile";
import { byMember, recordEvent } from "../../events";
import type { Env } from "./env";

export async function ensureEmailFrom(env: Env): Promise<{ address: string | null; made: boolean }> {
  const { ctx } = env;
  const { messaging } = await readProfile(ctx, ctx.companyId);
  if (messaging.emailFromAddress) return { address: messaging.emailFromAddress, made: false };
  const address = env.f.email?.trim().toLowerCase();
  if (!address) return { address: null, made: false };
  const id = await writeProfile(ctx, ctx.companyId, { messaging: { ...messaging, emailFromAddress: address } });
  await recordEvent(ctx, { companyId: ctx.companyId, type: "compliance.messaging_updated", actor: byMember(ctx), subject: { table: "complianceProfiles", id }, data: { via: "launch" } });
  return { address, made: true };
}
