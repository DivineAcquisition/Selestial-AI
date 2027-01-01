/**
 * What customers, cleaners and applicants see, for the homepage's "What your customers and cleaners see" section
 * and the "Why did it do that?" trace. Every screen is drawn by the product's own components (the cleaner link
 * pages' shell, the quote preview, the booking surface, the visit page, the run trace) from these fictional
 * records, so the site shows the real screens without a backend and without anyone's data.
 *
 * The records continue the homepage's one job: Jo called out of Thursday's 9 AM at 214 Oak Street, Priya
 * accepted the cover offer, and Erin asked Sales for a price on a three-bedroom, two-bath home. The company is
 * the fictional Alpha Cleaning, as in the walkthrough's quote. Nothing here is sent, booked or paid.
 */
import type { RunStep } from "../../../convex/lib/dispatch/run";
import { EXAMPLE_RECORDS, HOME_SECTIONS } from "./content";

export const EXAMPLE_COMPANY = "Alpha Cleaning";

/** The section: one task picker, the screens on the phones the work reaches. */
export const SEEN = {
  id: HOME_SECTIONS.seen,
  headline: "See it with your name on it.",
  lead: "One clean, from the first click to the last room. These are the pages your customer and your cleaner get.",
  /** The visitor's own company, typed into the phones. It stays in the page: nothing sends or stores it. */
  yours: {
    nameLabel: "Your company’s name",
    colorLabel: "Your color",
    colors: [
      { name: "Teal", hex: "#0f766e" },
      { name: "Rose", hex: "#d6336c" },
      { name: "Blue", hex: "#1f6fd6" },
      { name: "Orange", hex: "#ee7a1c" },
      { name: "Plum", hex: "#8a3ab9" },
    ],
    /** Only the pages a company can color are colored here: the booking form. Cleaner pages carry the name. */
    note: "Your booking form takes your name, colors and logo. Cleaners’ pages carry your name.",
    unsaved: "What you type here isn’t sent or saved.",
  },
  /** The street's three stops, dated from the records below (BOOKING.calendar, OFFER, visitDetail). */
  stops: [
    { id: "booking", when: "Monday, 12:00 PM", what: "Maya sees her price and books.", caption: "Your booking form on Maya’s phone: a Standard clean for her three-bedroom, two-bath home, $185." },
    { id: "offer", when: "Wednesday, 6:00 PM", what: "Jo calls out. Priya gets the offer.", caption: "The cleaner offer on Priya’s phone: Thursday at 9:00 AM, about 3.6 hours, $75.00 estimated pay, with Accept and Decline." },
    { id: "checklist", when: "Thursday, 9:04 AM", what: "Priya works through your list.", caption: "The job page on Priya’s phone once she checks in: your checklist, item by item, with a photo where you ask for one." },
  ],
  more: "See every page they get",
  moreHint: "Quotes, the whole booking form, a cleaner’s day and someone applying, filled in for a fictional company.",
  label: EXAMPLE_RECORDS,
  tabsLabel: "Whose phone",
  /** Shown under each phone: the screen is a picture of the page, not a page you can use here. */
  still: "A still of the real page. Nothing here is sent.",
  tabs: [
    {
      id: "cover",
      label: "A cleaner covers a job",
      title: "Priya takes the visit Jo can’t make.",
      body: "Dispatch texts Priya a link to the offer. She sees the time, the place and the pay, and answers with one tap. You get a note once the visit is covered.",
    },
    {
      id: "quote",
      label: "A customer gets a quote",
      title: "Erin gets a price she can act on.",
      body: "Sales replies by text with the price and two open times, and a link to the full quote. It shows what the price is made of, your terms, and the times that are open right now.",
    },
    {
      id: "booking",
      label: "Your booking form",
      title: "Customers book from your own form.",
      body: "Your logo, colors and words, with prices from the services you set. Put it on your website or send the link; new bookings arrive as records your agents can work on.",
    },
    {
      id: "day",
      label: "A cleaner’s day",
      title: "Priya’s Thursday, from offer to report.",
      body: "One link per task. The checklist opens when she checks in, photos go with the job, and her report goes to review. The address and the way in show only after she accepts.",
    },
    {
      id: "hiring",
      label: "Someone applies",
      title: "From application to first job.",
      body: "Recruiter answers applicants, books interviews and sends the offer you approve. Each step is a page the applicant can open from a text or email, and nobody is scheduled until you approve their readiness.",
    },
  ],
} as const;

