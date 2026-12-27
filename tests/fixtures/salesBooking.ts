/**
 * A made-up repeating booking as the booking workspace reads it, priced by the real engine: for the screen tests
 * (src/components/app/sales/sales.test.tsx) and the visual check (tests/visual/app-entry.tsx).
 */
import type { Id } from "../../convex/_generated/dataModel";
import { quote } from "../../convex/lib/services/engine";
import { blankSpec, type Spec } from "../../convex/lib/services/spec";

export const spec: Spec = {
  ...blankSpec("residential"),
  name: "Standard clean",
  summary: "A full clean of the living areas, kitchen and bathrooms.",
  included: [
    { id: "counters", label: "Wipe kitchen counters", section: "Kitchen", requiresPhoto: false },
    { id: "floors", label: "Vacuum and mop floors", section: "Whole home", requiresPhoto: false },
  ],
  excluded: ["Inside the oven"],
  pricing: { method: "bed_bath", baseCents: 12000, includedBedrooms: 1, includedBathrooms: 1, perBedroomCents: 2000, perBathroomCents: 2500, perHalfBathCents: 1000, baseLaborMinutes: 120, perBedroomMinutes: 30, perBathroomMinutes: 30, perHalfBathMinutes: 15 },
  modifiers: { ...blankSpec("residential").modifiers, recurring: { enabled: true, options: [{ schedule: "every_14_days", discount: { kind: "percent", value: 10 } }] } },
};
export const deep: Spec = { ...spec, name: "Deep clean", summary: "Top to bottom, inside cabinets and appliances." };
export const visit = (s: Spec, schedule?: "every_14_days") => {
  const q = quote(s, { bedrooms: 3, bathrooms: 2, ...(schedule ? { schedule } : {}) });
  return { serviceKey: s.name, name: s.name, version: 1, outcome: q.outcome, reasons: q.reasons, totalCents: q.totalCents, per: q.per, lines: q.lines, includedScope: q.includedScope, extras: q.extras, time: q.time, warnings: q.warnings, missing: q.missing, str: q.str };
};

export const draftId = "draft1" as Id<"salesDrafts">;
const customer = { _id: "cust1", name: "Dana Whitfield", email: "dana@example.com", phone: "512-555-0100", kind: "home", status: "active" };
const property = { _id: "prop1", customerId: "cust1", label: null, address: { line1: "12 Elm St", city: "Austin", region: "TX", postalCode: "78701" }, status: "active", kind: "home" };

export function bookingData() {
  const ongoing = visit(spec, "every_14_days");
  const first = visit(deep);
  return {
    "sales:draft": {
      draft: { _id: draftId, mode: "booking", segment: "residential", bookingKind: "recurring", customerId: "cust1", propertyId: "prop1", revision: 4, updatedAt: Date.UTC(2027, 2, 1, 15), status: "open", createdBy: "m1", updatedBy: "m1", body: { service: { key: "standard", input: { bedrooms: 3, bathrooms: 2 } }, firstVisit: { mode: "different", service: { key: "deep", input: { bedrooms: 3, bathrooms: 2 } } }, recurring: { cadence: { kind: "every_2_weeks", weekday: 2 }, billing: "per_visit" }, schedule: { date: "2027-03-02", arrivalMinute: 540, windowMinutes: 60 }, payment: { policy: "deposit", depositCents: 5000 }, notes: { cleaner: "Gate code given day before" } } },
      customer,
      properties: [property],
      opportunity: null,
      createdBy: "Jordan (office)",
      updatedBy: "Jordan (office)",
      catalog: [
        { key: "standard", name: "Standard clean", category: "residential", spec, version: 1 },
        { key: "deep", name: "Deep clean", category: "residential", spec: deep, version: 1 },
      ],
      timezone: "America/Chicago",
      role: "office",
      serviceAreas: ["78701"],
      coverage: { serviceAreas: ["78701"], excludedAreas: [], radii: [] },
      canOverrideCoverage: true,
      hours: [],
    },
    "sales:price": {
      mode: "booking",
      visit: ongoing,
      first,
      firstNote: "The first visit is a Deep clean; visits after it are Standard clean.",
      recurringNote: null,
      cadence: "Every 2 weeks on Tuesday",
      firstCents: first.totalCents,
      ongoingCents: ongoing.totalCents,
      dueNowCents: 5000,
      dueLaterCents: (first.totalCents ?? 0) - 5000,
      override: null,
      startsAt: Date.UTC(2027, 2, 2, 15),
      endsAt: Date.UTC(2027, 2, 2, 19),
      crew: 1,
      durationMinutes: 240,
      capacity: { state: "fits", freeCleaners: 3, promised: 1, crew: 1, why: "2 cleaners free after other commitments; this visit needs 1.", blockers: [] },
      inServiceArea: true,
      needs: [{ key: "contact", section: "customer", label: "Add an email or mobile number to send links to", blocking: false }],
      contribution: null,
    },
    "sales:customerContext": { visits: [], quotes: [], bookings: [], plans: [] },
    "cleaners:list": [{ _id: "c1", name: "Ana Ruiz" }],
    "bookings:forDraft": null,
  };
}
