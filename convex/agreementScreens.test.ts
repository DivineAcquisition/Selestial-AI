/**
 * The Agreements pages as the server answers them: one made-up company on Monday, December 14, 2026, with an agreement in every
 * place one can be. It checks that each says where it is, and that a role sees only what is its own to do. Run with
 * AGREEMENT_SCREENS_OUT=1 it also writes tests/fixtures/agreementScreens.json, which the page tests and pictures are drawn from.
 *
 * @vitest-environment edge-runtime
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { addMember, company, start, withLinkSecret } from "../tests/harness";
import { api, internal } from "./_generated/api";
import { mockSigning, resetMockSigning, signBody } from "./lib/agreements/signing";

const SECRET = "test-signature-webhook-secret-0123456789";
const RAE = "rae@harborclean.example";
const BASE = {
  companySigner: "Rae Owner, Owner", governingState: "IL", exclusions: "Inside appliances", serviceStandard: "Completed checklist and photos", serviceWindow: "weekdays 9 AM to 1 PM", paymentDueDays: 7,
  paymentMethod: "card on file with the payment provider", depositCents: 0, suppliesBy: "company", specialProducts: "Unscented products", accessMethod: "Lockbox", alarmPets: "None", rescheduleNoticeHours: 24, lateCancelFeeCents: 2500,
  lockoutFeeCents: 2500, concernWindowHours: 48, correctiveRemedy: "A return visit at no charge", additionalWorkApproval: "written approval before any extra work", damageReportHours: 24,
};
const REGULAR = { ...BASE, serviceName: "Standard clean", scopeSummary: "Kitchen, bathrooms, floors and dusting", frequency: "every two weeks", visitDurationHours: 3, pricePerVisitCents: 16500, monthlyTotalCents: 35700, termMonths: 12, autoRenew: true, renewalNoticeDays: 30, terminationNoticeDays: 30, rateChangeNoticeDays: 30, lateFeePercent: 0 };

beforeEach(() => {
  vi.useFakeTimers();
  process.env.SIGNATURE_PROVIDER = "mock";
  process.env.SIGNATURE_WEBHOOK_SECRET = SECRET;
  resetMockSigning();
});
afterEach(() => {
  vi.useRealTimers();
  delete process.env.SIGNATURE_PROVIDER;
  delete process.env.SIGNATURE_WEBHOOK_SECRET;
});

it("says where every agreement is, and what each role can do about it", async () => {
  await withLinkSecret(async () => {
    const at = (iso: string) => vi.setSystemTime(new Date(iso));
    at("2026-01-05T15:00:00Z");
    const t = start();
    const { as, companyId } = await company(t, "rae-owner", "Harbor Clean Co.");
    const dana = await addMember(t, as, companyId, "dana-cruz", "manager");
    const office = await addMember(t, as, companyId, "omar-office", "office");
    const settle = () => t.finishAllScheduledFunctions(vi.runAllTimers);
    const client = async (name: string, email: string, line1: string, city: string, kind: "home" | "commercial" = "home") => {
      const customerId = await as.mutation(api.customers.create, { companyId, name, kind, email });
      const propertyId = await as.mutation(api.properties.create, { companyId, customerId, kind: kind === "home" ? "home" : "office", address: { line1, city, region: "IL", postalCode: "60201" } } as never);
      return { customerId, propertyId: propertyId as string, name, email };
    };
    type Client = Awaited<ReturnType<typeof client>>;
    const make = (docType: string, c?: Client, extra: Record<string, unknown> = {}) => as.mutation(api.companyAgreements.create, { companyId, docType, links: c ? [{ table: "customers", id: c.customerId }, { table: "properties", id: c.propertyId }] : undefined, ...extra } as never) as Promise<string>;
    const get = (agreementId: string, who = as) => who.query(api.companyAgreements.get, { companyId, agreementId });
    /** Answers what this document asks. An answer can bring a question of its own, so what is left is tried once more. */
    const fill = async (agreementId: string, answers: Record<string, unknown>) => {
      const given = new Set<string>();
      for (let round = 0; round < 2; round++) {
        const now = await get(agreementId);
        const asked = (now.sections as { questions: { key: string }[] }[]).flatMap((section) => section.questions.map((q) => q.key)).filter((key) => key in answers && !given.has(key));
        if (!asked.length) return;
        const saved = await as.mutation(api.companyAgreements.answer, { companyId, agreementId, baseVersion: now.currentVersion, answers: Object.fromEntries(asked.map((key) => [key, answers[key]])) as never });
        if (!saved.ok) throw new Error(saved.message);
        for (const key of asked) given.add(key);
      }
    };
    const signers = (agreementId: string, c: { name: string; email: string }, role = "customer") =>
      as.mutation(api.companyAgreements.setParties, { companyId, agreementId, parties: [{ role: "company", name: "Rae Owner", email: RAE, signer: true, order: 1 }, { role, name: c.name, email: c.email, signer: true, order: 2 }] } as never);
    const approve = async (agreementId: string) => {
      const now = await get(agreementId);
      await as.mutation(api.companyAgreements.approveVersion, { companyId, agreementId, version: now.currentVersion, hash: now.version.hash, acknowledgeSkipped: true });
    };
    const report = async (type: string, requestId: string, over: Record<string, unknown> = {}) => {
      const body = JSON.stringify({ eventId: `evt-${Math.random()}`, requestId, type, at: Date.now(), ...over });
      await t.fetch("/webhooks/signature", { method: "POST", headers: { "x-selestial-signature": await signBody(SECRET, body) }, body });
    };
    const send = async (agreementId: string) => {
      await as.mutation(api.agreementSigning.send, { companyId, agreementId });
      await settle();
      return mockSigning.requests.at(-1)!.providerRequestId;
    };
    const sign = async (agreementId: string, others: string[]) => {
      const request = await send(agreementId);
      for (const email of [RAE, ...others]) await report("signed", request, { signerEmail: email });
      await settle();
    };
    const regular = async (c: Client, startDate: string, over: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => {
      const id = await make("recurring_residential", c, extra);
      await fill(id, { ...REGULAR, counterpartySigner: c.name, startDate, ...over });
      await signers(id, c);
      return id;
    };

    // Signed in January for a year: 30 days' notice, so the last day to say no is this week.
    const graceClient = await client("Grace Chen", "grace@example.test", "22 Oak Street", "Chicago");
    const grace = await regular(graceClient, "2026-01-15");
    await approve(grace);
    await sign(grace, [graceClient.email]);
    at("2026-02-01T15:00:00Z");
    const acmeClient = await client("Acme Offices", "ops@acme.example", "9 Canal Street", "Chicago", "commercial");
    const acme = await make("one_time_residential", acmeClient);
    await fill(acme, { ...BASE, serviceName: "Move-out clean", scopeSummary: "Whole suite", frequency: "one time", visitDurationHours: 5, pricePerVisitCents: 42000, counterpartySigner: "Erin Lane", startDate: "2026-02-10" });
    await signers(acme, { name: "Erin Lane", email: acmeClient.email });
    await approve(acme);
    await sign(acme, [acmeClient.email]);
    await as.mutation(api.companyAgreements.archiveAgreement, { companyId, agreementId: acme, reason: "Finished" });

    // A cleaner's own agreement: only an Owner or Manager may read it.
    at("2026-09-01T15:00:00Z");
    const joId = await as.mutation(api.cleaners.create, { companyId, name: "Jo Park", engagement: "contractor", skills: [], email: "jo@example.test" } as never);
    await as.mutation(api.cleaners.setStatus, { companyId, cleanerId: joId, status: "ready" } as never);
    const jo = (await as.mutation(api.companyAgreements.create, { companyId, docType: "contractor_agreement", links: [{ table: "cleaners", id: joId }] } as never)) as string;
    const blank = await get(jo);
    const rest = Object.fromEntries((blank.sections as { questions: { key: string; type: string; choices?: string[] | null }[] }[]).flatMap((section) => section.questions).filter((q) => blank.readiness.missing.includes(q.key)).map((q) => [q.key, q.type === "bool" ? true : q.type === "money" ? 4500 : q.type === "int" ? 7 : q.type === "date" ? "2026-09-07" : q.type === "choice" ? (q.choices?.[0] ?? "IL") : q.type === "list" ? ["Cook County"] : "As agreed for each job"]));
    await fill(jo, { ...rest, governingState: "IL", companySigner: "Rae Owner, Owner", counterpartySigner: "Jo Park" });
    await signers(jo, { name: "Jo Park", email: "jo@example.test" }, "worker");
    await approve(jo);
    await sign(jo, ["jo@example.test"]);

    at("2026-12-01T15:00:00Z");
    const homes = await as.mutation(api.agreementTemplates.create, { companyId, title: "Home cleaning, every two weeks", docType: "recurring_residential", fromCatalog: true });
    await as.mutation(api.agreementTemplates.approve, { companyId, templateId: homes, version: 1 });
    const evenings = await as.mutation(api.agreementTemplates.create, { companyId, title: "Office evenings", docType: "office_janitorial", fromCatalog: true });

    at("2026-12-07T15:00:00Z");
    const theoClient = await client("Theo Grant", "theo@exmaple.test", "5 Linden Court", "Skokie");
    const theo = await regular(theoClient, "2026-12-18");
    await approve(theo);
    const lost = await send(theo);
    await report("bounced", lost, { signerEmail: theoClient.email });
    await settle();

    at("2026-12-10T15:00:00Z");
    const marcusClient = await client("Marcus Reed", "marcus@example.test", "310 Reed Avenue", "Chicago");
    const marcus = await make("deep_cleaning", marcusClient);
    await fill(marcus, { ...BASE, serviceName: "Deep clean", scopeSummary: "Every room, inside cabinets", frequency: "one time", visitDurationHours: 5, pricePerVisitCents: 32000, counterpartySigner: "Marcus Reed", startDate: "2026-12-28", sensitiveSurfaces: "None" });
    await signers(marcus, marcusClient);
    await approve(marcus);
    await sign(marcus, [marcusClient.email]);

    at("2026-12-11T15:00:00Z");
    const hannahClient = await client("Hannah Morales", "hannah@example.test", "107 Birch Street", "Evanston");
    const hannah = await regular(hannahClient, "2026-12-16", {}, { templateId: homes });
    const first = await get(hannah);
    await as.mutation(api.companyAgreements.saveText, { companyId, agreementId: hannah, baseVersion: first.currentVersion, markdown: first.version.markdown.replace("Inside appliances", "Inside appliances and the garage") });
    await approve(hannah);
    const out = await send(hannah);
    at("2026-12-12T16:00:00Z");
    await report("signed", out, { signerEmail: RAE });
    await report("delivered", out, { signerEmail: hannahClient.email });
    at("2026-12-13T18:00:00Z");
    await report("viewed", out, { signerEmail: hannahClient.email });
    await settle();

    at("2026-12-13T19:00:00Z");
    const lake = await client("Lakeview Dental Group", "office@lakeview.example", "800 Lake Avenue", "Chicago", "commercial");
    const lakeview = await make("office_janitorial", lake);
    await fill(lakeview, { ...REGULAR, exclusions: "Clinical waste", scopeSummary: "Four operatories, lobby, two restrooms", frequency: "weekly", consumablesBy: "customer", counterpartySigner: "Dr. Kim Alvarez", startDate: "2027-01-04", pricePerVisitCents: 14000, monthlyTotalCents: 182000, serviceWindow: "Monday, Wednesday and Friday after 6 PM", siteList: ["800 Lake Avenue"], taskFrequency: "Restrooms and floors every visit; glass weekly", afterHoursAccess: "Key and alarm code, last out sets the alarm", inspectionCadence: "Monthly", authorizedContacts: ["Dr. Kim Alvarez"] });
    const gaps = await get(lakeview);
    await fill(lakeview, Object.fromEntries((gaps.sections as { questions: { key: string; type: string; choices?: string[] | null }[] }[]).flatMap((section) => section.questions).filter((q) => gaps.readiness.missing.includes(q.key)).map((q) => [q.key, q.type === "bool" ? true : q.type === "money" ? 0 : q.type === "int" ? 2 : q.type === "date" ? "2027-01-04" : q.type === "choice" ? (q.choices?.[0] ?? "IL") : q.type === "list" ? ["800 Lake Avenue"] : "The last person out sets the alarm"])));
    await signers(lakeview, { name: "Dr. Kim Alvarez", email: lake.email });
    await as.mutation(api.companyAgreements.submitForReview, { companyId, agreementId: lakeview });
    await dana.mutation(api.companyAgreements.comment, { companyId, agreementId: lakeview, text: "Is the alarm code change included?" });

    at("2026-12-14T14:00:00Z");
    const priyaClient = await client("Priya Shah", "priya@example.test", "41 Maple Court", "Chicago");
    const priya = await make("recurring_residential", priyaClient, { templateId: homes });
    await fill(priya, { serviceName: "Standard clean", scopeSummary: "Kitchen, bathrooms, floors and dusting", exclusions: "Inside appliances", serviceStandard: "Completed checklist and photos", frequency: "every two weeks", governingState: "IL", companySigner: "Rae Owner, Owner", counterpartySigner: "Priya Shah", suppliesBy: "company", concernWindowHours: 48, correctiveRemedy: "A return visit at no charge" });

    at("2026-12-14T15:00:00Z");
    await t.mutation(internal.agreementRenewals.sweep, {});
    const ids: Record<string, string> = { grace, theo, marcus, hannah, lakeview, priya, jo, acme };
    const standing = async (id: string, who = as) => (await get(id, who)).standing;
    expect(Object.fromEntries(await Promise.all(Object.entries(ids).map(async ([name, id]) => [name, (await standing(id)).kind])))).toEqual({ grace: "renewal", theo: "not_arrived", marcus: "starts_later", hannah: "with_signer", lakeview: "review", priya: "draft", jo: "in_force", acme: "put_away" });
    const desk = await as.query(api.companyAgreements.overview, { companyId });
    expect(desk.you.items.map((row) => row.parties.find((party) => party.role !== "company")?.name)).toEqual(expect.arrayContaining(["Theo Grant", "Grace Chen", "Dr. Kim Alvarez", "Priya Shah"]));
    // Grace is counted twice: hers is signed, and it needs a decision.
    expect([desk.you.count, desk.them.count, desk.signed.count, desk.archived]).toEqual([4, 1, 3, 1]);
    // The office can write, not approve: what waits for a yes, a send or a renewal is with someone else.
    const officeDesk = await office.query(api.companyAgreements.overview, { companyId });
    expect(officeDesk.you.items.map((row) => row.id)).toEqual([priya]);
    await expect(get(jo, office)).rejects.toThrow();

    if (!process.env.AGREEMENT_SCREENS_OUT) return;
    delete process.env.SIGNATURE_PROVIDER;
    const list = (over: Record<string, unknown> = {}) => as.query(api.companyAgreements.list, { companyId, sort: "updated", offset: 0, limit: 20, ...over } as never);
    const shape = async (entries: Record<string, string>, who = as) => {
      const detail: Record<string, unknown> = {};
      const activity: Record<string, unknown> = {};
      const blockers: Record<string, unknown> = {};
      for (const [name, id] of Object.entries(entries)) {
        detail[name] = await get(id, who);
        activity[name] = await who.query(api.companyAgreements.activity, { companyId, agreementId: id });
        blockers[name] = await who.query(api.agreementSigning.blockers, { companyId, agreementId: id });
      }
      return { detail, activity, blockers };
    };
    const latest = await get(hannah);
    const lists: Record<string, unknown> = { all: await list(), archive: await list({ archived: true }) };
    for (const view of ["you", "them", "signed", "signatures", "failed", "renewals", "upcoming", "drafts", "review", "missing"]) lists[view] = await list({ view });
    const main = await shape(ids);
    const base = {
      catalog: await as.query(api.companyAgreements.catalog, { companyId }),
      overview: await as.query(api.companyAgreements.overview, { companyId }),
      lists,
      compare: await as.query(api.companyAgreements.compare, { companyId, agreementId: hannah, from: latest.currentVersion - 1, to: latest.currentVersion }),
      customers: await as.query(api.customers.list, { companyId }),
      cleaners: await as.query(api.cleaners.list, { companyId }),
      priyaRecord: await as.query(api.customers.get, { companyId, customerId: priyaClient.customerId }),
      templates: { homes, evenings },
      template: { [homes]: await as.query(api.agreementTemplates.get, { companyId, templateId: homes }), [evenings]: await as.query(api.agreementTemplates.get, { companyId, templateId: evenings }) },
      clientPapers: await as.query(api.clientDocuments.documents, { companyId, customerId: hannahClient.customerId } as never),
      office: { overview: officeDesk, catalog: await office.query(api.companyAgreements.catalog, { companyId }), ...(await shape({ theo, lakeview, priya, grace }, office)) },
    };

    // The places nobody is in on the front page above, each made after it was read.
    process.env.SIGNATURE_PROVIDER = "mock";
    const more: Record<string, string> = {};
    const olive = await client("Olive Park Yoga", "olive@example.test", "14 Park Row", "Oak Park");
    for (const name of ["approved", "takenBack", "declined", "expired", "ended", "yourTurn", "endsSoon"] as const) more[name] = await regular(olive, name === "ended" ? "2026-06-01" : name === "endsSoon" ? "2026-02-01" : "2027-01-11", name === "endsSoon" ? { autoRenew: false } : {});
    for (const id of Object.values(more)) await approve(id);
    await send(more.takenBack);
    await as.mutation(api.agreementSigning.withdrawRequest, { companyId, agreementId: more.takenBack } as never);
    await report("declined", await send(more.declined), { signerEmail: olive.email });
    await report("expired", await send(more.expired));
    await sign(more.ended, [olive.email]);
    await as.mutation(api.companyAgreements.changeLifecycle, { companyId, agreementId: more.ended, terminatedOn: "2026-12-01", terminationNote: "They moved away" });
    await sign(more.endsSoon, [olive.email]);
    await report("signed", await send(more.yourTurn), { signerEmail: olive.email });
    await settle();
    delete process.env.SIGNATURE_PROVIDER;
    const others = await shape(more);
    writeFileSync(join(process.cwd(), "tests/fixtures/agreementScreens.json"), `${JSON.stringify({ ids: { ...ids, ...more }, ...base, detail: { ...main.detail, ...others.detail }, activity: { ...main.activity, ...others.activity }, blockers: { ...main.blockers, ...others.blockers } }).replaceAll("rae-owner", "Rae Owner").replaceAll("dana-cruz", "Dana Cruz")}\n`);
  });
}, 90_000);
