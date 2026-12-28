/** The towns a company works in, in words a search understands. */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { readProfile } from "../compliance/profile";
import { prospectingArea } from "./area";
import { stateCode } from "./schedule";

export type Place = { city?: string; state: string };

/** Where to look for businesses: the company's own town and the places its radius circles are named after. */
export async function placesFor(ctx: QueryCtx | MutationCtx, company: Doc<"companies">): Promise<Place[]> {
  const out: Place[] = [];
  const add = (city: string | undefined, state: string | null) => {
    if (!state) return;
    const key = `${(city ?? "").toLowerCase()}|${state}`;
    if (!out.some((p) => `${(p.city ?? "").toLowerCase()}|${p.state}` === key)) out.push({ ...(city ? { city } : {}), state });
  };
  const identity = (await readProfile(ctx, company._id)).identity;
  if (identity.address?.city || identity.address?.region) add(identity.address.city?.trim() || undefined, stateCode(identity.address.region));
  const area = prospectingArea(company, { excludedPostalCodes: [] });
  for (const radius of area.radii) {
    const match = /^\s*([^,]{2,60}),\s*([A-Za-z .]{2,30})\s*$/.exec(radius.label);
    if (match) add(match[1]!.trim(), stateCode(match[2]));
  }
  return out.slice(0, 10);
}
