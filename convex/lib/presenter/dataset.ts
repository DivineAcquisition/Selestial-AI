/**
 * Juniper Cleaning Co., the fictional company every presenter demo shows (docs/presenter/01-dataset.md).
 *
 * Everything here is invented. Names are made up; email addresses are on example.com, which can never receive
 * mail; phone numbers are in the 555-0100 to 555-0199 range reserved for fiction. No record is copied from a
 * customer of Selestial. Dates are not stored here: the seed places every visit relative to the day the demo is
 * reset (its anchor day), on the company's own clock, so "tomorrow" in the demo is always tomorrow.
 *
 * Changing anything here changes what a reset builds: bump SEED_VERSION, so readiness can tell a run made from
 * an older dataset.
 */
export const SEED_VERSION = "juniper-2026-12-06.1";

export const COMPANY = {
  name: "Juniper Cleaning Co.",
  timezone: "America/Chicago",
  location: "Austin, TX",
  areas: "Austin, West Lake Hills, Rollingwood",
  /** The ZIP codes Juniper serves. */
  serviceAreas: ["78701", "78702", "78703", "78704", "78705", "78745", "78746", "78751", "78756", "78757"],
  /** Monday to Saturday, 8:00 to 20:00 (offices are cleaned after they close), and Sunday 10:00 to 16:00 for rental turnovers. */
  hours: [{ weekday: 0, startMinute: 10 * 60, endMinute: 16 * 60 }, ...[1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMinute: 8 * 60, endMinute: 20 * 60 }))],
  senderName: "Juniper Cleaning",
  supportEmail: "hello@juniper-cleaning.example.com",
} as const;

/** A fictional US number: +1, the area code, then 555-01NN. */
export function fictionalPhone(area: "512" | "737" | "254", n: number): string {
  if (n < 0 || n > 99) throw new Error("Fictional numbers run from 555-0100 to 555-0199.");
  return `+1${area}55501${String(n).padStart(2, "0")}`;
}

export function exampleEmail(name: string): string {
  return `${name.toLowerCase().replace(/[^a-z]+/g, ".").replace(/^\.|\.$/g, "")}@example.com`;
}

// ── Services ─────────────────────────────────────────────────────────────────────────────────────

export type ServiceSeed = {
  key: "standard" | "deep" | "office" | "turnover";
  name: string;
  category: "residential" | "commercial" | "short_term_rental";
  summary: string;
  /** Fixed price, or base price for bedrooms and bathrooms, in cents. */
  baseCents: number;
  perBedroomCents?: number;
  perBathroomCents?: number;
  minutes: number;
  skills: string[];
};

export const SERVICES: readonly ServiceSeed[] = [
  { key: "standard", name: "Standard home clean", category: "residential", summary: "Kitchen, bathrooms, dusting, floors and the living areas, every visit.", baseCents: 12000, perBedroomCents: 2000, perBathroomCents: 2500, minutes: 150, skills: [] },
  { key: "deep", name: "Deep clean", category: "residential", summary: "Everything in a standard clean, plus baseboards, inside the microwave, cabinet fronts and detailed bathrooms.", baseCents: 22000, perBedroomCents: 3500, perBathroomCents: 4000, minutes: 240, skills: ["deep_clean"] },
  { key: "office", name: "Office clean", category: "commercial", summary: "Desks, kitchens, restrooms, trash and floors for small offices, after hours.", baseCents: 26000, minutes: 180, skills: ["commercial"] },
  { key: "turnover", name: "Rental turnover", category: "short_term_rental", summary: "A full reset between guests: linens, restock, bathrooms, kitchen and a photo report.", baseCents: 14500, minutes: 120, skills: ["turnover"] },
];

// ── Cleaners ─────────────────────────────────────────────────────────────────────────────────────

