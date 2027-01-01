import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CompanyProvider, type Role } from "@/components/app/company";

import records from "../../../../tests/fixtures/serviceScreens.json";
import type { Id } from "../../../../convex/_generated/dataModel";
import { quote } from "../../../../convex/lib/services/engine";
import { emptyCosts } from "../../../../convex/lib/services/profit";
import { blankSpec, type Spec } from "../../../../convex/lib/services/spec";
import { TEMPLATES } from "../../../../convex/lib/services/templates";

// ── Convex and Next, replaced by what each test hands them ──────────────────────────────────────────

let data: Record<string, unknown> = {};
let pathname = "/app/services";
let search = "";
const router = { replace: () => undefined, push: () => undefined };
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : data[getFunctionName(ref)]),
  useQueries: (reads: Record<string, { query: Parameters<typeof getFunctionName>[0]; args: unknown }>) => Object.fromEntries(Object.entries(reads).map(([key, { query }]) => [key, data[getFunctionName(query)]])),
  useMutation: () => async () => undefined,
  useConvex: () => ({ query: async () => undefined }),
}));
vi.mock("next/navigation", () => ({ usePathname: () => pathname, useRouter: () => router, useSearchParams: () => new URLSearchParams(search) }));

const { ServicesHome } = await import("./home");
const { NewService, kindOf, looksLikeTable, nameFrom } = await import("./new");
const { ImportReview } = await import("./imports");
const { ServicePage } = await import("./service");
const { ChangeReview, ChangesList } = await import("./changes");
const { ReviewAll } = await import("./review-all");
const { PricingSetup } = await import("./setup");
const { QuoteLines } = await import("./preview");
const { MoneyInput, Toggle, Stepper, InfoTip } = await import("./shared");
const { BriefView, ResearchHome } = await import("./research");
const { ChatProvider } = await import("@/components/app/chat/chat-context");
const { gapsOf, finishRequest } = await import("./gaps");

const companyId = "company1" as Id<"companies">;
function render(role: Role, node: React.ReactNode) {
  return renderToStaticMarkup(<CompanyProvider company={{ companyId, name: "Elm Cleaning", timezone: "America/Chicago", role }}>{node}</CompanyProvider>);
}
const words = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();

const spec = (patch: Partial<Spec> = {}): Spec => ({
  ...blankSpec("residential"),
  name: "Standard clean",
  summary: "A full clean.",
  included: [{ id: "oven", label: "Inside the oven", section: "Kitchen", requiresPhoto: true }],
  excluded: ["Exterior windows"],
  pricing: { method: "fixed", amountCents: 15000, laborMinutes: 120 },
  addOns: [{ id: "oven-extra", label: "Oven interior", priceCents: 3500, per: "visit", laborMinutes: 30, maxQuantity: 1, coversItemId: "oven" }],
  ...patch,
});

// What the test backend really answered, at each moment and for each role (convex/serviceScreens.test.ts).
const moments = records.moments as unknown as Record<string, Record<string, unknown> & { each: Record<string, Record<string, unknown>> }>;
/** Every answer a page of Services asks for, at one moment, for one service. */
function at(moment: string, name = "std") {
  data = { ...moments[moment], ...moments.waiting!.each[name], ...(moments[moment]!.each?.[name] ?? {}) };
}
const page = (role: Role, name = "std") => render(role, <ServicePage serviceId={(records.ids as Record<string, string>)[name]!} />);

beforeEach(() => {
  data = {};
  pathname = "/app/services";
  search = "";
});

