import { existsSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { LAYER_ROLES } from "../../../../convex/lib/calendar/model";
import { shownEvent } from "../../../../convex/lib/google/calendar";
import { DOCUMENT_KINDS, DOCUMENT_VERSIONS, inForce, versionById } from "../../../../convex/lib/trust/documents";
import { CHAT_MODELS } from "../../../../convex/lib/ai/chatModels";
import { REGISTRY } from "../../../../convex/lib/ai/registry";
import { SEED } from "../../../../convex/lib/trust/seed";
import { BUILT } from "../../../../convex/lib/integrations";
import { eventJson } from "../../../../convex/lib/marketing/metaDataset";
import { CONVERSION_STAGES } from "../../../../convex/lib/marketing/schema";
import { ACTIONS, initialLevel } from "../../../../convex/lib/permissionCatalog";
import { buildRequest, withoutPoster } from "../../../../convex/lib/research/grok";
import { SESSION_MS } from "../../../../convex/lib/support/catalog";
import { DOCUMENT_TEXTS, textFor } from "./index";

const LINK = /\[([^\]]+)\]\(([^)]+)\)/g;

/** The page a site path is served from, under src/app. */
const pageExists = (href: string) => existsSync(path.join(process.cwd(), "src/app", href.split(/[?#]/)[0], "page.tsx"));

describe("the public documents", () => {
  it("has text for every listed version, and a page for every kind", () => {
    for (const version of DOCUMENT_VERSIONS) expect(DOCUMENT_TEXTS[version.id], version.id).toBeDefined();
    for (const kind of DOCUMENT_KINDS) expect(pageExists(`/${kind}`), kind).toBe(true);
  });

  it("names Divine Agency LLC as Selestial's operator with the full address in every current text, and leaves earlier versions as people accepted them", () => {
    const short = "7404 Executive Place, Lanham, MD 20706";
    const full = "7404 Executive Place, Suite 400 #1014, Lanham, MD 20706";
    const before = { terms: "terms-2026-11-16", privacy: "privacy-2026-12-10", messaging: "messaging-2026-12-10", eula: "eula-2026-11-24" };
    const text = (id: string) => JSON.stringify({ ...DOCUMENT_TEXTS[id], versionId: "" });
    for (const kind of ["terms", "privacy", "messaging", "eula"] as const) {
      const renamed = text(`${kind}-2026-12-22`);
      expect(text(before[kind]), kind).not.toMatch(/Selestial LLC|Suite 400/);
      expect(renamed, kind).toBe(text(before[kind]).replaceAll("Divine Agency LLC", "Selestial LLC"));
      // Messaging Practices gives no address, so it has no second version of December 22.
      const addressed = text(kind === "messaging" ? "messaging-2026-12-22" : `${kind}-2026-12-22b`);
      expect(addressed, kind).toBe(renamed.replaceAll(short, full));
      const now = text(`${kind}-2026-12-24`);
      // The Privacy Notice has later versions, for live chat and for leads from Meta (below): this names the operator as before.
      expect(textFor(kind).versionId, kind).toBe({ privacy: "privacy-2026-12-30", terms: "terms-2026-12-28" }[kind as string] ?? `${kind}-2026-12-24`);
      expect(text(textFor(kind).versionId), kind).not.toMatch(/Selestial LLC/);
      expect(now, kind).not.toMatch(/Selestial LLC/);
      expect(now, kind).not.toContain(short);
      expect(now, kind).toMatch(/Divine Agency LLC, which operates Selestial|(operated|provided and operated) by Divine Agency LLC/);
      // Only the name, and the word for what the company does, are different.
      const plain = (words: string) => words.replaceAll("which operates", "which runs").replaceAll("It is operated by", "It is run by").replaceAll("provided and operated by", "provided by");
      expect(plain(now), kind).toBe(addressed.replaceAll("Selestial LLC", "Divine Agency LLC"));
      if (kind !== "messaging") expect(now, kind).toContain(full);
    }
  });

  it("keeps links out of the lead, where they are not turned into links", () => {
    for (const kind of DOCUMENT_KINDS) expect(textFor(kind).lead, kind).not.toMatch(LINK);
  });

  it("links only to pages that exist, or to an email address", () => {
    for (const kind of DOCUMENT_KINDS) {
      const paragraphs = textFor(kind).sections.flatMap((section) => section.blocks.flatMap((block) => ("p" in block ? [block.p] : "list" in block ? block.list : "note" in block ? [block.note] : [])));
      for (const text of paragraphs) {
        for (const [, , href] of text.matchAll(LINK)) {
          if (href.startsWith("mailto:")) continue;
          expect(pageExists(href), `${kind}: ${href}`).toBe(true);
        }
      }
    }
  });

  it("states the EULA's license, restrictions and ownership of output, and defers to the Terms", () => {
    const eula = textFor("eula");
    const all = JSON.stringify(eula.sections);
    expect(eula.sections.map((section) => section.id)).toEqual(expect.arrayContaining(["license", "restrictions", "your-content-and-output", "our-property-and-feedback", "warranty-liability-law"]));
    expect(all).toContain("non-exclusive, non-transferable, non-sublicensable and revocable license");
    expect(all).toMatch(/benchmarks/);
    expect(all).toMatch(/scrape/);
    expect(all).toContain("we assign them to your business");
    expect(all).toContain("the Terms of Service apply");
  });

  it("publishes the cookie page that lists the campaign cookie and the server-side Meta events", () => {
    const cookies = textFor("cookies");
    expect(cookies.versionId).toBe("cookies-2026-12-30");
    expect(inForce(versionById("cookies-2026-11-29")!, [])).toBe(true);
    const all = JSON.stringify(cookies.sections);
    expect(all).toContain("selestial_attr, kept for 90 days");
    expect(all).toContain("Measurement from our servers");
    expect(all).toContain("nothing is sent from our servers either");
    // The earlier version's text is unchanged.
    expect(JSON.stringify(DOCUMENT_TEXTS["cookies-2026-11-16"].sections)).not.toContain("selestial_attr");
  });

  it("covered live chat for one day in the approved words, then went back to the words before it", () => {
    const chat = ["When you use live chat in the app, we keep your name, email address, company name and what you write or attach, so we can answer you.", "Crisp IM SAS, which provides our live chat, receives those details and your browser and IP address. It is not given your customers', cleaners' or applicants' records."];
    const row = ["Live chat", "Crisp", "Essential", "crisp-client cookie and storage, on the app pages, up to 6 months", "Keeps your conversation with our team."];
    // Each addition taken out once, wherever it stands, leaves the version before.
    const without = (id: string, additions: unknown[]) =>
      additions.reduce<string>((words, addition) => {
        const added = `${JSON.stringify(addition)},`;
        expect(words.split(added), id).toHaveLength(2);
        return words.replace(added, "");
      }, JSON.stringify(DOCUMENT_TEXTS[id].sections));
    expect(without("privacy-2026-12-25", [{ p: chat[0] }, chat[1]])).toBe(JSON.stringify(DOCUMENT_TEXTS["privacy-2026-12-24"].sections));
    expect(without("cookies-2026-12-25", [row])).toBe(JSON.stringify(DOCUMENT_TEXTS["cookies-2026-11-29"].sections));
    for (const [kind, before] of [["privacy", "privacy-2026-12-24"], ["cookies", "cookies-2026-11-29"]] as const) {
      const after = DOCUMENT_TEXTS[`${kind}-2026-12-26`];
      expect(inForce(versionById(`${kind}-2026-12-26`)!, []), kind).toBe(true);
      expect({ ...after, versionId: "" }).toEqual({ ...DOCUMENT_TEXTS[before], versionId: "" });
      expect(JSON.stringify(textFor(kind))).not.toMatch(/crisp|live chat/i);
    }
  });

  it("lists the website chat, which waits for the visitor's choice, and changes nothing else on the cookie page", () => {
    const now = DOCUMENT_TEXTS["cookies-2026-12-30"];
    const before = DOCUMENT_TEXTS["cookies-2026-12-26"];
    expect(inForce(versionById("cookies-2026-12-30")!, [])).toBe(true);
    const section = now.sections.find((row) => row.id === "website-chat")!;
    expect(JSON.stringify(section)).toContain("If you allow Advertising");
    expect(JSON.stringify(section)).toContain("the chat never loads");
    // One row, one section and one line. Taken out again, the words are the version before.
    const without = now.sections
      .filter((row) => row !== section)
      .map((row) => ({
        ...row,
        blocks: row.blocks.flatMap((block) => {
          if ("p" in block && block.p?.startsWith("The website chat runs HighLevel's own program")) return [];
          return ["table" in block && block.table ? { ...block, table: { ...block.table, rows: block.table.rows.filter((cells) => cells[0] !== "Website chat") } } : block];
        }),
      }));
    expect(without).toEqual(before.sections);
  });

  it("covers leads from Meta as the code handles them, and changes nothing else", () => {
    const now = DOCUMENT_TEXTS["privacy-2026-12-27"];
    const before = DOCUMENT_TEXTS["privacy-2026-12-26"];
    expect(inForce(versionById("privacy-2026-12-27")!, [])).toBe(true);
    // One new section and one new line about sharing. Taken out again, the words are the version before.
    const added = now.sections.find((section) => section.id === "facebook-and-instagram")!;
    const line = "Meta, only for a cleaning company whose Owner turns it on";
    const without = now.sections.filter((section) => section !== added).map((section) => ({ ...section, blocks: section.blocks.map((block) => ("list" in block && block.list ? { ...block, list: block.list.filter((item) => !item.startsWith(line)) } : block)) }));
    expect(without).toEqual(before.sections);
    expect(JSON.stringify(now.sections).split(line)).toHaveLength(2);
    const words = JSON.stringify(added);
    // Everything a company can choose to send is named, and nothing about the person is among it.
    for (const stage of CONVERSION_STAGES) expect(words).toContain(stage);
    const sent = eventJson({ stage: "paid", leadId: "900000000001001", eventId: "sel_paid_900000000001001", occurredAt: Date.UTC(2026, 11, 20), valueCents: 24_000, currency: "USD" });
    expect(sent).toContain('"user_data":{"lead_id":900000000001001}');
    expect(sent).not.toMatch(/"(em|ph|fn|ln|ct|st|zp|client_ip_address|client_user_agent)"/);
    expect(words).toContain("We do not send your name, contact details, address or answers.");
    expect(words).toContain("not treated as agreement to texts or marketing");
  });

  it("names the companies that run the AI models, how payments work and every provider, and changes nothing else", () => {
    const now = DOCUMENT_TEXTS["privacy-2026-12-28"];
    const before = DOCUMENT_TEXTS["privacy-2026-12-27"];
    expect(now.versionId).toBe("privacy-2026-12-28");
    expect(inForce(versionById("privacy-2026-12-28")!, [])).toBe(true);
    const all = JSON.stringify(now.sections);
    // What is no longer so is gone, and was there before.
    for (const old of ["No AI model provider is connected", "currently run on rules written in code", "does not take payments through the service", "not live yet", "does not ask for payment card or bank details"]) {
      expect(JSON.stringify(before.sections), old).toContain(old);
      expect(all, old).not.toContain(old);
    }
    // Every provider and maker the code can send a company's records to is named, and so is every provider on the Subprocessors page.
    const ai = JSON.stringify(now.sections.find((section) => section.id === "ai-and-automated-decisions"));
    const NAMES = { anthropic: "Anthropic", openai: "OpenAI", google: "Google", openrouter: "OpenRouter", elevenlabs: "ElevenLabs", xai: "xAI", deepseek: "DeepSeek", moonshot: "Moonshot" } as const;
    // Higgsfield makes nothing until this notice names it (docs/marketing/10-higgsfield.md, "Before it is switched on"): it is off by
    // default and needs staff's approval as well as its switch. Selestial's own ad renderer isn't another company.
    const NOT_IN_USE = ["higgsfield", "worker"] as const;
    for (const entry of Object.values(REGISTRY)) if (entry.primary.provider === "higgsfield") expect(entry).toMatchObject({ optional: true, needsApproval: true });
    const used = Object.values(REGISTRY).filter((entry) => entry.implemented).flatMap((entry) => [entry.primary, ...entry.fallbacks].map((row) => row.provider));
    for (const name of [...used, ...CHAT_MODELS.map((model) => model.maker)]) if (!(NOT_IN_USE as readonly string[]).includes(name)) expect(ai, name).toContain(NAMES[name as keyof typeof NAMES]);
    for (const provider of SEED.providers.filter((row) => row.status !== "planned" && row.key !== "xai")) expect(all, provider.key).toContain(provider.name.split(" (")[0].replace(" Maps Platform", ""));
    // The accounts it names are the ones a company can connect (convex/lib/integrations.ts), and not a system a company moves from, such as Jobber.
    const words: Record<string, string> = { stripe: "Stripe", square: "Square", gmail: "Gmail", "texting-number": "Telnyx", quo: "Quo", highlevel: "HighLevel", "google-drive": "Drive", "google-calendar": "Calendar", "google-business-profile": "Business Profile", "google-ads": "Google Ads", "google-local-services-ads": "Google Ads", "google-sheets": "Sheets", "quickbooks-online": "QuickBooks Online" };
    for (const id of BUILT) expect(all, id).toContain(words[id] ?? `no words for ${id}`);
    expect(all).not.toMatch(/jobber|housecall|bookingkoala/i);
    // The same words on what agents may start out doing as the Security Overview.
    expect(ai).toContain("answer a client's question from their own records, acknowledge a request, acknowledge a complaint, and send the payment link for an existing invoice");
    // New: payments and connected accounts. The other sections differ only in the corrected lines.
    expect(now.sections.map((section) => section.id).filter((id) => !before.sections.some((section) => section.id === id))).toEqual(["connected-accounts", "payments"]);
    const changed = now.sections.filter((section) => JSON.stringify(section) !== JSON.stringify(before.sections.find((row) => row.id === section.id))).map((section) => section.id);
    expect(changed).toEqual(["what-we-collect", "connected-accounts", "how-we-use", "ai-and-automated-decisions", "payments", "sharing"]);
  });
  it("says what xAI searches for and what is kept from public X posts, as the code does it, and changes nothing else", () => {
    const now = DOCUMENT_TEXTS["privacy-2026-12-28b"];
    const before = DOCUMENT_TEXTS["privacy-2026-12-28"];
    expect(inForce(versionById("privacy-2026-12-28b")!, [])).toBe(true);
    const lines = (doc: typeof now, id: string) => doc.sections.find((section) => section.id === id)!.blocks.flatMap((block) => ("list" in block && block.list ? block.list : []));
    const added = (id: string) => lines(now, id).filter((line) => !lines(before, id).includes(line));
    // Two new lines, and a few words in the list of providers. Taken out again, the words are the version before.
    expect(added("ai-and-automated-decisions")).toEqual([expect.stringMatching(/^xAI searches the public web and X/)]);
    expect(added("what-we-collect")).toEqual([expect.stringMatching(/^Public posts on X that ask for a cleaner/)]);
    const words = " (including xAI, which also searches the public web and X for us)";
    expect(added("sharing")).toHaveLength(1);
    const dropped = [...added("ai-and-automated-decisions"), ...added("what-we-collect")].reduce((all, line) => all.replace(`,${JSON.stringify(line)}`, ""), JSON.stringify(now.sections)).replace(words, "");
    expect(dropped).toBe(JSON.stringify(before.sections));
    // The Subprocessors page names it too.
    expect(SEED.providers.find((row) => row.key === "xai")).toMatchObject({ name: "xAI", status: "in_use" });
    // What the notice says is what the code does: the request holds the question, the area and the kinds of business, and a post is kept without its author.
    const body = JSON.stringify(buildRequest({ question: "Businesses that opened. First: offices.", location: "Austin, TX", watch: "openings" }, "grok-4.7", "2026-12-28"));
    expect(body).toContain("Austin, TX");
    const kept = JSON.stringify(withoutPoster({ business: "Pat Doe", domain: null, fact: "@patdoe asked for a cleaner.", openedOn: null, publishedOn: "2026-12-20", geography: "Austin, TX", sourceUrl: "https://x.com/patdoe/status/1", sourceTitle: "Pat Doe on X", publisher: "patdoe", basis: "verified", validation: "cited", alsoSeenAt: [], conflict: null, nextAction: "Reply to @patdoe", observedAt: 0 }));
    expect(kept).not.toMatch(/pat ?doe/i);
    expect(kept).toContain("https://x.com/i/status/1");
  });


  it("says which Google Calendar events are shown, to whom and what is kept of them, as the code does it, and changes nothing else", () => {
    const now = textFor("privacy");
    expect(now.versionId).toBe("privacy-2026-12-30");
    expect(inForce(versionById("privacy-2026-12-30")!, [])).toBe(true);
    expect(versionById("privacy-2026-12-30")!.ownerApproved!.note).toContain("No review by counsel is recorded");
    const all = JSON.stringify(now.sections);
    const added = "showing the events on the calendars the Owner chooses to the company's Owners and Managers, ";
    const kept = "; we keep an event's title, place, times and link, never its description or guests, and only that the time is busy when it is marked private";
    expect(all).toContain(added);
    expect(all.replace(added, "").replace(kept, "")).toBe(JSON.stringify(DOCUMENT_TEXTS["privacy-2026-12-29"].sections));
    // Owners and Managers, and nobody else.
    expect(LAYER_ROLES.external).toEqual(["owner", "manager"]);
    const event = { id: "e1", summary: "Dentist", location: "12 Elm St", description: "Bring the forms", attendees: [{ email: "guest@example.com" }], htmlLink: "https://www.google.com/calendar/event?eid=1", start: { dateTime: "2026-12-30T15:00:00Z" }, end: { dateTime: "2026-12-30T16:00:00Z" } };
    expect(Object.keys(shownEvent(event as never, () => 0)!).sort()).toEqual(["endsAt", "id", "link", "place", "startsAt", "title"]);
    expect(shownEvent({ ...event, visibility: "private" } as never, () => 0)).toEqual({ id: "e1", title: "Busy", private: true, startsAt: Date.UTC(2026, 11, 30, 15), endsAt: Date.UTC(2026, 11, 30, 16) });
  });

  it("lists every hiring step an Owner can hand over in the Privacy Notice and the Security Overview, as the permission catalog has them, and changes nothing else", () => {
    const [privacy, security] = [DOCUMENT_TEXTS["privacy-2026-12-29"], textFor("security")];
    expect([privacy.versionId, security.versionId]).toEqual(["privacy-2026-12-29", "security-2026-12-29"]);
    for (const id of [privacy.versionId, security.versionId]) {
      expect(inForce(versionById(id)!, [])).toBe(true);
      // What the owner said is recorded as said. No review is claimed.
      expect(versionById(id)!.ownerApproved!.note).toContain("No review by counsel is recorded");
    }
    // Each step an agent can take on a hire is off, or asks first, until an Owner hands it over: and each is named.
    const steps = { "recruiter.decline_fixed_requirement": /declin/, "recruiter.send_standing_offer": /offer/, "recruiter.send_standing_agreement": /sign/, "recruiter.activate_worker": /active/ };
    for (const [key, word] of Object.entries(steps)) {
      expect(["off", "propose"], key).toContain(initialLevel(ACTIONS.find((def) => def.key === key)!));
      for (const doc of [privacy, security]) expect(JSON.stringify(doc.sections), `${doc.versionId} ${key}`).toMatch(word);
    }
    const ai = JSON.stringify(privacy.sections.find((section) => section.id === "ai-and-automated-decisions"));
    expect(ai).toContain("no AI model makes that decision");
    expect(ai).toContain("ask for a person to look at their application");
    expect(ai).not.toContain("Agents do not decide who is hired");
    const changed = (now: typeof privacy, before: string) => now.sections.filter((section, index) => JSON.stringify(section) !== JSON.stringify(DOCUMENT_TEXTS[before].sections[index])).map((section) => section.id);
    expect(changed(privacy, "privacy-2026-12-28b")).toEqual(["what-we-collect", "ai-and-automated-decisions"]);
    expect(changed(security, "security-2026-12-26b")).toEqual(["agents"]);
    // Earlier versions stay as people read them.
    expect(JSON.stringify(DOCUMENT_TEXTS["privacy-2026-12-28b"].sections)).toContain("Agents do not decide who is hired");
    expect(JSON.stringify(DOCUMENT_TEXTS["security-2026-12-26b"].sections)).toContain("There is one hiring step the Owner can hand over");
  });

  it("says in the Terms how paying works, and changes nothing else", () => {
    const now = textFor("terms");
    const before = DOCUMENT_TEXTS["terms-2026-12-24"];
    expect(now.versionId).toBe("terms-2026-12-28");
    expect(inForce(versionById("terms-2026-12-28")!, [])).toBe(true);
    const fees = JSON.stringify(now.sections.find((section) => section.id === "fees"));
    expect(fees).not.toContain("does not charge through the service today");
    expect(fees).toContain("Stripe takes the payment");
    expect(fees).toContain("does not hold it and takes no fee from it");
    // What was promised before any fee stays promised.
    expect(fees).toContain("No fee applies until you do.");
    expect(now.sections.filter((section) => section.id !== "fees")).toEqual(before.sections.filter((section) => section.id !== "fees"));
  });

  it("says in the Security Overview what agents may start out doing, as the permission catalog has it, and changes nothing else", () => {
    const now = DOCUMENT_TEXTS["security-2026-12-26"];
    const before = DOCUMENT_TEXTS["security-2026-11-16"];
    expect(inForce(versionById("security-2026-12-26")!, [])).toBe(true);
    // The four actions the text lists are the only outward ones that start above asking a person.
    expect(ACTIONS.filter((def) => def.outsider && !["off", "propose"].includes(initialLevel(def))).map((def) => def.key)).toEqual(["care.answer_question", "care.acknowledge", "care.send_invoice_link", "care.complaint_intake"]);
    // Declining on a published requirement is off to begin with: an applicant is asked about first, until the Owner allows it.
    expect(initialLevel(ACTIONS.find((def) => def.key === "recruiter.decline_fixed_requirement")!)).toBe("propose");
    const agents = JSON.stringify(now.sections.find((section) => section.id === "agents"));
    expect(agents).toContain("answer a client's question from their own records, acknowledge a request, acknowledge a complaint, and send the payment link");
    expect(agents).toContain("decline an applicant whose answers do not meet a fixed requirement published with the job");
    expect(agents).not.toContain("would see start on Propose in every new workspace");
    expect(now.sections.filter((section) => section.id !== "agents")).toEqual(before.sections.filter((section) => section.id !== "agents"));
    expect(JSON.stringify(before.sections)).toContain("would see start on Propose in every new workspace");
  });

  it("says how staff can open a workspace, as support sessions work, and changes nothing else", () => {
    const now = DOCUMENT_TEXTS["security-2026-12-26b"];
    expect(inForce(versionById("security-2026-12-26b")!, [])).toBe(true);
    // The hour in the text is the session's own length.
    expect(SESSION_MS).toBe(60 * 60_000);
    const old = "Selestial staff have no access to a company's records through being staff.";
    const line = "Selestial staff can open a company's workspace only through a support session. It needs a second sign-in check and a written reason, ends after an hour unless the check is passed again to extend it, and is recorded.";
    expect(JSON.stringify(now.sections)).toBe(JSON.stringify(DOCUMENT_TEXTS["security-2026-12-26"].sections).replace(old, line));
    expect(JSON.stringify(now.sections)).toContain(line);
  });

  it("puts the owner-approved EULA in force, until staff withdraw it, and leaves other versions to staff", () => {
    const eula = versionById("eula-2026-11-24")!;
    const terms = versionById("terms-2026-11-16")!;
    expect(inForce(eula, [])).toBe(true);
    expect(inForce(eula, [{ documentId: eula.id, status: "withdrawn" }])).toBe(false);
    expect(inForce(eula, [{ documentId: eula.id, status: "published" }])).toBe(true);
    expect(inForce(terms, [])).toBe(false);
    expect(inForce(terms, [{ documentId: terms.id, status: "published" }])).toBe(true);
  });
});
