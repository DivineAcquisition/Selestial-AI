/**
 * Whether a change matters to one company, from its own records, at the moment it is asked. A service notice goes only
 * where this is true, so nobody is told to act on something they don't have, or have already dealt with.
 */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { capabilityOn } from "../booking/capabilities";
import type { Definition } from "../booking/definition";
import { pairPolicyId, policyIdFor } from "../booking/logic";
import { bookingSettingsOf, type BookingSettings } from "../booking/settings";
import type { Condition } from "./schema";

type Ctx = QueryCtx | MutationCtx;

/** A company has a handful of forms. This many are read, newest first. */
const FORMS = 20;

/**
 * Whether something a customer can book on this form has no payment chosen for it, so the default is what they pay. Only
 * what the page shows counts: a hidden service or offer sells nothing, two-visit offers show while the booking rules allow
 * them, and a page with no visible service takes no bookings at all. A plan is paid as the service it was chosen on.
 */
export function paysTheDefault(def: Pick<Definition, "services" | "behavior">, settings: Pick<BookingSettings, "capabilities">): boolean {
  if (def.behavior.mode !== "instant") return false;
  const services = def.services.offered.filter((service) => !service.hidden);
  if (!services.length) return false;
  const pairs = capabilityOn(settings, "pairs") ? (def.services.pairs ?? []).filter((pair) => !pair.hidden) : [];
  return services.some((service) => policyIdFor(def, service.serviceKey) === null) || pairs.some((pair) => pairPolicyId(def, pair) === null);
}

/** A live form that books instantly and takes the default payment. Where customers ask for a preferred time, nothing is ever charged. */
async function instantFormOnDefault(ctx: Ctx, company: Doc<"companies">): Promise<boolean> {
  const settings = await bookingSettingsOf(ctx, company);
  if (settings.scheduling.mode !== "capacity") return false;
  const forms = ctx.db
    .query("bookingExperiences")
    .withIndex("by_company_status", (q) => q.eq("companyId", company._id).eq("status", "published"))
    .order("desc");
  let read = 0;
  for await (const form of forms) {
    if ((read += 1) > FORMS) return false;
    const live = await liveVersion(ctx, form);
    if (live && paysTheDefault(live, settings)) return true;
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

const CHECKS: Record<Condition, (ctx: Ctx, company: Doc<"companies">) => Promise<boolean>> = { instant_form_default_payment: instantFormOnDefault };

/** Which of these are true of the company now. */
export async function conditionsOf(ctx: Ctx, company: Doc<"companies">, asked: readonly Condition[]): Promise<Set<Condition>> {
  const found = new Set<Condition>();
  for (const condition of new Set(asked)) if (await CHECKS[condition](ctx, company)) found.add(condition);
  return found;
}
