/**
 * The Clients pages over what the test backend answered (tests/fixtures/clientScreens.json, written by
 * convex/clientScreens.test.ts): what each page leads with, that nothing the older pages could do is gone, and that a role is
 * never shown what isn't theirs.
 */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { TRACE } from "@/components/app/agreements/look";
import { CompanyProvider } from "@/components/app/company";
import type { TabId } from "@/lib/app/clients";

import { clientAnswers, clientIds } from "../../../../tests/visual/clients-fixture";

const NOW = Date.UTC(2026, 11, 14, 15);
let answers: Record<string, unknown> = {};
let search = "";
const answer = (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
  if (args === "skip") return undefined;
  const found = answers[getFunctionName(ref)];
  return typeof found === "function" ? found(args) : found;
};
vi.mock("convex/react", () => ({
  useQuery: answer,
  useMutation: () => async () => undefined,
  usePaginatedQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => ({ results: answer(ref, args) ?? [], status: "Exhausted", loadMore: () => undefined }),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/clients", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams(search) }));
vi.mock("@/components/app/use-now", () => ({ useNow: () => NOW }));

const { ClientsScreen } = await import("./directory");
const { EveryoneScreen } = await import("./everyone");
const { ClientProfileScreen } = await import("./profile");
const { NewClientScreen } = await import("./add-client");
const { ClientPanel } = await import("./panel");
const { ImportedNotesScreen } = await import("./imported-notes");

type Role = "owner" | "office";
function draw(node: React.ReactNode, { role = "owner" as Role, query = "", params = "" } = {}) {
  answers = clientAnswers(role, new URLSearchParams(params));
  search = query;
  return renderToStaticMarkup(<CompanyProvider company={{ companyId: "c" as never, name: "Harbor Clean Co.", timezone: "America/Chicago", role }}>{node}</CompanyProvider>);
}
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/ /g, " ").replace(/\s+/g, " ");
const headline = (html: string) => text(/<h1[^>]*>([\s\S]*?)<\/h1>/.exec(html)?.[1] ?? "").trim();
/** What the page finds today, said under its fixed name. */
const says = (html: string) => text(/<p data-page-says[^>]*>([\s\S]*?)<\/p>/.exec(html)?.[1] ?? "").trim();
const place = () => Object.keys(clientAnswers("owner", new URLSearchParams())).length && (clientAnswers("owner", new URLSearchParams())["clients:profile"] as (args: object) => { properties: { id: string }[] });
const one = (tab: TabId, who = "hannah", options: Parameters<typeof draw>[1] = {}) => {
  const id = clientIds[who];
  const first = tab === "properties" ? (place() as (args: object) => { properties: { id: string }[] })({ customerId: id }).properties[0]?.id : null;
  return draw(<ClientProfileScreen customerId={id} tab={tab} propertyId={first ?? null} />, options);
};
const PARTS: TabId[] = ["overview", "services", "conversations", "documents", "billing", "properties", "details"];

describe("what the old notes say", () => {
  it("shows each with the words it came from and says what confirming doesn't do", () => {
    const html = draw(<ImportedNotesScreen />);
    const words = text(html);
    for (const part of ["Prefers Maria", "Weekly, prefers Maria, never mornings.", "clients.csv", "Not confirmed", "It gives no discount or credit by itself.", "never books a visit, starts a service, gives a credit or sends a message"]) expect(words, part).toContain(part);
    expect(words).toContain("Hannah Morales");
    expect(text(draw(<ImportedNotesScreen />, { params: "clients=none" }))).toContain("Nothing to check.");
  });

  it("leaves deciding to an Owner or Manager, who alone see everyone's", () => {
    const office = draw(<ImportedNotesScreen />, { role: "office" });
    expect(text(office)).toContain("An Owner or Manager checks these.");
    expect(office).not.toContain("Maria");
    const page = one("overview", "hannah", { role: "office", params: "notes=1" });
    expect(text(page)).toContain("Prefers Maria");
    expect(text(page)).not.toContain("That's right");
  });

  it("is on the client's page beside what HighLevel holds, with what is missing said, and not there at all without any", () => {
    const words = text(one("overview", "hannah", { params: "notes=1" }));
    for (const part of ["What your old notes say", "3 things to check", "That's right", "In HighLevel", "An appointment there isn't a visit here", "still being read"]) expect(words, part).toContain(part);
    expect(text(one("overview"))).not.toContain("old notes");
  });
});

describe("the front of Clients", () => {
  it("leads with who needs someone, says why, and puts them first", () => {
    const html = draw(<ClientsScreen />);
    // The heading names the page and never changes. How many wait is on the view that shows them.
    expect(headline(html)).toBe("Clients");
    const words = text(html);
    expect(words).toMatch(/Need you 5/);
    expect(words.indexOf("One cleaner short")).toBeLessThan(words.indexOf("The lobby bin was missed on Friday"));
    expect(words.indexOf("Call back about the quote")).toBeLessThan(words.indexOf("Acme Offices"));
    // Dana Lee's visit has no cleaner yet, and Dispatch has it in hand: said on the row, never counted.
    expect(words).toContain("Mon, Dec 21, 9:00 AM. No cleaner yet");
    // Each person once, whichever list they came from.
    expect(html.match(new RegExp(`href="/app/clients/${clientIds.hannah}"`, "g"))).toHaveLength(1);
  });

  it("answers a search exactly, and says so when nobody matches", () => {
    expect(text(draw(<ClientsScreen />, { query: "q=okafor" }))).toMatch(/The Okafors .* 1 client(?! of)/);
    expect(text(draw(<ClientsScreen />, { query: "q=zzz" }))).toContain("Nobody matches");
    expect(text(draw(<ClientsScreen />, { params: "clients=none" }))).toContain("No clients yet");
    // Nobody waiting: there is no view for it, rather than one that says 0.
    expect(text(draw(<ClientsScreen />, { params: "clients=clear" }))).not.toContain("Need you");
  });

  it("keeps people who aren't clients yet out of the count of clients", () => {
    const html = draw(<EveryoneScreen />);
    expect(headline(html)).toBe("Everyone");
    expect(says(html)).toBe("11 clients.");
    expect(text(html)).toContain("11 clients");
    expect(text(html)).not.toContain("Priya Shah");
    expect(text(draw(<EveryoneScreen />, { query: "view=prospects" }))).toContain("Priya Shah");
  });

  it("lets only Owners and Managers pick several", () => {
    expect(draw(<EveryoneScreen />)).toContain("Pick Hannah Morales");
    expect(draw(<EveryoneScreen />, { role: "office" })).not.toContain("Pick Hannah Morales");
  });
});

describe("one client", () => {
  it("leads each page with its answer", () => {
    expect(PARTS.map((part) => headline(one(part)))).toEqual(["21 visits this past year. Next on Wednesday.", "2 booked.", "Hannah wrote this morning.", "No papers yet.", "$165 to come.", "107 Birch Street.", "All about Hannah."]);
    expect(headline(one("services", "hannah", { query: "view=plans" }))).toBe("Every 2 weeks, $165.");
    expect(headline(one("services", "hannah", { query: "view=history" }))).toBe("21 done.");
    expect(headline(one("overview", "priya"))).toBe("Priya has a quote. Follow up today.");
    expect(headline(one("overview", "nora"))).toBe("Nothing booked yet.");
  });

  it("opens the older address for quotes on their papers", () => {
    expect(text(one("services", "priya", { query: "view=quotes" }))).toContain("Quote, $185 a visit, every 2 weeks on Wednesday");
    // A quote is a paper too: the page never says there are none above one.
    expect(headline(one("documents", "priya"))).toBe("No agreement yet.");
  });

  it("is reached from beside the list with the same facts", () => {
    const words = text(draw(<ClientPanel customerId={clientIds.hannah} />));
    for (const fact of ["Hannah Morales", "107 Birch Street", "One cleaner short", "$165 every 2 weeks", "21 visits this past year", "$165 to come", "Open the whole page"]) expect(words).toContain(fact);
  });

  it("never shows how to get in until it is pressed for, and never sends it to someone who may not see it", () => {
    const owner = one("properties");
    expect(owner).toContain("Show it");
    expect(owner).not.toContain("keypad");
    const office = one("properties", "hannah", { role: "office" });
    expect(office).not.toContain("Show it");
    expect(JSON.stringify((answers["clientProperties:detail"] as (args: object) => unknown)({ propertyId: (place() as (args: object) => { properties: { id: string }[] })({ customerId: clientIds.hannah }).properties[0].id }))).not.toContain("keypad");
  });

  it("keeps money, private notes and plan changes to who may have them", () => {
    const office = { role: "office" as Role };
    expect(headline(one("billing", "hannah", office))).toBe("Money is the Owner’s.");
    expect(text(one("overview", "hannah", office))).not.toContain("Money");
    expect(text(one("details"))).toContain("Gate code is on the access card.");
    expect(text(one("details", "hannah", office))).not.toContain("Gate code is on the access card.");
    const plan = { query: "view=plans" };
    for (const press of ["Skip one", "Change it", "Pause it", "End it"]) {
      expect(text(one("services", "hannah", plan))).toContain(press);
      expect(text(one("services", "hannah", { ...plan, ...office }))).not.toContain(press);
    }
    expect(text(one("services", "hannah", { ...plan, params: "state=paused" }))).toContain("Start it again");
  });

  it("says a late bill in red and nothing else", () => {
    const late = one("billing", "hannah", { params: "state=late" });
    expect(headline(late)).toBe("$165 is late.");
    expect(late).toContain("text-destructive-foreground");
    expect(one("billing")).not.toContain("text-destructive-foreground\"");
  });

  it("shows a client who was put away, with the way back only for who can use it", () => {
    const html = one("overview", "hannah", { params: "state=away" });
    expect(headline(html)).toBe("Hannah is put away.");
    expect(text(html)).toContain("Moved to Denver");
    expect(text(html)).toContain("Bring them back");
  });
});

describe("adding a client", () => {
  it("asks for the least, and says the address can wait", () => {
    const words = text(draw(<NewClientScreen />));
    for (const line of ["Who are they?", "Bring in a list", "A phone or an email is needed.", "You can leave the address for later.", "Add them"]) expect(words).toContain(line);
  });
});

describe("the look", () => {
  const pages: [string, () => string][] = [["front", () => draw(<ClientsScreen />)], ["everyone", () => draw(<EveryoneScreen />)], ["panel", () => draw(<ClientPanel customerId={clientIds.hannah} />)], ["not yet", () => one("overview", "priya")], ["plan", () => one("services", "hannah", { query: "view=plans" })], ...PARTS.map((part): [string, () => string] => [part, () => one(part)])];
  it.each(pages)("%s: one box outlined, one main press, nothing orange", (_name, make) => {
    const html = make();
    expect(html.split(TRACE.split(" ")[0]).length - 1).toBeLessThanOrEqual(1);
    expect((html.match(/ui-btn-primary/g) ?? []).length).toBeLessThanOrEqual(1);
    expect(html).not.toMatch(/\b(?:bg|border|text)-(?:warning|amber|orange|emerald|success)[-/\w[\].]*/);
  });
});