describe("the front page", () => {
  it("makes the one that needs a yes the big card, with who changed it, who checked it, and a hold to publish", () => {
    at("waiting");
    const html = render("owner", <ServicesHome />);
    const text = words(html);
    expect(text).toContain("One price needs your yes.");
    expect(text).toMatch(/\$152 was \$140, and up/);
    expect(text).toMatch(/Dana changed it.*Fits a day.*Your yes.*Live/);
    expect(html).toMatch(/<button[^>]*>(?:(?!<\/button>).)*Hold to publish/);
    expect(text).toContain("No price yet Window cleaning Finish it");
    expect(text).toContain("8.5¢ Office cleaning a sq ft");
    expect(html).not.toContain("$0");
  });

  it("gives a Manager the same card with the Owner's yes on it, and no way to publish or see costs", () => {
    at("manager");
    const text = words(render("manager", <ServicesHome />));
    expect(text).toContain("Rae has your new price.");
    expect(text).toContain("Only the Owner can publish it.");
    expect(text).toContain("Take it back");
    expect(text).not.toMatch(/Hold to|keep/i);
  });

  it("gives office staff what is live and a way to price a job, and nothing that changes a service", () => {
    at("office");
    const html = render("office", <ServicesHome />);
    const text = words(html);
    expect(text).toContain("What you can offer.");
    expect(text).toContain("Price a job For the customer on the phone");
    expect(text).toContain("An Owner or Manager changes these.");
    expect(text).not.toContain("Window cleaning");
    expect(text).not.toMatch(/Add a service|Finish it|Hold to/);
  });

  it("shows several in turn, and a way to publish them together", () => {
    at("several");
    const html = render("owner", <ServicesHome />);
    expect(words(html)).toContain("1 of 3");
    expect(html).toContain('aria-label="Next one"');
    expect(html).toMatch(/href="\/app\/services\/review"[^>]*>Publish several/);
  });

  it("never offers a hold on the front page for one an agent isn't sure about: it is looked at first", () => {
    at("waiting");
    const catalog = structuredClone(data["services:catalog"]) as { services: { waiting: { checks: { agent: string; status: string }[] } | null }[] };
    for (const row of catalog.services) for (const check of row.waiting?.checks ?? []) if (check.agent === "dispatch") check.status = "concern";
    data["services:catalog"] = catalog;
    const text = words(render("owner", <ServicesHome />));
    expect(text).toContain("Dispatch isn’t sure about it.");
    expect(text).not.toContain("Hold to publish");
  });

  it("lists what isn't offered any more on its own page", () => {
    at("waiting");
    search = "view=stopped";
    const html = render("owner", <ServicesHome />);
    expect(words(html)).toContain("1 you stopped offering. Gutter cleaning It was $180 a visit");
  });
});

describe("the first visit", () => {
  const first = (over: { ready?: boolean; status?: string; error?: string | null } = {}) => {
    at("first");
    const prep = data["configure:workspace"] as { cards: { kind: string }[] };
    data["configure:workspace"] = { ...prep, ready: over.ready ?? true, preparing: ["Standard clean", "Deep clean"], cards: prep.cards.map((card) => (card.kind === "services" ? { ...card, status: over.status ?? "not_started", error: over.error ?? null } : card)) };
    data["services:startingPoint"] = {
      known: [
        { key: "services.categories", label: "Who you clean for", value: "Homes", provenance: "confirmed", from: "you", conflict: null },
        { key: "services.offered", label: "Services you offer", value: null, provenance: "unknown", from: null, conflict: null },
        { key: "company.areas", label: "Areas you serve", value: "Austin", provenance: "suggested", from: "your website", conflict: { value: "Round Rock", from: "a file you brought" } },
      ],
      costs: "unknown", pricing: "existing", canConfigure: true,
    };
  };

  it("offers to write them from what is known, then the owner's own list, their costs, or an empty one", () => {
    first();
    const text = words(render("owner", <ServicesHome />));
    expect(text).toContain("What do you sell?");
    expect(text).toContain("Selestial can write your first 2 services From what you told it: homes, in Austin.");
    expect(text).toContain("Write them for me");
    for (const way of ["Bring in my prices", "Work them out from my costs", "Start empty"]) expect(text).toContain(way);
  });

  it("asks who they clean for before it can write anything", () => {
    first({ ready: false });
    const html = render("owner", <ServicesHome />);
    expect(html).toMatch(/href="\/app\/setup"[^>]*>Tell it who you clean for/);
    expect(html).not.toContain("Write them for me");
  });

  it("says where each fact came from, and shows two answers that don't match instead of picking one", () => {
    first();
    const text = words(render("owner", <ServicesHome />));
    expect(text).toContain("You said so");
    expect(text).toContain("a file you brought says “Round Rock”. Pick one in your setup");
    expect(text).toContain("Not known yet");
  });

  it("shows real writing as it happens, what is up next, and why it stopped", () => {
    first({ status: "preparing" });
    const html = render("owner", <ServicesHome />);
    expect(html).toContain('role="status"');
    expect(words(html)).toMatch(/Selestial is writing your services\..*Read your setup.*0\/2.*Writing them.*Deep clean Up next/);
    first({ status: "failed", error: "It ran out of time." });
    expect(words(render("owner", <ServicesHome />))).toContain("It ran out of time. Nothing was changed. Try again.");
  });

  it("tells office staff plainly who adds services", () => {
    first();
    data["services:catalog"] = { ...(data["services:catalog"] as object), canDraft: false, canPublish: false };
    expect(words(render("office", <ServicesHome />))).toContain("Nothing to offer yet. An Owner or Manager adds your services.");
  });
});

