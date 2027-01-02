/**
 * A cleaning company in Montgomery County, Maryland with something in each of Prospector's five views, for the journeys
 * (tests/journey/prospector-views.journey.ts). Every business, agency and person is invented, on `.example` domains.
 */
import { api, internal } from "../convex/_generated/api";
import type { Id } from "../convex/_generated/dataModel";
import { noticeOf } from "../convex/lib/directory/samGov";
import { nameKeyOf } from "../convex/lib/prospector/fit";
import { places, record, RELEASE, samRow } from "./directoryHarness";
import { newOwner } from "./onboardingHarness";
import type { Journey } from "./journey/journey";

const DAY = 24 * 60 * 60 * 1000;
export const ROCKVILLE = { lat: 39.084, lng: -77.153 };
const NAMED = [
  ["Linden Dental Studio", "dental_clinic", "7712 Alder Lane", "Bethesda", "20814", 0.02, 0.01],
  ["Cedar Park Residences", "apartment", "118 Cedar Park Way", "Rockville", "20850", 0.01, -0.012],
  ["Montrose Athletic Club", "gym", "40 Montrose Crossing", "Bethesda", "20852", 0.004, 0.006],
  ["Stonebridge Offices", "corporate_or_business_office", "2200 Stonebridge Court", "Chevy Chase", "20815", -0.03, 0.02],
  ["Juniper Grove Academy", "preschool", "9 Juniper Grove Road", "Silver Spring", "20901", -0.02, 0.06],
  ["Lark Medical Group", "outpatient_care_facility", "610 Lark Avenue", "Rockville", "20850", 0.012, 0.018],
  ["Haven Property Group", "real_estate_service", "88 Haven Street", "Gaithersburg", "20877", 0.05, -0.04],
  ["The Long Name Center for Integrative Family Medicine, Physical Therapy and Wellness at Rockville Town Square", "outpatient_care_facility", "1 Town Square", "Rockville", "20850", 0.001, 0.001],
] as const;
const KINDS = ["dental_clinic", "gym", "restaurant", "attorney_or_law_firm", "outpatient_care_facility", "preschool", "christian_place_of_worship", "auto_dealer", "hotel", "manufacturer"];
const WORDS = ["Alder", "Birch", "Copper", "Dogwood", "Elmwood", "Fernbank", "Glen", "Hollow", "Iris", "Jasper", "Kestrel", "Larch", "Maple", "Newbridge", "Oriole", "Prospect", "Quarry", "Ridge", "Sycamore", "Thistle"];
const TRADE: Record<string, string> = { dental_clinic: "Dental", gym: "Fitness", restaurant: "Kitchen", attorney_or_law_firm: "Law Firm", outpatient_care_facility: "Clinic", preschool: "Preschool", christian_place_of_worship: "Church", auto_dealer: "Motors", hotel: "Inn", manufacturer: "Works" };

