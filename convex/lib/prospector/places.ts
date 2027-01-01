/** The towns a company works in, in words a search understands. */
import type { Doc } from "../../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../../_generated/server";
import { readProfile } from "../compliance/profile";
import { prospectingArea } from "./area";
import { stateCode } from "./schedule";

export type Place = { city?: string; state: string };

/**
 * Where to look for businesses: the towns a campaign names (`wanted`: "Baytown", "Baytown, TX"), or, when it names none,
 * the company's own town and the places its radius circles are named after. A ZIP code or a county isn't a town a search
 * understands, so a campaign that names only those looks everywhere the company works. The service area is checked on
 * every business found, whatever town it was found in.
 */
export async function placesFor(ctx: QueryCtx | MutationCtx, company: Doc<"companies">, wanted: readonly string[] = []): Promise<Place[]> {
  const out: Place[] = [];
  const add = (city: string | undefined, state: string | null) => {
    if (!state) return;
    const key = `${(city ?? "").toLowerCase()}|${state}`;
    if (!out.some((p) => `${(p.city ?? "").toLowerCase()}|${p.state}` === key)) out.push({ ...(city ? { city } : {}), state });
  };
  const identity = (await readProfile(ctx, company._id)).identity;
  if (identity.address?.city || identity.address?.region) add(identity.address.city?.trim() || undefined, stateCode(identity.address.region));
  const home = stateCode(identity.address?.region) ?? null;
  const named: Place[] = [];
  for (const entry of wanted) {
    const [town, state] = entry.split(",").map((part) => part.trim());
    if (!town || /\d/.test(town) || /\bcounty$/i.test(town)) continue;
    const code = state ? stateCode(state.replace(/\s*\d{5}.*$/, "")) : home;
    if (code && !named.some((p) => p.city?.toLowerCase() === town.toLowerCase() && p.state === code)) named.push({ city: town, state: code });
  }
  if (named.length) return named.slice(0, 10);
  const area = prospectingArea(company, { excludedPostalCodes: [] });
  for (const radius of area.radii) {
    const match = /^\s*([^,]{2,60}),\s*([A-Za-z .]{2,30})\s*$/.exec(radius.label);
    if (match) add(match[1]!.trim(), stateCode(match[2]));
  }
  return out.slice(0, 10);
}