describe("one service", () => {
  it("shows how it runs, each step a way into its own page, and the change that waits", () => {
    at("waiting");
    const html = page("owner");
    const text = words(html);
    expect(text).toMatch(/\$190 becomes \$202\?.*They book Online 2 booking forms They pay \$190 3 bed, 2 bath Dispatch sends 1 cleaner About 3½ hours They clean 6 tasks 2 need a photo You keep \$90 After its costs/);
    expect(text).toContain("Needs your yes $12 more on every job Booked visits keep their price.");
    for (const part of ["booking", "price", "team", "included", "costs", "extras", "own", "history"]) expect(html).toContain(`?part=${part}"`);
    expect(html).toContain("open=back");
  });

  it("shows a Manager no costs and no publish button", () => {
    at("manager");
    const text = words(page("manager"));
    expect(text).toContain("Rae has your new price.");
    expect(text).not.toMatch(/You keep|Hold to publish|Send it back/);
    expect(text).toContain("Take it back");
    search = "part=costs";
    expect(words(page("manager"))).toContain("Only the Owner sees this.");
  });

  it("lets office staff read every page and change none of them", () => {
    at("office");
    for (const part of ["", "price", "included", "extras", "when", "team", "booking", "own", "history"]) {
      search = part ? `part=${part}` : "";
      const html = page("office");
      expect(html, part).not.toMatch(/>Change it|Add a task|Hold to|Give a home/);
      for (const field of html.match(/<(input|textarea)\b[^>]*>/g) ?? []) if (part && !/type="(range|date)"/.test(field)) expect(field, part).toContain("disabled");
    }
  });

  it("says what is missing from a new one, with its price first", () => {
    at("waiting", "windows");
    const text = words(page("owner", "windows"));
    expect(text).toContain("It needs a price.");
    expect(text).toMatch(/They book Not yet.*They pay Set it Everything waits for this/);
    expect(text).toContain("Selestial wrote it Your price Live Finish it");
    search = "part=finish";
    const finish = words(page("owner", "windows"));
    expect(finish).toMatch(/Window cleaning needs 3 things\..*1 What does it cost\?.*2 A ladder and insurance.*Do you have it\? Say yes only if it’s true today/);
    expect(finish).toMatch(/Can write this.*What to ask first.*It never puts in an amount/);
  });

  it("shows one that stopped, and how to bring it back", () => {
    at("waiting", "gutter");
    const html = page("owner", "gutter");
    expect(words(html)).toMatch(/You stopped offering it\..*Bring it back as it was Version 1, with the same price and tasks Bring it back/);
    expect(html).toContain("open=restore");
  });

  it("holds the pages still while a change waits, and says what each amount was", () => {
    at("waiting");
    search = "part=price";
    const text = words(page("owner"));
    expect(text).toContain("Dana’s change waits for your yes Changing anything here takes it back");
    expect(text).toContain("2 bed, 1 bath was $140");
  });

  it("opens each amount to change once there is a draft, with a job to try beside it", () => {
    at("changing");
    search = "part=price";
    const html = page("owner");
    expect(words(html)).toMatch(/By bedrooms and bathrooms\..*Another way.*2 bed, 1 bath was \$140.*Each extra bedroom Adds 30 minutes/);
    expect(html).toMatch(/<input(?=[^>]*value="152")(?![^>]*disabled="")/);
    expect(words(html)).toContain("It is $190 today.");
  });

  it("goes back to any version, and says a version waiting isn't one yet", () => {
    at("waiting");
    search = "part=history";
    const text = words(page("owner"));
    expect(text).toMatch(/Version 3 is live\..*Now \$140 to \$152 Dana’s change waits for your yes Open it/);
    expect(text.match(/Go back to it/g)).toHaveLength(2);
  });

  it("shows where the money goes, in words as well as colour, and only what was entered", () => {
    at("waiting");
    search = "part=costs";
    const html = page("owner");
    expect(html).toMatch(/role="img" aria-label="Of \$190: Cleaners \$77, Supplies \$9, Travel \$8, Card fee \$5\.70, and you keep \$90\.30"/);
    expect(words(html)).toContain("Before rent, software and tax. Not entered: equipment per visit. Only you see this page.");
    expect(words(html)).toContain("With the change that waits for your yes, it keeps $102 of $202.");
  });
});

describe("adding one", () => {
  it("starts with your own words, then your list, a ready one or an empty one", () => {
    const text = words(render("owner", <NewService />));
    expect(text).toMatch(/What do you want to sell\?.*Say it in your own words.*Bring in my prices.*Start from a ready one 24 to pick from.*Start empty/);
    expect(words(render("office", <NewService />))).toContain("An Owner or Manager adds services.");
  });

  it("reads a name and a kind out of what was typed, for the person to correct", () => {
    expect([nameFrom("Window cleaning, $8 a window"), nameFrom("deep clean for big homes"), nameFrom("$20")]).toEqual(["Window cleaning", "Deep clean", ""]);
    expect([kindOf("Window cleaning"), kindOf("Airbnb turnovers"), kindOf("clean the office at night"), kindOf("a weekly clean")]).toEqual(["specialty", "short_term_rental", "commercial", "residential"]);
    expect([looksLikeTable("Name,Price\nDeep clean,$260"), looksLikeTable("Standard clean $140\nDeep clean $260")]).toEqual([true, false]);
  });

  it("says a ready one's prices are only examples", () => {
    search = "mode=template";
    const text = words(render("owner", <NewService />));
    expect(TEMPLATES.filter((t) => t.category === "residential").every((t) => text.includes(t.name))).toBe(true);
    expect(text).toContain("The prices are only examples. You put in your own before anything is live.");
  });

  it("says what a price list can and can't be, and that it costs nothing", () => {
    search = "mode=import";
    const text = words(render("owner", <NewService />));
    expect(text).toContain("It copies your prices and never makes one up. Photos and PDFs can’t be read yet, so paste their words. Uses no credits.");
  });
});