export async function montgomery(j: Journey, options: { directory?: boolean; bids?: boolean; signals?: boolean; more?: number } = {}) {
  const { directory = true, bids = true, signals = true, more = 60 } = options;
  const owner = await newOwner(j.t, { plan: "operate", stripe: j.stripe, name: "Potomac Office Care" });
  const { companyId } = owner;
  await j.t.run(async (ctx) => {
    for (const row of await ctx.db.query("companySetups").collect()) await ctx.db.delete(row._id);
    const company = (await ctx.db.get(companyId))!;
    await ctx.db.patch(companyId, { timezone: "America/New_York", businessSettings: { ...(company.businessSettings ?? {}), serviceAreas: [], excludedAreas: [], radii: [{ id: "base", label: "Rockville, MD", ...ROCKVILLE, miles: 15 }] } });
  });
  await owner.as.mutation(api.compliance.updateIdentity, { companyId, tradingName: "Potomac Office Care", address: { line1: "100 Test Plaza", city: "Rockville", region: "MD", postalCode: "20850", country: "US" } });
  if (directory) {
    const made = [
      ...NAMED.map(([name, kind, street, city, zip, lat, lng]) => record({ name, kind, primary: kind === "real_estate_service" ? "property_management" : kind, street, city, zip, state: "MD", lat: ROCKVILLE.lat + lat, lng: ROCKVILLE.lng + lng, ...(name.startsWith("The Long") ? { site: null, phone: null } : {}) })),
      ...Array.from({ length: more }, (_, i) => record({ name: `${WORDS[i % WORDS.length]} ${i >= WORDS.length ? `${WORDS[(i * 7) % WORDS.length]} ` : ""}${TRADE[KINDS[i % KINDS.length]!]}`, kind: KINDS[i % KINDS.length]!, street: `${i + 10} Main Street`, city: "Rockville", zip: "20850", state: "MD", lat: ROCKVILLE.lat + 0.03 + (i % 11) * 0.008, lng: ROCKVILLE.lng - 0.03 - (i % 9) * 0.009 })),
    ];
    const found = places(made);
    const loadId = await j.t.mutation(internal.directory.startLoad, { release: RELEASE });
    await j.t.mutation(internal.directory.putPlaces, { loadId, places: found });
    for (const key of new Set(found.map((place) => place.area))) {
      const counts: Record<string, number> = {};
      for (const place of found.filter((one) => one.area === key)) counts[place.segment] = (counts[place.segment] ?? 0) + 1;
      await j.t.mutation(internal.directory.finishArea, { loadId, key, counts, regions: ["MD"] });
    }
    await j.t.mutation(internal.directory.finishLoad, { loadId, received: made.length, kept: found.length, rejected: {} });
  }
  const now = Date.now();
  if (bids) {
    const iso = (at: number) => new Date(at).toISOString().replace(/\.\d+Z$/, "Z");
    const at = { city: { name: "Rockville" }, state: { code: "MD" }, zip: "20850" };
    const rows = [
      samRow({ noticeId: "wc27", solicitationNumber: "TEST-WC-27", title: "Janitorial services, Westfield Civic Center", fullParentPathName: "TEST AGENCY.WESTFIELD FIELD OFFICE", postedDate: iso(now - 9 * DAY).slice(0, 10), responseDeadLine: iso(now + 12 * DAY), placeOfPerformance: at }),
      samRow({ noticeId: "bl04", solicitationNumber: "TEST-BL-04", title: "Custodial services, Briarwood Library", fullParentPathName: "TEST AGENCY.BRIARWOOD OFFICE", postedDate: iso(now - 4 * DAY).slice(0, 10), responseDeadLine: iso(now + 24 * DAY), placeOfPerformance: at }),
      samRow({ noticeId: "an11", solicitationNumber: "TEST-AN-11", title: "Janitorial services, Annex", fullParentPathName: "TEST AGENCY.ANNEX OFFICE", postedDate: iso(now - 2 * DAY).slice(0, 10), responseDeadLine: iso(now + 9 * DAY).slice(0, 10), placeOfPerformance: at, typeOfSetAsideDescription: null }),
    ];
    await j.t.mutation(internal.directory.saveNotices, { at: now, notices: rows.flatMap((row) => noticeOf(row, now) ?? []) });
    await j.t.mutation(internal.directory.noteNotices, { at: now, received: 3, kept: 3 });
  }
  if (signals) {
    await j.t.run(async (ctx) => {
      const researchId = await ctx.db.insert("publicResearchRuns", { companyId, agent: "prospector", provider: "claude", question: "Test", location: "Rockville, MD", cacheKey: "test", state: "done", findings: [], options: { domains: [], excludeDomains: [], includeX: false }, attempts: 1, createdAt: now } as never);
      const day = (ago: number) => new Date(now - ago * DAY).toISOString().slice(0, 10);
      for (const row of [
        { kind: "openings", name: "Linden Dental Studio", fact: "A second clinic opens in February. The expansion may create a need for recurring cleaning.", publishedOn: day(3), sourceUrl: "https://news.example/linden", sourceName: "Practice announcement" },
        { kind: "expansions", name: "Cedar Park Residences", fact: "Two new buildings are leasing now.", publishedOn: day(5), sourceUrl: "https://news.example/cedar", sourceName: "Leasing bulletin" },
      ])
        await ctx.db.insert("prospectorSpotted", { companyId, key: row.name, place: "Rockville, MD 20850", researchId, status: "new", at: now - DAY, ...row } as never);
    });
  }
  return { ...owner, companyId };
}

/** One business that wrote back, with the emails behind it, as the send path and the inbox leave them. */
export async function wroteBack(j: Journey, owner: { as: ReturnType<Journey["t"]["withIdentity"]>; companyId: Id<"companies"> }, name = "Lark Medical Group", words = "Thanks for writing. What would weekly cleaning for two floors cost? Could someone come by next week?") {
  const { companyId } = owner;
  const placeId = await j.t.run(async (ctx) => (await ctx.db.query("directoryPlaces").withIndex("by_name", (q) => q.eq("nameKey", nameKeyOf(name))).first())!._id);
  const { organizationId } = await owner.as.mutation(api.prospectorDiscover.save, { companyId, placeId });
  const now = Date.now();
  await j.t.run(async (ctx) => {
    const contactId = await ctx.db.insert("prospectorContacts", { companyId, organizationId, name: "Dana Cole", title: "Practice Manager", role: "office_manager", roleBasis: "source", central: false, email: "dana@lark-medical.example", emailOrigin: "provider_found", verification: { result: "valid", provider: "hunter", checkedAt: now - 3 * DAY }, state: "replied", source: { kind: "hunter", at: now - 3 * DAY }, createdAt: now - 3 * DAY, updatedAt: now });
    const sequenceId = await ctx.db.insert("prospectorSequences", { companyId, organizationId, contactId, state: "answering", sent: 1, replyKey: "0".repeat(32), angle: "walkthrough_proposal", factIds: [], startedAt: now - 2 * DAY, updatedAt: now });
    const base = { companyId, sequenceId, organizationId, contactId, subject: "Cleaning for Lark Medical Group" };
    await ctx.db.insert("prospectorMessages", { ...base, direction: "out", step: 1, kind: "first", body: "Hi Dana,\n\nWe clean medical offices near Rockville. Would a short walkthrough be useful?\n\nPotomac Office Care", state: "sent", sentAt: now - 2 * DAY, to: "dana@lark-medical.example", createdAt: now - 2 * DAY });
    await ctx.db.insert("prospectorMessages", { ...base, direction: "in", step: 1, kind: "reply", body: words, state: "received", receivedAt: now - 60_000, from: "dana@lark-medical.example", category: "pricing", summary: "Asked what weekly cleaning would cost.", createdAt: now - 60_000 });
    await ctx.db.patch(organizationId, { stage: "replied", activeContactId: contactId, lastContactedAt: now - 2 * DAY, nextAction: "They asked for a price. Read it and hand it to Sales.", updatedAt: now });
  });
  return organizationId;
}
