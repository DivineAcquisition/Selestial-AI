/**
 * The Agreements pages, drawn from what the test backend answered (tests/fixtures/agreementScreens.json, written by
 * convex/agreementScreens.test.ts with AGREEMENT_SCREENS_OUT). Each place an agreement can be says where it is and gives the one
 * thing to press; a role that can't act is told who can; and nothing is called signed, opened or arrived that wasn't recorded.
 */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CompanyProvider, type Role } from "@/components/app/company";
import { howOften, priceOf } from "@/lib/app/agreement-words";
import { splitConfirm, WORKFLOW } from "@/lib/app/agreements";

import type { Id } from "../../../../convex/_generated/dataModel";
import records from "../../../../tests/fixtures/agreementScreens.json";

let data: Record<string, unknown> = {};
let address = "";

vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : data[getFunctionName(ref)]),
  useMutation: () => async () => undefined,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/agreements/all", useRouter: () => ({ push: () => undefined, replace: () => undefined }), useSearchParams: () => new URLSearchParams(address) }));

const { AgreementsOverview } = await import("@/components/app/agreements/overview");
const { Library } = await import("@/components/app/agreements/library");
const { AgreementDetail } = await import("@/components/app/agreements/detail");
const { NewAgreement, NOT_ADVICE } = await import("@/components/app/agreements/new");
const { Templates } = await import("@/components/app/agreements/templates");
const { TemplateEditor } = await import("@/components/app/agreements/template");
const { DocumentView } = await import("@/components/app/agreements/document");
const { ReadinessBadge, WorkflowBadge } = await import("@/components/app/agreements/shared");
const { AgreementsForRecord } = await import("@/components/app/agreements/record");
const { DocumentsTab } = await import("@/components/app/clients/documents");

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const all = records as any;
const companyId = "company1" as Id<"companies">;
const as = (role: Role, node: React.ReactNode) => renderToStaticMarkup(<CompanyProvider company={{ companyId, name: "Harbor Clean Co.", timezone: "America/Chicago", role }}>{node}</CompanyProvider>);
/** What a person reads, without the markup. */
const read = (html: string) => html.replace(/<style[\s\S]*?<\/style>/g, "").replace(/<[^>]*>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").replace(/ ([.,?])/g, "$1");
const row = { id: "ag1", title: "Dana's weekly clean", typeLabel: "Recurring Residential Cleaning", workflow: "sent", lifecycle: "none", access: "company", effectiveOn: "2027-03-15", renewalOn: null, expiresOn: null, parties: [{ role: "company", name: "Elm" }, { role: "customer", name: "Dana Whitfield" }], version: 3, provenance: "unsigned", archived: false };

/** One agreement's page, as this role is answered. */
function page(name: string, role: "owner" | "office" = "owner") {
  const from = role === "office" ? all.office : all;
  data["companyAgreements:get"] = from.detail[name];
  data["companyAgreements:activity"] = from.activity[name];
  data["agreementSigning:blockers"] = from.blockers[name];
  return as(role, <AgreementDetail agreementId={all.ids[name]} />);
}

beforeEach(() => {
  address = "";
  data = { "companyAgreements:catalog": all.catalog, "companyAgreements:overview": all.overview, "companyAgreements:list": all.lists.all, "customers:list": all.customers, "cleaners:list": all.cleaners };
});

describe("the front page", () => {
  it("leads with what needs this person, the most pressing first, each going to its own page", () => {
    const html = as("owner", <AgreementsOverview />);
    const words = read(html);
    expect(words).toContain("4 need you.");
    expect(words.indexOf("Never arrived")).toBeLessThan(words.indexOf("Renews itself"));
    expect(words).toContain("say no by Wednesday");
    expect(words).toContain("16 answers to go");
    for (const name of ["theo", "grace", "lakeview", "priya", "hannah"]) expect(html, name).toContain(`href="/app/agreements/${all.ids[name]}"`);
    for (const href of ["/new", "/all?find=1", "/all?view=signed", "/templates", "/archive"]) expect(html, href).toContain(`href="/app/agreements${href}"`);
  });

  it("puts the outline on one box, never on all of them", () => {
    expect(as("owner", <AgreementsOverview />).split("0_0_0_1.5px_var(--color-brand-500)").length - 1).toBe(1);
  });

  it("gives the office only what is its own to do", () => {
    data["companyAgreements:overview"] = all.office.overview;
    const words = read(as("office", <AgreementsOverview />));
    expect(words).toContain("1 needs you.");
    expect(words).not.toContain("Jo Park");
  });

  it("shows a useful empty state, and says plainly when signing isn't connected", () => {
    data["companyAgreements:overview"] = { ...all.overview, total: 0, archived: 0, you: { count: 0, items: [] }, them: { count: 0, items: [] }, signed: { count: 0, items: [] }, signing: { configured: false, provider: null, testMode: false, why: "No e-signature provider is connected." } };
    const html = as("owner", <AgreementsOverview />);
    expect(html).toContain("No agreements yet");
    expect(html).toContain("No e-signature provider is connected");
    for (const href of ["/new", "/new?mode=upload", "/templates"]) expect(html).toContain(`href="/app/agreements${href}"`);
    data["companyAgreements:overview"] = { ...(data["companyAgreements:overview"] as object), canDraft: false };
    expect(as("office", <AgreementsOverview />)).not.toContain('href="/app/agreements/new"');
  });
});

describe("the list", () => {
  it("says who, what and whose turn, and splits by turn", () => {
    const html = as("owner", <Library preset="all" />);
    const words = read(html);
    expect(words).toContain("7 agreements.");
    for (const label of ["All 7", "You 4", "Them 1", "Signed 3", "Put away 1"]) expect(words).toContain(label);
    expect(words).toContain("Opened yesterday".toLowerCase());
    expect(html).toContain('aria-label="The Owner only"');
  });

  it("still opens an older address on what it named, and says which", () => {
    address = "view=missing";
    data["companyAgreements:list"] = all.lists.missing;
    expect(read(as("owner", <Library preset="all" />))).toContain("Answers missing");
    address = "";
    data["companyAgreements:list"] = all.lists.signatures;
    expect(read(as("owner", <Library preset="signatures" />))).toContain("Out to sign");
  });
});

describe("one agreement", () => {
  it.each([
    ["priya", "16 answers to go.", "Decide later"],
    ["lakeview", "Ready for your yes.", "Hold to approve"],
    ["approved", "Send it to sign?", "Send to sign"],
    ["hannah", "Hannah opened it yesterday.", "Remind Hannah"],
    ["yourTurn", "Rae signs next.", "Remind Rae"],
    ["theo", "Theo never got it.", "Hold to send it again"],
    ["takenBack", "You took it back.", "Send it again"],
    ["declined", "Olive said no.", "Send it again"],
    ["expired", "It ran out of time.", "Send it again"],
    ["marcus", "Signed. Starts Dec 28.", "Get the signed copy"],
    ["jo", "Signed and in force.", "Change something"],
    ["grace", "It renews itself Jan 15, 2027.", "Let it renew"],
    ["endsSoon", "It ends Feb 1, 2027.", "Renew it"],
    ["ended", "It ended Dec 1.", "Start a new one"],
    ["acme", "It's put away.", "Bring it back"],
  ])("%s: says “%s” and gives “%s”", (name, says, press) => {
    const words = read(page(name));
    expect(words).toContain(says);
    expect(words).toContain(press);
    // Its parts are one press away wherever it is.
    for (const part of ["Answers", "Who signs", "Dates", "Notes", "History", "Every word"]) expect(words, part).toContain(part);
  });

  it("says what a yes does beside every approval", () => {
    expect(read(page("lakeview"))).toContain("A yes means: this exact version is approved. Nothing is sent yet.");
    expect(read(page("theo"))).toContain("A yes means:");
  });

  it("shows a signature only where one was recorded, and never calls opened signed", () => {
    const words = read(page("hannah"));
    expect(words).toContain("Rae signed");
    expect(words).toContain("Hannah opened it");
    expect(words).toContain("Opened is not signed.");
    expect(words).not.toContain("Hannah signed");
    expect(page("hannah").match(/>Signed</g)).toHaveLength(1);
  });

  it("tells a role that can't act who can, and gives it nothing it would be refused", () => {
    const theo = read(page("theo", "office"));
    expect(theo).toContain("An Owner or Manager has to put the address right and send it again.");
    expect(theo).not.toContain("Hold to");
    const lakeview = read(page("lakeview", "office"));
    expect(lakeview).toContain("An Owner or Manager has to approve it.");
    expect(lakeview).not.toContain("A yes means");
    const grace = read(page("grace", "office"));
    expect(grace).toContain("An Owner or Manager decides on this one.");
    expect(grace).not.toContain("Let it renew");
  });

  it("has every version in its history, and what changed in the latest", () => {
    address = "view=history";
    data["companyAgreements:compare"] = all.compare;
    const words = read(page("hannah"));
    expect(words).toContain("4 versions.");
    expect(words).toContain("1 line changed.");
    expect(words).toContain("Inside appliances and the garage");
    expect(words).toContain("recorded 1 of 2 signatures");
    expect(words).toContain("From your template");
  });

  it("never asks the Owner for a signature they gave ahead, and never draws it before it is added", () => {
    const detail = all.detail.hannah;
    const waiting = { ...detail.requests[0], signers: detail.requests[0].signers.map((signer: object) => ({ ...signer, status: "pending", signedAt: null, viewedAt: null })) };
    page("hannah");
    data["companyAgreements:get"] = { ...detail, signedAhead: true, standing: { ...detail.standing, opened: null }, requests: [waiting] };
    const words = read(as("owner", <AgreementDetail agreementId={all.ids.hannah} />));
    expect(words).toContain("Rae signed ahead");
    expect(words).toContain("signed ahead, added last");
    expect(words).toContain("Remind Hannah");
    expect(words).not.toContain("Rae signed today");
    // Once it no longer covers this one, it is signed from the worker's own page: no email went out to remind them of.
    data["companyAgreements:get"] = { ...detail, signedAhead: true, standing: { ...detail.standing, kind: "your_signature", who: "Rae Owner" }, requests: [waiting], links: [{ id: "l1", table: "cleaners", recordId: "cleaner1", label: "Jo Park" }] };
    const html = as("owner", <AgreementDetail agreementId={all.ids.hannah} />);
    expect(html).toContain('href="/app/cleaners/cleaner1"');
    expect(read(html)).not.toContain("Remind");
  });

  it("an ended one is never called in force", () => {
    const words = read(page("ended"));
    expect(words).toContain("Ended");
    expect(words).not.toContain("In force");
  });
});

describe("starting one, and templates", () => {
  it("asks who first, and skips that when it comes from a client's page", () => {
    const words = read(as("owner", <NewAgreement />));
    expect(words).toContain("Who is it for?");
    expect(words).toContain(NOT_ADVICE);
    address = `customer=${all.customers[0]._id}`;
    const from = read(as("owner", <NewAgreement />));
    expect(from).toContain("What kind?");
    expect(from).toContain(all.customers[0].name);
    expect(from).toContain("Your template");
  });

  it("tells a role that can't start one who can", () => {
    data["companyAgreements:catalog"] = { ...all.catalog, capabilities: ["view"] };
    expect(read(as("office", <NewAgreement />))).toContain("An Owner or Manager can start one.");
  });

  it("takes a file without calling it signed or scanned", () => {
    address = "mode=upload";
    const words = read(as("owner", <NewAgreement />));
    expect(words).toContain("Choose a file");
    expect(words).toContain("does not scan files for viruses");
  });

  it("shows the company's own templates beside the starting texts, with the legal notice whole", () => {
    const words = read(as("owner", <Templates />));
    expect(words).toContain("2 of your own.");
    expect(words).toContain("Ready to use");
    expect(words).toContain("Draft, needs a yes");
    expect(words).toContain("not legal advice, and none has recorded legal review");
    for (const shelf of ["Homes", "Offices", "Rentals", "Special jobs", "Your team", "Add-ons", "Partners"]) expect(words, shelf).toContain(shelf);
  });

  it("asks for a yes on a template nobody approved, and shows each blank by its name", () => {
    data["agreementTemplates:get"] = all.template[all.templates.evenings];
    const words = read(as("owner", <TemplateEditor templateId={all.templates.evenings} />));
    expect(words).toContain("Version 1 needs a yes");
    expect(words).toContain("A yes means: your team can start agreements from these exact words.");
    expect(words).toContain("Company name");
    expect(words).not.toContain("{{");
    expect(words).not.toContain("Use it");
  });
});

describe("the words themselves", () => {
  it("marks every missing fact in a document where it is, and does not run the text as markup", () => {
    const html = renderToStaticMarkup(<DocumentView markdown={"# Title\n\n## 1. Price\n\nThe price is [[TO CONFIRM: Price per visit]] <script>alert(1)</script> a month."} />);
    expect(html).toContain("<mark");
    expect(html).toContain("Price per visit");
    expect(html).not.toContain("<script>");
    expect(html).toContain("&lt;script&gt;");
    expect(splitConfirm("a [[TO CONFIRM: x]] b").map((part) => part.missing)).toEqual([false, true, false]);
  });

  it("words each state without overclaiming", () => {
    expect(WORKFLOW.sent.meaning).toMatch(/Not delivered or signed until it reports so/);
    expect(WORKFLOW.partially_signed.label).toBe("Partially signed");
    expect(WORKFLOW.delivery_failed.tone).toBe("error");
    expect(renderToStaticMarkup(<WorkflowBadge workflow="signed" />)).toContain("Signed");
    expect(renderToStaticMarkup(<ReadinessBadge readiness="specialist_review" />)).toContain("Needs specialist review");
    expect(renderToStaticMarkup(<ReadinessBadge readiness="template" />).replace(/<[^>]*>/g, "")).toBe("Available template");
  });

  it("never makes up a price or how often", () => {
    const none = { visitCents: null, monthCents: null, fixedFee: null, frequency: null };
    expect(priceOf(none)).toBeNull();
    expect(howOften(null)).toBeNull();
    expect(priceOf({ ...none, visitCents: 16550, frequency: "weekly" })).toEqual({ figure: "$165.50", unit: "a visit" });
    expect(priceOf({ ...none, visitCents: 32000, frequency: "one time" })).toEqual({ figure: "$320", unit: "once" });
  });
});

describe("on other records", () => {
  it("shows only what the server returns for a record, and nothing about what it hides", () => {
    data["companyAgreements:forRecord"] = [];
    const html = as("office", <AgreementsForRecord table="cleaners" id="c1" />);
    expect(html).toContain("None you can see.");
    expect(html).not.toMatch(/hidden|restricted|\d+ more/i);
    data["companyAgreements:forRecord"] = [{ ...row, lifecycle: "in_force", workflow: "signed" }];
    expect(as("owner", <AgreementsForRecord table="customers" id="c1" />)).toContain("/app/agreements/ag1");
  });

  it("draws a client's agreement as its paper, and starts a new one for them", () => {
    data["clientDocuments:documents"] = all.clientPapers;
    const html = as("owner", <DocumentsTab profile={{ id: "c9", name: "Hannah Morales" } as never} />);
    const words = read(html);
    expect(words).toContain("$165");
    expect(words).toContain("opened yesterday");
    expect(words).toContain("1 of 2 signed");
    expect(html).toContain('href="/app/agreements/new?customer=c9"');
    expect(html).toContain('href="/app/agreements/new?mode=upload&amp;customer=c9"');
  });
});