describe("prices always carry their unit", () => {
  it("writes the unit beside a typed amount", () => {
    const html = renderToStaticMarkup(<MoneyInput label="Rate" unit="per cleaner per hour" cents={4500} onCents={() => undefined} />);
    expect(html).toContain("45.00");
    expect(html).toContain("per cleaner per hour");
    expect(html).toMatch(/aria-describedby="[^"]+-unit"/);
  });

  it("shows each line with its reason, the unit, and the total as their sum", () => {
    const result = quote(spec(), { addOns: [{ id: "oven-extra", quantity: 1 }] });
    const html = renderToStaticMarkup(<QuoteLines result={result} showOrder />);
    expect(html).toContain("$150.00");
    expect(html).toContain("per visit");
    expect(html).toContain("Already included in this service, so not charged");
    expect(html).toContain("The order every price is worked out in");
  });

  it("never shows a walkthrough job as a firm price, or as $0", () => {
    const html = renderToStaticMarkup(<QuoteLines result={quote(spec({ pricing: { method: "custom_quote", fromCents: 40000, laborMinutes: null } }), {})} />);
    expect(html).toContain("Walkthrough needed");
    expect(html).toMatch(/>From<\/span><span[^>]*><span class="sr-only">\$400\.00/);
    expect(html).toContain("Starting price");
    const none = renderToStaticMarkup(<QuoteLines result={quote(spec({ pricing: { method: "custom_quote", fromCents: null, laborMinutes: null } }), {})} />);
    expect(none).toContain("Set after a walkthrough");
    expect(none).not.toContain("$0.00");
  });

  it("leads with the total and the price at a glance, with every line one tap away", () => {
    const withExtra = spec({ addOns: [{ id: "fridge", label: "Inside the fridge", priceCents: 2500, per: "visit", laborMinutes: 20, maxQuantity: 1 }] });
    const html = renderToStaticMarkup(<QuoteLines result={quote(withExtra, { addOns: [{ id: "fridge", quantity: 1 }] })} />);
    expect(html).toContain("$175.00");
    expect(html).toContain('aria-label="The price at a glance"');
    expect(html).toMatch(/Base<\/span> \$150\.00/);
    expect(html).toMatch(/Added<\/span> \+\$25\.00/);
    expect(html).toMatch(/<details[^>]*><summary[^>]*>.*How it adds up.*2 lines/);
  });
});

describe("explanations wait behind a tip", () => {
  it("names the tip for what it explains and keeps the explanation out of the page until asked", () => {
    const html = renderToStaticMarkup(<InfoTip label="Rush">Short-notice bookings.</InfoTip>);
    expect(html).toContain('aria-label="About Rush"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain("Short-notice bookings.");
  });

  it("keeps the tip outside the label, so the input keeps its own name", () => {
    const html = renderToStaticMarkup(<MoneyInput label="Minimum charge" unit="per visit" cents={null} onCents={() => undefined} tip="Applied after discounts." />);
    expect(html).toMatch(/<label for="([^"]+)"[^>]*>Minimum charge<\/label><button[^>]*aria-label="About Minimum charge"/);
  });
});

