/**
 * Background location of typed addresses, for coverage circles. See convex/coverage.ts locateProperty.
 */
import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { normalizePostalCode } from "./coverage";
import { businessSettingsOf } from "./settings/business";

/**
 * Called after a property's address is saved. When the company has coverage circles and the address has
 * no map location, it is looked up in the background (lib/geocode.ts). Nothing is sent anywhere when the
 * company has no circles, or the address came from address search with its location.
 */
export async function locateIfNeeded(ctx: MutationCtx, propertyId: Id<"properties">, force = false): Promise<boolean> {
  const property = await ctx.db.get(propertyId);
  if (!property) return false;
  const company = await ctx.db.get(property.companyId);
  if (!company) return false;
  const settings = businessSettingsOf(company);
  if (settings.radii.length === 0 && !force) return false;
  if (typeof property.address.lat === "number" && typeof property.address.lng === "number") return false;
  // A ZIP already served or excluded decides without a location.
  const zip = normalizePostalCode(property.address.postalCode);
  if (!force && (settings.serviceAreas.includes(zip) || settings.excludedAreas.includes(zip))) return false;
  await ctx.scheduler.runAfter(0, internal.coverage.locateProperty, { propertyId });
  return true;
}