export type SeenTab = (typeof SEEN.tabs)[number]["id"];

/** Thursday 9:00 AM in Austin: the visit Maya books and Priya later covers. */
const AT = Date.UTC(2027, 0, 7, 15, 0);

/** That visit as Dispatch holds it: 215 minutes (the engine's time for Maya's clean), one cleaner, $75 pay, answer by Wednesday 8 PM. */
export const COVER_JOB = {
  startsAt: AT,
  endsAt: AT + 215 * 60_000,
  serviceType: "Standard clean",
  arrivalWindowMinutes: 0,
  requiredCrew: 1,
  payCents: 7500,
  respondBy: Date.UTC(2027, 0, 7, 2, 0),
  timezone: "America/Chicago",
} as const;

/* ---------- A cleaner covers a job ---------- */

/** Priya's cover offer, in the words the offer page uses (src/components/cleaner/offer-page.tsx). */
export const OFFER = {
  cleanerFirstName: "Priya",
  title: "Cover needed",
  greeting: "Hi Priya. A job needs cover. Can you take it?",
  rows: [
    { label: "When", value: "Thu, Jan 7 at 9:00 AM" },
    { label: "How long", value: "about 3.6 hours" },
    { label: "The place", value: "3 bedrooms · 2 bathrooms · Dog at home" },
    { label: "Area", value: "Austin 78704" },
    { label: "Your role", value: "Solo job" },
    { label: "Estimated pay", value: "$75.00" },
  ],
  service: "Standard clean · what's included",
  scope: "Kitchen, bathrooms, bedrooms and living areas.\nFloors vacuumed and mopped, beds made, trash out.",
  needs: "Needs: pets OK",
  hidden: "The street address and how to get in are shown after you accept.",
  deadline: "Answer by Wed, Jan 6, 8:00 PM",
  left: "about 2 hours left",
  decline: "Decline",
  accept: "Accept job",
} as const;

/** The text that brought her there, and the owner's note once she accepted. */
export const COVER_TEXTS = {
  /** The cover offer text as Dispatch words it (convex/lib/dispatch/sms.ts): the area, never the street. */
  offerText: `${EXAMPLE_COMPANY}: cover needed. Standard clean, Thu, Jan 7 at 9:00 AM, about 3.6 hours. Austin 78704. Solo job. Est. pay $75.00. Answer by 8:00 PM Wed, Jan 6:`,
  link: "selestial.io/c/offer/…",
  /**
   * What the owner finds in Activity. An agent on Act and notify me also reports by email, but in one recap a day
   * (convex/lib/notify/catalog.ts agent_acted), so no email is drawn arriving the minute a cleaner accepts.
   */
  ownerChannel: "Activity",
  ownerFrom: "Selestial · Dispatch",
  ownerTitle: "Thursday’s 9 AM clean is covered",
  ownerBody: "Priya accepted the cover offer for 214 Oak Street. The customer keeps Thursday at 9 AM. Dispatch sent the offer on its own because cover offers are set to Act and notify me.",
  ownerWhen: "6:12 PM",
  join: "Priya taps Accept job",
} as const;

/* ---------- A customer gets a quote ---------- */

/** Erin's thread, ending on the link to her quote (the quote itself is the walkthrough's QuotePreview fixture). */
export const QUOTE_TEXTS = {
  from: "Erin L.",
  ask: "Hi! How much for a three-bedroom, two-bath home in 78701? Friday would be great.",
  reply: "A standard clean would be $185. We have Friday at 9 AM or 1 PM. Would either work for you? Your quote:",
  link: "selestial.io/c/quote/…",
  times: ["Friday, 9:00 AM", "Friday, 1:00 PM"],
  timesTitle: "Choose a time",
  timesNote: "These times are open right now. The time is held when your booking is requested, and confirmed when we tell you.",
} as const;

/* ---------- Your booking form ---------- */

/** A fictional company's face for the booking surface, in its own colors (not Selestial's violet). */
export const BOOKING_COMPANY = {
  name: EXAMPLE_COMPANY,
  phone: "(512) 555-0142",
  email: null,
  website: "alphacleaning.example",
  logoUrl: null,
  brandColor: "#0F766E",
  accentColor: "#14B8A6",
  texting: null,
} as const;

/**
 * Maya books Thursday's clean on Alpha Cleaning's form: the same visit the cover story follows. The price is
 * not written here: the screen works it out with the booking engine from the Standard clean template.
 */