describe("market prices", () => {
  const briefs = (over: Record<string, unknown> = {}) => ({ canStart: true, briefs: [], ...over });
  const brief = (over: Record<string, unknown> = {}) => ({ id: "b1", question: "What do businesses near Austin charge?", geography: "Austin", origin: "setup", mode: "web", state: "ready", blocked: null, findings: 4, createdAt: 1, finishedAt: 2, ...over });
  const profile = { costs: emptyCosts(), context: { serviceAreas: "Austin, TX" } };
  const inChat = (role: Role, node: React.ReactNode) => render(role, <ChatProvider userId="user-a" companyId={companyId}>{node}</ChatProvider>);

  it("asks in Chat's own box, with ideas to start from, and says what looking costs", () => {
    pathname = "/app/services/research";
    data = { "servicesResearch:briefs": briefs(), "services:profile": profile, "chat:researchChats": [] };
    const html = inChat("owner", <ResearchHome />);
    // Chat's composer: the same labelled box and send button as Chat, told which page the conversation started on.
    expect(html).toMatch(/<label[^>]*class="sr-only"[^>]*>Message Selestial<\/label><textarea/);
    expect(html).toContain('aria-label="Send"');
    expect(html).toContain("You are on Services");
    expect(html).toContain("What do others charge for a standard clean near Austin, TX?");
    expect(words(html)).toContain("Looking on the web uses 10 credits, and it asks first. It never changes your price.");
  });

  it("lists earlier chats to carry on, and what each search found", () => {
    data = { "servicesResearch:briefs": briefs({ briefs: [brief()] }), "services:profile": profile, "chat:researchChats": [{ id: "c1", title: "Move-out prices near Austin", updatedAt: 1, state: "idle" }] };
    const html = inChat("owner", <ResearchHome />);
    expect(html).toContain('href="/app/chat/c1"');
    expect(words(html)).toMatch(/What do businesses near Austin charge\? Austin\. .*, from your setup 4 found/);
  });

  it("shows office staff what was found, with no box to start one", () => {
    data = { "servicesResearch:briefs": briefs({ canStart: false, briefs: [brief()] }), "services:profile": profile, "chat:researchChats": [] };
    const html = inChat("office", <ResearchHome />);
    expect(html).not.toContain("Message Selestial");
    expect(html).toContain("What do businesses near Austin charge?");
  });

  it("puts your price beside theirs only when both are where a price starts, and names every one in words", () => {
    at("waiting");
    const found = (moments.adding as Record<string, unknown>)["servicesResearch:brief"] as { findings: { basis: string }[] };
    data["servicesResearch:brief"] = found;
    const html = render("owner", <BriefView briefId="b1" />);
    expect(words(html)).toContain("3 of 4 charge more than you.");
    expect(html).toContain('aria-label="You start at $140. Bright Home $130, Lakeside Maids $145, Tidy Oak $155, Shine Co $175"');
    expect(words(html)).toContain("Not what people really paid.");
    data["servicesResearch:brief"] = { ...found, findings: found.findings.map((row) => ({ ...row, basis: "firm_published" })) };
    const firm = words(render("owner", <BriefView briefId="b1" />));
    expect(firm).toContain("It found 4 prices.");
    expect(firm).not.toContain("You, $");
  });
});

describe("controls a keyboard can reach", () => {
  it("draws switches as switches, with their state in words", () => {
    const html = renderToStaticMarkup(<Toggle label="Demand pricing" checked={false} onChange={() => undefined} />);
    expect(html).toContain('role="switch"');
    expect(html).toContain('aria-checked="false"');
    expect(html).toContain("Off");
  });

  it("names both stepper buttons", () => {
    const html = renderToStaticMarkup(<Stepper label="Bedrooms" value={2} onValue={() => undefined} />);
    expect(html).toContain('aria-label="Fewer: Bedrooms"');
    expect(html).toContain('aria-label="More: Bedrooms"');
  });
});

