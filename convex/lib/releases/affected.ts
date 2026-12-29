/**
 * Whether a change matters to one company, from its own records, at the moment it is asked. A service notice goes only
 * where this is true, so nobody is told to act on something they don't have, or have already dealt with.
 */
import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { policyIdFor } from "../booking/logic";
import type { Condition } from "./schema";

type Ctx = QueryCtx | MutationCtx;

/** A company has a handful of forms. This many are read, newest first. */
const FORMS = 20;

/** Live forms that book instantly where some service has no payment chosen: the form's own, or the service's. */
async function instantFormOnDefault(ctx: Ctx, companyId: Id<"companies">): Promise<boolean> {
  const forms = ctx.db
    .query("bookingExperiences")
    .withIndex("by_company_status", (q) => q.eq("companyId", companyId).eq("status", "published"))
    .order("desc");
  let read = 0;
  for await (const form of forms) {
    if ((read += 1) > FORMS) return false;
    const live = await liveVersion(ctx, form);
    if (live?.behavior.mode === "instant" && live.services.offered.some((service) => policyIdFor(live, service.serviceKey) === null)) return true;
  }
  return false;
}

async function liveVersion(ctx: Ctx, form: Doc<"bookingExperiences">) {
  if (form.publishedVersion === undefined) return null;
  const row = await ctx.db
    .query("bookingExperienceVersions")
    .withIndex("by_company_experience_version", (q) => q.eq("companyId", form.companyId).eq("experienceId", form._id).eq("version", form.publishedVersion!))
    .first();
  return row?.definition ?? null;
}

const CHECKS: Record<Condition, (ctx: Ctx, companyId: Id<"companies">) => Promise<boolean>> = { instant_form_default_payment: instantFormOnDefault };

/** Which of these are true of the company now. */
export async function conditionsOf(ctx: Ctx, companyId: Id<"companies">, asked: readonly Condition[]): Promise<Set<Condition>> {
  const found = new Set<Condition>();
  for (const condition of new Set(asked)) if (await CHECKS[condition](ctx, companyId)) found.add(condition);
  return found;
}