export type CleanerSeed = {
  name: string;
  phone: string;
  engagement: "contractor" | "employee";
  skills: string[];
  areas: string[];
  /** Weekdays (0 Sunday) they work: 8:00 to 18:00, to 20:30 for a cleaner who does offices, 10:00 to 16:00 on Sunday. */
  days: number[];
  /** Share of the visit price in basis points, or an hourly rate in cents for an employee. */
  pay: { kind: "share"; shareBps: number } | { kind: "hourly"; hourlyCents: number };
};

const CENTRAL = ["78701", "78702", "78703", "78704", "78705"];
const SOUTH = ["78704", "78745", "78746"];
const NORTH = ["78705", "78751", "78756", "78757"];

export const CLEANERS: readonly CleanerSeed[] = [
  { name: "Rosa Delgado", phone: fictionalPhone("737", 1), engagement: "contractor", skills: ["deep_clean", "turnover"], areas: [...CENTRAL, ...SOUTH], days: [1, 2, 3, 4, 5], pay: { kind: "share", shareBps: 5000 } },
  { name: "Marcus Bell", phone: fictionalPhone("737", 2), engagement: "employee", skills: ["commercial"], areas: [...CENTRAL, ...NORTH], days: [1, 2, 3, 4, 5], pay: { kind: "hourly", hourlyCents: 2200 } },
  { name: "Priya Natarajan", phone: fictionalPhone("737", 3), engagement: "contractor", skills: ["deep_clean"], areas: [...NORTH, "78703"], days: [1, 2, 3, 4, 5, 6], pay: { kind: "share", shareBps: 5000 } },
  { name: "Ana Ruiz", phone: fictionalPhone("737", 4), engagement: "contractor", skills: ["turnover"], areas: [...SOUTH, "78701", "78702"], days: [0, 1, 2, 3, 4, 5, 6], pay: { kind: "share", shareBps: 4800 } },
  { name: "Devon Clarke", phone: fictionalPhone("737", 5), engagement: "employee", skills: ["commercial", "deep_clean"], areas: [...CENTRAL, ...SOUTH, ...NORTH], days: [1, 2, 3, 4, 5], pay: { kind: "hourly", hourlyCents: 2100 } },
  { name: "Lena Okafor", phone: fictionalPhone("737", 6), engagement: "contractor", skills: ["deep_clean"], areas: [...CENTRAL, ...SOUTH], days: [2, 3, 4, 5, 6], pay: { kind: "share", shareBps: 5000 } },
  { name: "Sam Whitaker", phone: fictionalPhone("737", 7), engagement: "contractor", skills: [], areas: [...CENTRAL, ...NORTH], days: [1, 2, 3, 4, 5, 6], pay: { kind: "share", shareBps: 4500 } },
  { name: "Mei Chen", phone: fictionalPhone("737", 8), engagement: "contractor", skills: ["turnover"], areas: [...SOUTH, ...CENTRAL], days: [1, 3, 5, 6], pay: { kind: "share", shareBps: 4500 } },
];

// ── Clients and their properties ─────────────────────────────────────────────────────────────────

export type ClientSeed = {
  name: string;
  kind: "home" | "short_term_rental" | "commercial";
  propertyKind: "home" | "short_term_rental" | "commercial" | "office";
  phone: string;
  email: string;
  line1: string;
  postalCode: string;
  bedrooms?: number;
  bathrooms?: number;
  /** How often they are cleaned: weekly, every other week, monthly or once. */
  cadence: "weekly" | "biweekly" | "monthly" | "once";
  service: ServiceSeed["key"];
  /** The cleaner they usually get, by index in CLEANERS. */
  usual: number;
  /** Weekday (0 Sunday) and local start time of their regular visit. */
  weekday: number;
  startMinute: number;
  notes?: string;
};