describe("changes", () => {
  const changeFixture = () => ({
      id: "c1",
      service: { id: "svc1", name: "Standard clean", status: "draft", liveVersion: null },
      kind: "publish",
      state: "in_review",
      hash: "h",
      title: "Add Standard clean",
      reason: "New.",
      evidence: [],
      agentNotes: [{ agent: "dispatch", status: "concern", title: "Dispatch: timing or staffing may not hold", detail: "Too long.", suggestion: { label: "Set the default crew to 2", field: "team.crewSize", value: 2 } }],
      impact: ["Booked visits keep their price."],
      customerNotice: { required: false, note: "" },
      contractReview: { required: false, note: "" },
      effectiveAt: null,
      submittedAt: 1,
      submittedBy: "Dana",
      approval: null,
      publishedAt: null,
      publishedBy: null,
      closedReason: null,
      version: 1,
      fromVersion: null,
      after: spec(),
      before: null,
      changesInWords: ["New service: Standard clean."],
      prices: [{ label: "A usual visit", before: null, after: 15000 }],
      liveMoved: false,
      draftMoved: false,
      propertyPrice: null,
      ownPrices: [],
      canPublish: false,
      canWithdraw: true,
  });


  it("says what waits, what is coming up and what is done", () => {
    at("waiting");
    const text = words(render("owner", <ChangesList />));
    expect(text).toMatch(/2 changes wait for your yes\. Waiting 2 Coming up 0 Done \d+ Standard clean Dana, Dec 14 Open it/);
    expect(text).toContain("Lake Cottage’s own price");
  });

  it("shows a Manager that only the Owner publishes, with what the agents found and no way to say yes", () => {
    data["services:change"] = changeFixture();
    const text = words(render("manager", <ChangeReview changeId="c1" />));
    expect(text).toContain("Only the Owner can publish it. Take it back");
    expect(text).not.toMatch(/Hold to|Send it back/);
    expect(text).toContain("It may not fit Too long.");
    expect(text).toContain("They check your own records. You decide.");
  });

  it("shows what changes as old and new, and a job that costs the same as the same", () => {
    data["services:change"] = { ...changeFixture(), canPublish: true, changesInWords: ["Price: $150.00 per visit → $165.00 per visit.", "The customer description changed."], prices: [{ label: "A small home", before: 15000, after: 16500 }, { label: "A large home", before: 22000, after: 22000 }] };
    const text = words(render("owner", <ChangeReview changeId="c1" />));
    expect(text).toContain("A small home $165 was $150 A large home $220 The same");
    expect(text).toContain("Price was $150 per visit to $165 per visit");
    expect(text).toContain("The customer description changed.");
    expect(text).toContain("Changing the cleaners takes this back, so check it again after.");
    // An agent isn't sure: what would settle it comes before the yes.
    expect(text).toMatch(/Send 2 cleaners Hold to publish(?: Press and hold)? Send it back Say yes, publish later/);
  });

  it("can't be said yes to once what it was made from moved on", () => {
    data["services:change"] = { ...changeFixture(), canPublish: true, draftMoved: true };
    const html = render("owner", <ChangeReview changeId="c1" />);
    expect(words(html)).toContain("What it was made from changed after it was sent. Send it again.");
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Hold to publish/);
    expect(words(html)).not.toContain("publish later");
  });

  it("shows one home's own price against what it pays now and what everyone else does", () => {
    const own = {
      property: { id: "p1", name: "12 Elm St, Austin", address: "12 Elm St, Austin 78701" }, customer: { id: "c1", name: "Dana Whitfield" }, baseCents: 18500, laborMinutes: 200,
      until: { kind: "end", date: "2027-06-30" }, untilWords: "Ends after June 30, 2027", untilDay: "June 30, 2027", addedTasks: ["Water the plants"],
      extras: [{ id: "oven-extra", label: "Oven interior", included: true, priceCents: null, serviceCents: 3500, unit: "per visit" }],
      current: { baseCents: 17000, approvedAt: 1, untilWords: null, addedTasks: [], extras: [] }, catalog: { version: 3, summary: "$150.00 per visit", spec: spec() }, moved: null,
    };
    const change = { ...changeFixture(), kind: "property_price", title: "Own price for 12 Elm St, Austin", changesInWords: [], prices: [], agentNotes: [], impact: ["Extras still come from the service."], propertyPrice: own, canPublish: true };
    data["services:change"] = change;
    const text = words(render("owner", <ChangeReview changeId="c1" />));
    expect(text).toContain("$185 for 12 Elm St, Austin?");
    expect(text).toContain("Dana Whitfield. 12 Elm St, Austin 78701 $185 was $170");
    expect(text).toContain("Ends after June 30, 2027");
    expect(text).toContain("3 h 20 min of cleaning");
    expect(text).toContain("Oven interior Usually $35 Included");
    expect(text).toContain("A usual visit is $185 here, and $150 everywhere else.");
    expect(text).toContain("Hold to say yes");
    expect(text).not.toContain("publish later");
    data["services:change"] = { ...change, propertyPrice: { ...own, moved: "This property's price changed after this was proposed." } };
    const moved = render("owner", <ChangeReview changeId="c1" />);
    expect(words(moved)).toContain("This property's price changed after this was proposed. Send it back, and give the price again.");
    expect(moved).toMatch(/<button[^>]*disabled=""[^>]*>(?:(?!<\/button>).)*Hold to say yes/);
  });

  it("lists the homes that keep their own price through it", () => {
    data["services:change"] = { ...changeFixture(), ownPrices: [{ id: "pp1", property: "12 Elm St, Austin", customer: "Dana Whitfield", baseCents: 18500, until: null, untilWords: "Review by May 1, 2027" }] };
    expect(words(render("owner", <ChangeReview changeId="c1" />))).toMatch(/1 keep their own price.*12 Elm St, Austin Dana Whitfield\. Review by May 1, 2027 \$185/);
  });
});

describe("several at once", () => {
  it("puts what was sent and what is finished in one list, and starts with what an agent isn't sure about left out", () => {
    at("several");
    const html = render("owner", <ReviewAll />);
    const text = words(html);
    expect(text).toContain("3 are ready to publish.");
    expect(text).toMatch(/Deep clean Dispatch isn’t sure \$260 to \$275/);
    expect(text).toContain("Hold to publish 2");
    expect(text).toContain("Window cleaning Set its price first");
    // A change someone sent already says why; only the reader's own draft asks.
    expect(text).not.toContain("Why?");
  });

  it("asks why before the reader's own drafts go, and lets a Manager only send them", () => {
    at("changing");
    const catalog = data["services:catalog"] as object;
    data["services:catalog"] = { ...catalog, canPublish: false, owner: "Rae" };
    const text = words(render("manager", <ReviewAll />));
    expect(text).toContain("1 is ready to send.");
    expect(text).toContain("Say why, and it can go.");
    expect(text).toContain("Send 1 to Rae");
    expect(text).not.toContain("Hold to publish");
    expect(words(render("office", <ReviewAll />))).toContain("ready to send");
    data["services:catalog"] = { ...catalog, canDraft: false, canPublish: false };
    expect(words(render("office", <ReviewAll />))).toContain("Owners and Managers check services.");
  });
});