export const BOOKING = {
  address: "alphacleaning.example/book",
  customer: { firstName: "Maya", lastName: "Reyes", email: "maya@example.com", phone: "+15125550187", postalCode: "78704" },
  home: { bedrooms: 3, bathrooms: 2 },
  service: { key: "standard", templateId: "res-standard" },
  /** Her answer to each question the service needs before it has a firm price. */
  answer: "Someone will be home to let the team in.",
  when: { startsAt: AT, date: "2027-01-07", label: "Thursday, January 7", windowLabel: "Starts at 9:00 AM" },
  place: { line1: "214 Oak Street", city: "Austin", region: "TX", postalCode: "78704" },
  reference: "B7C41E09",
  /**
   * The open times she sees: your hours, the notice and the time between starts are the booking defaults
   * (convex/lib/booking/settings.ts, capacity.ts), counted from Monday noon. One day is full and one time taken.
   */
  calendar: { now: Date.UTC(2027, 0, 4, 18, 0), full: ["2027-01-13"], taken: [Date.UTC(2027, 0, 7, 14, 0)] },
  stepsLabel: "Steps of the booking",
  steps: [
    { id: "location", screen: "location", label: "Her details", caption: "Maya’s ZIP code is one you serve, so the form asks who she is." },
    { id: "size", screen: "size", label: "Her home", caption: "Three bedrooms and two bathrooms: the size your prices use." },
    { id: "service", screen: "service", label: "Her price", caption: "The price for her home, worked out from the Standard clean you set." },
    { id: "time", screen: "service", label: "Her time", caption: "Open times come from your hours and your cleaners’ availability. Thursday at 9:00 AM is held while she finishes." },
    { id: "confirmation", screen: "confirmation", label: "Booked", caption: "Booked once she adds the address, and the visit goes on your schedule." },
  ],
} as const;

export type BookingStep = (typeof BOOKING.steps)[number]["id"];

/* ---------- A cleaner's day ---------- */

/** The three task links of Priya's Thursday, as their pages title them. */
export const DAY_STEPS = [
  { id: "accepted", label: "6:12 PM · Wednesday", title: "She accepts" },
  { id: "checklist", label: "9:04 AM · checked in", title: "She works the checklist" },
  { id: "submitted", label: "12:40 PM · done", title: "She reports the job done" },
] as const;

/** Priya's confirmation, in the offer page's accepted words. */
export const CONFIRMED = {
  title: "You're confirmed",
  notice: "Thanks, Priya. This job is yours.",
  body: "The address, instructions, checklist and check-in are on your job page. We also texted you the link.",
  open: "Open your job",
} as const;

/** Thursday's visit as the cleaner's job page reads it (the shape of api.links.job's detail). */
export function visitDetail(stage: "checklist" | "submitted") {
  const done = stage === "submitted";
  return {
    serviceType: "Standard clean",
    scope: "Kitchen, bathrooms, bedrooms and living areas",
    instructions: null,
    when: "Thu, Jan 7 at 9:00 AM",
    duration: "about 3.6 hours",
    mustFinishBy: null,
    place: ["3 bedrooms", "2 bathrooms", "Dog at home"],
    /** The visit's own clock, so the page's times read the same wherever the visitor is. */
    timezone: "America/Chicago",
    startsAt: AT,
    arrivalEndsAt: AT,
    checkInOpensAt: AT,
    customerFirstName: "Maya",
    address: { line1: "214 Oak Street", line2: undefined, city: "Austin", region: "TX", postalCode: "78704", label: null },
    accessInstructions: null,
    role: "Solo job",
    crewSize: 1,
    crew: [{ name: "Priya", role: "lead", you: true, checkedIn: true, submitted: done }],
    estimatedPay: null,
    checkedInAt: AT + 4 * 60_000,
    late: null,
    completion: null,
    returned: null,
    checklist: [
      { id: "k1", section: "Kitchen", label: "Counters and appliances wiped", requiresPhoto: false, state: "done", skipReason: null, by: "Priya" },
      { id: "k2", section: "Kitchen", label: "Inside the microwave", requiresPhoto: true, state: done ? "done" : "pending", skipReason: null, by: done ? "Priya" : null },
      { id: "b1", section: "Bathrooms", label: "Mirrors, sinks and tubs", requiresPhoto: false, state: done ? "done" : "pending", skipReason: null, by: done ? "Priya" : null },
      { id: "b2", section: "Bedrooms", label: "Beds made, floors vacuumed", requiresPhoto: false, state: done ? "done" : "pending", skipReason: null, by: done ? "Priya" : null },
    ],
    photos: { before: [], after: [], item: [], issue: [] },
    required: { before: 0, after: 0 },
    reports: [],
    beforeSubmit: done ? [] : ["3 checklist items are not done or skipped."],
  };
}