const home = (n: number, name: string, line1: string, postalCode: string, bedrooms: number, bathrooms: number, cadence: ClientSeed["cadence"], usual: number, weekday: number, startMinute: number, service: ClientSeed["service"] = "standard", notes?: string): ClientSeed => ({
  name,
  kind: "home",
  propertyKind: "home",
  phone: fictionalPhone("512", n),
  email: exampleEmail(name),
  line1,
  postalCode,
  bedrooms,
  bathrooms,
  cadence,
  service,
  usual,
  weekday,
  startMinute,
  notes,
});

export const CLIENTS: readonly ClientSeed[] = [
  home(10, "Dana Whitfield", "1204 Juniper Hollow Ln", "78704", 3, 2, "biweekly", 0, 2, 9 * 60, "standard", "Two cats. Please keep the back door closed."),
  home(11, "Marcus & Elena Park", "4511 Shoal Creek Blvd", "78756", 4, 3, "weekly", 2, 1, 10 * 60),
  home(12, "Olivia Hart", "707 W Lynn St", "78703", 2, 2, "biweekly", 0, 3, 13 * 60),
  home(13, "Grant Okonkwo", "2310 S 5th St", "78704", 3, 2, "monthly", 5, 4, 9 * 60, "deep"),
  home(14, "Sofia Martinez", "1602 Alta Vista Ave", "78704", 3, 2, "weekly", 0, 5, 9 * 60),
  home(15, "Beth & Tom Lindqvist", "5203 Westlake Dr", "78746", 5, 4, "biweekly", 5, 2, 13 * 60),
  home(16, "Jasmine Cole", "908 E 13th St", "78702", 2, 1, "biweekly", 6, 1, 14 * 60),
  home(17, "Henry Abbott", "3417 Hampton Rd", "78705", 3, 2, "monthly", 2, 5, 13 * 60),
  home(18, "Nadia Rahman", "1110 Kinney Ave", "78704", 2, 2, "weekly", 5, 3, 9 * 60),
  home(19, "Chris & Pat Morales", "6812 Bradley Dr", "78757", 4, 2, "biweekly", 6, 4, 10 * 60),
  home(20, "Lucy Fairbanks", "2004 Bluebonnet Ln", "78704", 3, 2, "once", 5, 6, 9 * 60, "deep"),
  home(21, "Wei Zhang", "4400 Avenue D", "78751", 3, 2, "biweekly", 2, 2, 10 * 60),
  home(22, "Amara Nwosu", "1717 Newning Ave", "78704", 4, 3, "weekly", 0, 4, 13 * 60),
  home(23, "Ryan Delacroix", "811 W 34th St", "78705", 2, 1, "monthly", 6, 1, 9 * 60),
  home(24, "Isabel Ortega", "3205 Lafayette Ave", "78702", 3, 2, "biweekly", 6, 5, 10 * 60),
  home(25, "Theo & June Bergstrom", "101 Rollingwood Dr", "78746", 5, 4, "weekly", 5, 2, 9 * 60, "standard", "Gate code is with the office."),
  home(26, "Maya Patel", "2809 Wooldridge Dr", "78703", 3, 3, "biweekly", 0, 1, 13 * 60),
  home(27, "Noah Fischer", "5501 Woodrow Ave", "78756", 2, 2, "once", 2, 3, 13 * 60, "deep"),
  home(28, "Claire Dubois", "1306 Ethel St", "78704", 3, 2, "biweekly", 5, 5, 13 * 60),
  home(29, "Gabriel Santos", "4719 Avenue H", "78751", 3, 2, "monthly", 6, 6, 10 * 60),
  // Offices and commercial sites.
  { name: "Lakeline Dental Studio", kind: "commercial", propertyKind: "office", phone: fictionalPhone("512", 40), email: "office@lakeline-dental.example.com", line1: "600 Congress Ave, Suite 210", postalCode: "78701", cadence: "weekly", service: "office", usual: 1, weekday: 2, startMinute: 17 * 60 },
  { name: "Brightpath Architects", kind: "commercial", propertyKind: "office", phone: fictionalPhone("512", 41), email: "admin@brightpath.example.com", line1: "1100 E 6th St, Floor 2", postalCode: "78702", cadence: "weekly", service: "office", usual: 4, weekday: 4, startMinute: 17 * 60 },
  { name: "Cedar & Oak Coworking", kind: "commercial", propertyKind: "office", phone: fictionalPhone("512", 42), email: "hello@cedaroak.example.com", line1: "2500 S Lamar Blvd", postalCode: "78704", cadence: "weekly", service: "office", usual: 1, weekday: 5, startMinute: 16 * 60 },
  { name: "Northloop Pilates", kind: "commercial", propertyKind: "commercial", phone: fictionalPhone("512", 43), email: "studio@northloop-pilates.example.com", line1: "5300 N Loop Blvd", postalCode: "78751", cadence: "biweekly", service: "office", usual: 4, weekday: 1, startMinute: 17 * 60 },
  { name: "Bluebird Bakery", kind: "commercial", propertyKind: "commercial", phone: fictionalPhone("512", 44), email: "owner@bluebird-bakery.example.com", line1: "1900 E Cesar Chavez St", postalCode: "78702", cadence: "weekly", service: "office", usual: 1, weekday: 3, startMinute: 15 * 60 },
  { name: "Riverside Law Group", kind: "commercial", propertyKind: "office", phone: fictionalPhone("512", 45), email: "frontdesk@riverside-law.example.com", line1: "98 San Jacinto Blvd, Suite 400", postalCode: "78701", cadence: "biweekly", service: "office", usual: 4, weekday: 5, startMinute: 17 * 60 },
  // Short-term rentals.
  { name: "Hill Country Stays (Kai Moreno)", kind: "short_term_rental", propertyKind: "short_term_rental", phone: fictionalPhone("512", 50), email: "kai@hillcountrystays.example.com", line1: "1508 Travis Heights Blvd", postalCode: "78704", bedrooms: 3, bathrooms: 2, cadence: "weekly", service: "turnover", usual: 3, weekday: 6, startMinute: 11 * 60 },
  { name: "Rainey Street Lofts (Ivy Chen)", kind: "short_term_rental", propertyKind: "short_term_rental", phone: fictionalPhone("512", 51), email: "ivy@raineylofts.example.com", line1: "70 Rainey St, Unit 1204", postalCode: "78701", bedrooms: 1, bathrooms: 1, cadence: "weekly", service: "turnover", usual: 3, weekday: 0, startMinute: 11 * 60 },
  { name: "Zilker Guesthouse (Omar Haddad)", kind: "short_term_rental", propertyKind: "short_term_rental", phone: fictionalPhone("512", 52), email: "omar@zilkerguest.example.com", line1: "2110 Barton Hills Dr", postalCode: "78704", bedrooms: 2, bathrooms: 1, cadence: "biweekly", service: "turnover", usual: 3, weekday: 4, startMinute: 11 * 60 },
  { name: "Eastside Bungalow (Rachel Kim)", kind: "short_term_rental", propertyKind: "short_term_rental", phone: fictionalPhone("512", 53), email: "rachel@eastsidebungalow.example.com", line1: "1201 Cedar Ave", postalCode: "78702", bedrooms: 2, bathrooms: 2, cadence: "biweekly", service: "turnover", usual: 7, weekday: 1, startMinute: 11 * 60 },
];