describe("your costs", () => {
  it("asks one thing at a time the first time, then shows them all on one page", () => {
    at("waiting");
    const profile = data["services:profile"] as { costs: object };
    data["services:profile"] = { ...profile, setupCompletedAt: null, costs: emptyCosts() };
    const first = words(render("owner", <PricingSetup />));
    expect(first).toMatch(/6 quick questions\. 1 of 6 What do you pay a cleaner\?.*Next I’m not sure/);
    data["services:profile"] = profile;
    const text = words(render("owner", <PricingSetup />));
    expect(text).toMatch(/What a job costs you\..*Cleaner pay An hour.*Taxes and insurance on top.*Rent, software, office.*What you want to keep 35%/);
    data["services:profile"] = { ...profile, canEdit: false, costs: null };
    expect(words(render("manager", <PricingSetup />))).toContain("Only the Owner sees this.");
  });
});

describe("homes with their own price", () => {
  const row = {
    id: "pp1",
    propertyId: "p1",
    property: "12 Elm St, Austin",
    address: "12 Elm St, Austin",
    customerId: "c1",
    customer: "Dana Whitfield",
    baseCents: 18500,
    laborMinutes: null,
    addedTasks: ["Water the plants", "Feed the cat"],
    extras: [{ id: "oven-extra", label: "Oven interior", included: false, priceCents: 3000, serviceCents: 3500, unit: "per visit" }],
    until: { kind: "review", date: "2027-03-10" },
    untilWords: "Review by March 10, 2027",
    dueSoon: true,
    lapsed: false,
    reason: "Walkthrough.",
    state: "active",
    approvedAt: Date.UTC(2027, 1, 20),
    approvedBy: "Dana",
    catalogVersion: 1,
    catalogMoved: true,
    endedAt: null,
    endedReason: null,
    changeId: "ch1",
  };
  const prices = (over: Record<string, unknown> = {}) => ({ live: true, active: [row], waiting: [{ changeId: "ch2", state: "in_review", property: "40 Oak Ave, Austin", customer: "Sam Lee", baseCents: 15000, untilWords: null, submittedAt: 1, replacesOwnPrice: false }], past: [], today: "2027-03-01", canPropose: true, canEnd: true, ...over });

  const open = (role: Role, over: Record<string, unknown> = {}) => {
    at(role === "office" ? "office" : role === "manager" ? "manager" : "waiting");
    data["propertyPrices:forService"] = prices(over);
    search = "part=own";
    return words(page(role));
  };

  it("shows what each pays and until when, the one to look at again, and the ones that wait", () => {
    const text = open("owner");
    expect(text).toContain("1 home has its own price.");
    expect(text).toContain("12 Elm St, Austin, look at its price $185. Review by March 10, 2027 Look at it");
    expect(text).toContain("Dana Whitfield. Review by March 10, 2027. 2 more tasks. 1 extra of its own $185");
    expect(text).toContain("40 Oak Ave, Austin Waits for your yes $150");
    expect(text).toContain("Give a home its own");
  });

  it("lets a Manager give one, and an office member only read", () => {
    expect(open("manager", { canEnd: false })).toMatch(/Give a home its own.*Waits for Rae’s yes/);
    const office = open("office", { canEnd: false, canPropose: false });
    expect(office).not.toContain("Give a home its own");
    expect(office).toContain("$185");
  });

  it("says plainly when every home pays the same", () => {
    expect(open("owner", { active: [], waiting: [] })).toContain("Every home pays the same.");
  });
});