/* ---------- Someone applies ---------- */

/** One applicant's pages, in the words the applicant pages use (src/components/applicant). */
export const HIRING = {
  applicant: "Ana",
  steps: [
    {
      id: "apply",
      label: "Applies",
      title: "Join our team",
      role: "Cleaner",
      where: "Austin, TX",
      responsibilities: "Clean homes to our checklist, with photos at the end of each visit. Choose the days you can work.",
      fields: [
        { label: "Full name *", value: "Ana Torres" },
        { label: "Email address *", value: "ana@example.com" },
      ],
      note: "We send updates about your application here, and a link to come back and finish.",
      action: "Start my application",
    },
    {
      id: "interview",
      label: "Books an interview",
      title: "Interview: Cleaner",
      notice: "You're booked: Tue, Jan 5 at 10:00 AM",
      body: "Times are in Central Time. We also emailed you this time.",
      action: "Change time",
      cancel: "Cancel",
    },
    {
      id: "offer",
      label: "Gets the offer you approved",
      title: "Offer: Cleaner",
      greeting: `Hi Ana. Here is ${EXAMPLE_COMPANY}'s offer. Read it, then accept or decline below.`,
      rows: [
        { label: "Role", value: "Cleaner" },
        { label: "Type of work", value: "Independent contractor" },
        { label: "Pay", value: "$25 an hour" },
        { label: "Start", value: "After onboarding is approved" },
      ],
      note: "This offer is not the agreement and does not promise a particular amount of work. The agreement and onboarding come next.",
      decline: "Decline",
      accept: "Accept offer",
    },
    {
      id: "ready",
      label: "Onboards, then you approve",
      /** The guided onboarding page (src/components/cleaner/guided-onboarding.tsx). The steps are the company's own. */
      title: "Welcome, Ana",
      body: `A few short steps to get you ready to work with ${EXAMPLE_COMPANY}. Each one saves as you go.`,
      progress: { finished: 2, total: 4 },
      action: "Continue setup",
      checklist: [
        { label: "Sign your agreement", state: "Done", blocks: false },
        { label: "Your details and availability", state: "Done", blocks: false },
        { label: "Watch the training", state: "To do", blocks: true },
        { label: "Upload your ID", state: "To do", blocks: true },
      ],
      blocking: "Needed before your first job",
    },
  ],
} as const;

/* ---------- Why did it do that? ---------- */

/**
 * Dispatch's run on the Oak Street visit, in the step names and sentence shapes the record gives
 * (convex/lib/dispatch/run.ts) and the reasons it ranks with (convex/lib/dispatch/eligibility.ts).
 */
export const WHY = {
  id: HOME_SECTIONS.why,
  headline: "Why did it do that?",
  lead: "Dispatch keeps the steps behind each visit it works: what it read, who it checked, which of your settings applied and who answered. Every agent’s actions are also in Activity, with the agent, the time and the reason.",
  title: "Dispatch · 214 Oak Street, Thursday 9 AM",
  points: [
    { title: "Read from the record", body: "Each step comes from what was stored, not from a summary written afterwards." },
    { title: "Your setting, by name", body: "The trace shows which permission let the offer go out, or that it waited for you." },
    { title: "Where it stopped", body: "A step that hasn’t happened says so, and a step waiting on you is marked." },
  ],
  steps: [
    { key: "read", label: "Read the visit", state: "done", detail: "Standard clean, Thursday at 9:00 AM; needs pets OK." },
    { key: "check", label: "Checked every ready cleaner", state: "done", detail: "2 can take it, 1 cannot." },
    { key: "choose", label: "Chose who to ask", state: "done", detail: "Priya first: Priya has no other visits that day" },
    { key: "permission", label: "Checked what you allow", state: "done", detail: "Allowed to send the offer and report it." },
    { key: "ask", label: "Requested acceptance", state: "done", detail: "Priya was asked." },
    { key: "accept", label: "Accepted", state: "done", detail: "Priya accepted. The visit is covered." },
  ] satisfies RunStep[],
} as const;