// ── Applicants ───────────────────────────────────────────────────────────────────────────────────

export type ApplicantSeed = { name: string; phone: string; stage: "invited" | "application_started" | "application_submitted" | "screening" | "interview" | "decision_pending" | "offer_sent" | "onboarding_handoff" | "closed"; note: string };

export const APPLICANTS: readonly ApplicantSeed[] = [
  { name: "Tasha Greene", phone: fictionalPhone("254", 1), stage: "application_submitted", note: "Four years of residential cleaning. Weekdays." },
  { name: "Luis Herrera", phone: fictionalPhone("254", 2), stage: "screening", note: "Office cleaning experience, evenings." },
  { name: "Brianna Scott", phone: fictionalPhone("254", 3), stage: "interview", note: "Interview booked; deep-clean experience." },
  { name: "Kofi Mensah", phone: fictionalPhone("254", 4), stage: "decision_pending", note: "Interviewed; strong references." },
  { name: "Hannah Lowe", phone: fictionalPhone("254", 5), stage: "invited", note: "Invited after a referral from Rosa." },
  { name: "Diego Alvarez", phone: fictionalPhone("254", 6), stage: "application_started", note: "Started the application, not finished." },
  { name: "Fatima Siddiqui", phone: fictionalPhone("254", 7), stage: "application_submitted", note: "Turnover experience with a property manager." },
  { name: "Jordan Blake", phone: fictionalPhone("254", 8), stage: "screening", note: "Available weekends." },
  { name: "Maya Thompson", phone: fictionalPhone("254", 9), stage: "interview", note: "Second interview requested by the owner." },
  { name: "Andre Dubois", phone: fictionalPhone("254", 10), stage: "closed", note: "Withdrew: took a full-time role." },
  { name: "Grace Liu", phone: fictionalPhone("254", 11), stage: "offer_sent", note: "Offer approved and sent; waiting on her answer." },
  { name: "Elena Petrova", phone: fictionalPhone("254", 12), stage: "onboarding_handoff", note: "Hired; finishing onboarding before her first visit." },
];