describe("finishing a draft", () => {
  const blank = (): Spec => ({ ...blankSpec("residential"), name: "Deep clean" });

  it("splits what is missing into what Selestial writes and what only the company says", () => {
    const gaps = gapsOf({ ...blank(), illustrative: true, requirements: [{ id: "ins", label: "Insurance for work at height", confirmed: false }] });
    const by = (kind: string) => gaps.filter((g) => g.kind === kind).map((g) => g.id);
    expect(by("selestial")).toEqual(["summary", "included", "excluded"]);
    expect(by("price")).toEqual(["price"]);
    expect(by("confirm")).toEqual(["illustrative", "req-ins"]);
    // A finished service has nothing left.
    expect(gapsOf(spec())).toEqual([]);
  });

  it("asks Selestial only for words and lists, never for an amount", () => {
    const request = finishRequest(gapsOf(blank()));
    expect(request).toContain("customer description");
    expect(request).toContain("included tasks");
    expect(request).toContain("Don't change any price or amount, and don't submit or publish.");
    expect(request).not.toMatch(/\$\d/);
  });

  it("offers the Owner prices from their own costs, with how it got there, and never a Manager", () => {
    at("waiting", "windows");
    const standard = TEMPLATES.find((t) => t.id === "res-standard")!.spec;
    const view = data["services:service"] as { draft: object };
    data["services:service"] = { ...view, draft: { ...view.draft, spec: { ...standard, illustrative: true } } };
    search = "part=finish";
    const text = words(page("owner", "windows"));
    expect(text).toMatch(/From your costs: \$\d+ and up.*Use these How it got there/);
    expect(text).toContain("Are these your prices?");
    data["services:profile"] = { ...(data["services:profile"] as object), costs: null };
    data["services:service"] = { ...(data["services:service"] as object), canPublish: false, owner: "Rae" };
    const manager = words(page("manager", "windows"));
    expect(manager).not.toContain("From your costs");
    expect(manager).toContain("Are these your prices?");
  });
});

describe("a price list sorted by Selestial", () => {
  const found = (over: Record<string, unknown> = {}) => ({ id: "s1", name: "Weekly cleaning", category: "residential", summary: "", method: "size_bands", price: null, needsPrice: false, bands: [{ from: 0, to: 1001, amountCents: 9750, ref: "Row 2, column B" }, { from: 1001, to: 1401, amountCents: 11594, ref: "Row 9, column B" }], schedule: "every_7_days", discounts: [], included: [], excluded: [], unclear: [], decision: "pending", ...over });
  const arrangement = (over: Record<string, unknown> = {}) => ({ state: "ready", run: 1, startedAt: 1, services: [found()], extras: [{ id: "x1", label: "Inside the oven", priceCents: 3000, per: "visit", ref: "Row 12, column C", serviceIds: ["s1"] }], left: [{ text: "Membership box", why: "A benefit, not a service" }], questions: [], missed: [{ text: "$12", ref: "Row 6, column C" }], ...over });
  const file = (over: Record<string, unknown> = {}) => ({ id: "i1", name: "prices.csv", kind: "csv", state: "review", error: null, source: "WEEKLY,$97.50", rows: [{ id: "r1", sourceRef: "Row 1", raw: "WEEKLY, $97.50", name: "WEEKLY", priceCents: 9750, unitRaw: "", method: null, scope: "", flags: [], flagWords: [], decision: "pending" }], arrangement: arrangement(), canArrange: true, replaceable: 0, canEdit: true, ...over });
  const show = (over: Record<string, unknown> = {}) => {
    data["servicesImports:get"] = file(over);
    return render("owner", <ImportReview importId="i1" />);
  };

  it("shows each service, the extras, what wasn't used, and that nothing goes live", () => {
    const text = words(show());
    expect(text).toContain("It found 1 service.");
    expect(text).toContain("Weekly cleaning $97.50 to $115.94 per visit, by size Every 7 days 2 rows");
    expect(text).toContain("Inside the oven, $30 On Weekly cleaning. Row 12, column C");
    expect(text).toContain("1 amount left over $12, row 6, column C. Nothing says what it’s for");
    expect(text).toContain("Every price is copied from your list. Nothing goes live yet. Make 1 draft");
    expect(text).not.toContain("made from single rows");
  });

  it("offers to swap earlier one-row drafts only when there are some, and says which are safe to remove", () => {
    expect(words(show({ replaceable: 14 }))).toContain("Remove the 14 drafts made from single rows Only ones nobody has touched");
  });

  it("won't draft an hourly price until someone says whose hour it is, and opens that one to ask", () => {
    const html = show({ arrangement: arrangement({ services: [found({ name: "Help", method: "hourly_unclear", bands: [], schedule: null, minimumHours: 3, price: { amount: 6000, ref: "Line 2" } })] }) });
    expect(words(html)).toContain("Help Who is the hourly price for?");
    expect(words(html)).toContain("Say who the hourly price is for: Help.");
    expect(html).toMatch(/<button[^>]*disabled[^>]*>(?:(?!<\/button>).)*Make 1 draft/);
  });

  it("offers to sort a list read before, says when it is sorting, and keeps the rows when it can't", () => {
    expect(words(show({ arrangement: null }))).toContain("It can find which rows go together Sort it for me");
    expect(words(show({ arrangement: null, canArrange: false }))).not.toContain("Sort it for me");
    expect(words(show({ arrangement: arrangement({ state: "working", services: [] }) }))).toContain("Selestial is sorting your list.");
    const failed = words(show({ arrangement: arrangement({ state: "failed", services: [], problem: "Selestial is busy right now." }) }));
    expect(failed).toContain("Selestial is busy right now.");
    expect(failed).toContain("Row by row");
  });
});
