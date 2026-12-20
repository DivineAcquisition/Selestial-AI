/**
 * The homepage's stills of customer, cleaner and applicant screens: they use the real pages' words, continue the
 * homepage's one job, and show only what the product does today.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { EVENT_INFO } from "../../../convex/lib/notify/catalog";
import { exampleQuote } from "../../components/marketing/scenario-outputs";
import { price, quoteInputFor } from "../../../convex/lib/booking/logic";
import { templateById } from "../../../convex/lib/services/templates";
import { HERO_JOB, HOME_SECTIONS, LEVEL_WORDS } from "./content";
import { SITE_NAV } from "./nav";
import { SCENARIOS } from "./scenarios";
import { BOOKING, BOOKING_COMPANY, CONFIRMED, COVER_TEXTS, EXAMPLE_COMPANY, HIRING, OFFER, QUOTE_TEXTS, SEEN, visitDetail, WHY } from "./screens";

const source = (path: string) => readFileSync(join(process.cwd(), path), "utf8");
const step = <T extends (typeof HIRING.steps)[number]["id"]>(id: T) => HIRING.steps.find((item) => item.id === id) as Extract<(typeof HIRING.steps)[number], { id: T }>;

describe("the screens use the real pages' words", () => {
  it("the cover offer and its confirmation", () => {
    const offer = source("src/components/cleaner/offer-page.tsx");
    for (const words of [OFFER.hidden, CONFIRMED.body, CONFIRMED.title, CONFIRMED.open, "A job needs cover. Can you take it?", '"Cover needed"', "Accept job", "Answer by "]) expect(offer, words).toContain(words);
    for (const label of OFFER.rows.map((row) => row.label)) expect(offer, label).toContain(`label="${label}"`);
  });

  it("the quote and the times to choose from", () => {
    expect(source("src/components/sales/quote-page.tsx")).toContain(QUOTE_TEXTS.timesNote);
  });

  it("the applicant's pages", () => {
    const apply = source("src/components/applicant/public-apply.tsx");
    for (const words of [step("apply").note, step("apply").action, "Full name *", "Email address *"]) expect(apply, words).toContain(words);
    const interview = source("src/components/applicant/interview-page.tsx");
    for (const words of ["You're booked: ", "Interview: ", "We also emailed you this time.", ">Change time<", ">Cancel<"]) expect(interview, words).toContain(words);
    expect(step("interview").title).toMatch(/^Interview: /);
    const offer = source("src/components/applicant/hiring-offer-page.tsx");
    for (const words of [step("offer").note, "Read it, then accept or decline below.", "The terms", "Accept offer"]) expect(offer, words).toContain(words);
    for (const label of step("offer").rows.map((row) => row.label)) expect(offer, label).toContain(`label="${label}"`);
    const onboarding = source("src/components/cleaner/guided-onboarding.tsx");
    for (const words of ["A few short steps to get you ready to work with", "Each one saves as you go.", "steps finished", "Continue setup", "Needed before your first job", "Onboarding"]) expect(onboarding, words).toContain(words);
  });

  it("the run trace, in the step names Dispatch records, in its order", () => {
    const run = source("convex/lib/dispatch/run.ts");
    expect(WHY.steps.map((item) => item.key)).toEqual(["read", "check", "choose", "permission", "ask", "accept"]);
    for (const item of WHY.steps) expect(run, item.label).toContain(`label: "${item.label}"`);
    for (const words of ["Allowed to send the offer and report it.", " can take it, ", " cannot.", " accepted.", " The visit is covered."]) expect(run, words).toContain(words);
    expect(source("convex/lib/dispatch/eligibility.ts")).toContain("has no other visits that day");
  });
});

describe("the screens continue the homepage's one job", () => {
  const cancellation = SCENARIOS.find((scenario) => scenario.id === "cancellation")!;
  const inquiry = SCENARIOS.find((scenario) => scenario.id === "inquiry")!;

  it("Priya covers Thursday's 9 AM at Oak Street, as the hero and the walkthrough say", () => {
    const when = OFFER.rows.find((row) => row.label === "When")!.value;
    expect(when).toBe(visitDetail("checklist").when);
    expect(when).toMatch(/^Thu, .* at 9:00 AM$/);
    expect(OFFER.rows.find((row) => row.label === "Area")!.value).toContain("Oak Street");
    expect(visitDetail("submitted").address.line1).toBe(cancellation.output.kind === "assignment" ? cancellation.output.address : "");
    expect(HERO_JOB.steps.map((item) => item.text)).toContain("Priya accepted by text");
    expect(COVER_TEXTS.ownerTitle).toBe(HERO_JOB.title.replace(/\.$/, ""));
    expect(WHY.steps.at(-1)!.detail).toBe("Priya accepted. The visit is covered.");
  });

  it("the owner's note is the email an agent on Act and notify me sends", () => {
    expect(EVENT_INFO.agent_acted.when).toContain("Act and notify me");
    expect(LEVEL_WORDS.execute_and_report.label).toBe("Act and notify me");
    expect(COVER_TEXTS.ownerBody).toContain("Act and notify me");
    expect(COVER_TEXTS.ownerChannel).toBe("Email");
  });

  it("Erin's quote is the walkthrough's: $185, Friday at 9 AM or 1 PM", () => {
    expect(exampleQuote(0).totalCents).toBe(18500);
    expect(QUOTE_TEXTS.ask).toBe(inquiry.incoming.text);
    expect(QUOTE_TEXTS.reply).toContain("A standard clean would be $185. We have Friday at 9 AM or 1 PM. Would either work for you?");
    expect(source("src/components/marketing/showcase.tsx")).toContain("A standard clean would be $185. We have Friday at 9 AM or 1 PM. Would either work for you?");
    expect(QUOTE_TEXTS.times).toEqual(["Friday, 9:00 AM", "Friday, 1:00 PM"]);
  });

  it("Maya books that visit: Standard clean, 3 bedrooms and 2 bathrooms, Thursday at 9 AM, at $185 from the engine", async () => {
    const visit = visitDetail("checklist");
    expect(BOOKING.customer.firstName).toBe(visit.customerFirstName);
    expect(BOOKING.place.line1).toBe(visit.address.line1);
    expect(BOOKING.customer.postalCode).toBe(visit.address.postalCode);
    expect(BOOKING.when.startsAt).toBe(visit.startsAt);
    expect(visit.place).toEqual([`${BOOKING.home.bedrooms} bedrooms`, `${BOOKING.home.bathrooms} bathrooms`, "Dog at home"]);
    const { bookingAnswers, bookingService } = await import("../../components/marketing/their-screens");
    const template = templateById(BOOKING.service.templateId)!.spec;
    const spec = bookingService();
    expect(spec.name).toBe(visit.serviceType);
    // The one change from the template: no first-clean charge, a setting the owner controls.
    expect(spec.modifiers.firstClean.enabled).toBe(false);
    expect({ ...spec, modifiers: { ...spec.modifiers, firstClean: template.modifiers.firstClean } }).toEqual(template);
    // Without her answer the engine has no firm price; with it, the price the quote walkthrough shows.
    expect(price(spec, quoteInputFor(spec, { home: BOOKING.home, selection: null }), { taxRateBps: 0, taxable: false, policy: null }).quote.outcome).toBe("incomplete");
    const answers = bookingAnswers(spec);
    expect(Object.keys(answers).length).toBeGreaterThan(0);
    const priced = price(spec, quoteInputFor(spec, { home: BOOKING.home, selection: { serviceKey: BOOKING.service.key, addOns: [], answers } }), { taxRateBps: 0, taxable: false, policy: null });
    expect(priced.quote.outcome).toBe("firm");
    expect(priced.grandTotalCents).toBe(exampleQuote(0).totalCents);
    expect(BOOKING.customer.email).toMatch(/@example\.com$/);
    expect(BOOKING.customer.phone).toMatch(/^\+151255501\d\d$/);
  });

  it("one fictional company, never Selestial's own look", () => {
    expect(EXAMPLE_COMPANY).toBe("Alpha Cleaning");
    expect(BOOKING_COMPANY.name).toBe(EXAMPLE_COMPANY);
    expect(BOOKING_COMPANY.brandColor.toLowerCase()).not.toBe("#6838ef");
    expect(BOOKING_COMPANY.website).toMatch(/\.example$/);
    expect(step("apply").fields.find((field) => field.label.startsWith("Email"))!.value).toMatch(/@example\.com$/);
  });
});

describe("the section", () => {
  it("is linked from How it works and keeps its address", () => {
    expect(SEEN.id).toBe(HOME_SECTIONS.seen);
    expect(WHY.id).toBe(HOME_SECTIONS.why);
    const howItWorks = SITE_NAV.menus.find((menu) => menu.id === "platform")!.columns.flatMap((column) => column.items.map((item) => item.href));
    expect(howItWorks).toContain(`/#${HOME_SECTIONS.seen}`);
    const landing = source("src/components/marketing/landing.tsx");
    expect(landing).toContain("id={SEEN.id}");
    expect(landing).toContain("id={WHY.id}");
  });

  it("names five tasks, each once", () => {
    expect(SEEN.tabs.map((tab) => tab.id)).toEqual(["cover", "quote", "booking", "day", "hiring"]);
    expect(new Set(SEEN.tabs.map((tab) => tab.label)).size).toBe(SEEN.tabs.length);
  });

  it("shows nothing the product does not do today: no pay runs, payouts or earnings statements", () => {
    const words = JSON.stringify({ SEEN, OFFER, COVER_TEXTS, QUOTE_TEXTS, HIRING, WHY, CONFIRMED });
    expect(words).not.toMatch(/Team Pay|payout|pay run|earnings/i);
    expect(source("src/components/marketing/their-screens.tsx")).not.toMatch(/EarningsStatement|PayRelease/);
  });

  it("draws every phone as a captioned still that cannot be used", async () => {
    const { TheirScreens } = await import("../../components/marketing/their-screens");
    const html = renderToStaticMarkup(<TheirScreens />);
    expect(html).toContain('role="tablist"');
    expect((html.match(/<figure/g) ?? []).length).toBe(3);
    expect((html.match(/<figcaption/g) ?? []).length).toBe(3);
    expect((html.match(/ inert=""/g) ?? []).length).toBe(3);
    expect(html).toContain(SEEN.label);
    expect(html).toContain(OFFER.greeting);
    expect(html).toContain(COVER_TEXTS.ownerTitle);
    expect(html).not.toMatch(/href="\/c\//);
    // The product's frames draw no landmarks or headings inside a still: the homepage keeps one main and one h1.
    expect(html).not.toMatch(/<(main|h1|h2)[\s>]/);
  });

  it("the booking form opens at each of Maya's steps, as a still with no landmarks of its own", async () => {
    const { BookingScreen } = await import("../../components/marketing/their-screens");
    const { Still } = await import("../../components/still");
    const at = (step: (typeof BOOKING.steps)[number]["id"]) => renderToStaticMarkup(<Still><BookingScreen step={step} /></Still>);
    expect(BOOKING.steps.map((step) => step.id)).toEqual(["location", "size", "service", "confirmation"]);
    const details = at("location");
    expect(details).toContain(`we serve ${BOOKING.customer.postalCode}`);
    expect(details).toContain(BOOKING.customer.email);
    expect(at("size")).toMatch(/aria-checked="true"[^>]*>3</);
    const service = at("service");
    expect(service).toContain("Standard clean");
    expect(service).toContain("$185");
    const booked = at("confirmation");
    expect(booked).toContain("Your clean is booked.");
    expect(booked).toContain(BOOKING.when.label);
    expect(booked).toContain(BOOKING.when.windowLabel);
    expect(booked).toContain(BOOKING.place.line1);
    expect(booked).toContain(BOOKING.reference);
    for (const step of BOOKING.steps) expect(at(step.id)).not.toMatch(/<(main|h1|h2)[\s>]/);
  });

  it("the shared frames draw their landmarks and headings everywhere else", async () => {
    const { Page, Card } = await import("../../components/cleaner/shell");
    const html = renderToStaticMarkup(
      <Page company="Alpha Cleaning" title="Job offer">
        <Card title="The terms">x</Card>
      </Page>,
    );
    expect(html).toMatch(/^<main /);
    expect(html).toContain("<h1");
    expect(html).toContain("<h2");
    const { BookingScreen } = await import("../../components/marketing/their-screens");
    const booked = renderToStaticMarkup(<BookingScreen step="confirmation" />);
    expect(booked).toContain("<main");
    expect(booked).toContain("<h1");
  });
});