// ── The schedule ─────────────────────────────────────────────────────────────────────────────────

/** How many days of history and of upcoming work the seed builds around the anchor day. */
export const HISTORY_DAYS = 28;
export const UPCOMING_DAYS = 14;

/** Whether a client with this cadence has a visit on the given day (days counted from the anchor day). */
export function visitOn(client: ClientSeed, offset: number, weekdayOfOffset: number): boolean {
  if (client.weekday !== weekdayOfOffset) return false;
  const week = Math.floor((offset + 70) / 7);
  if (client.cadence === "weekly") return true;
  if (client.cadence === "biweekly") return week % 2 === CLIENTS.indexOf(client) % 2;
  if (client.cadence === "monthly") return week % 4 === CLIENTS.indexOf(client) % 4;
  // A one-time clean: one visit, in the week after the anchor day.
  return offset > 0 && offset <= 7;
}

/** The price of a client's visit, in cents, from the service's published pricing. */
/** A cleaner's working windows for the week, as availability.setWeek takes them. */
export function windowsOf(cleaner: CleanerSeed): { weekday: number; startMinute: number; endMinute: number }[] {
  return cleaner.days.map((weekday) => (weekday === 0 ? { weekday, startMinute: 10 * 60, endMinute: 16 * 60 } : { weekday, startMinute: 8 * 60, endMinute: cleaner.skills.includes("commercial") ? 20 * 60 + 30 : 18 * 60 }));
}

export function serviceOf(client: ClientSeed): ServiceSeed {
  return SERVICES.find((row) => row.key === client.service)!;
}

/** What the cleaner is paid for a visit at this price and length, in cents. */
export function payOf(cleaner: CleanerSeed, priceCents: number, minutes: number): number {
  return cleaner.pay.kind === "share" ? Math.round((priceCents * cleaner.pay.shareBps) / 10_000) : Math.round((cleaner.pay.hourlyCents * minutes) / 60);
}

export function priceOf(client: ClientSeed): number {
  const service = SERVICES.find((row) => row.key === client.service)!;
  const extraBedrooms = Math.max(0, (client.bedrooms ?? 1) - 1);
  const extraBathrooms = Math.max(0, (client.bathrooms ?? 1) - 1);
  return service.baseCents + extraBedrooms * (service.perBedroomCents ?? 0) + extraBathrooms * (service.perBathroomCents ?? 0);
}
