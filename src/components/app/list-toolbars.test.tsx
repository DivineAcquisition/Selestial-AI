/**
 * The list toolbar on Clients, Cleaners, Recovery, Agreements and Invoices: one row (views, then search,
 * then layout), one "Add" menu, a search that can arrive in the address (`?q=`) and stays when the view
 * changes, and "nothing matches" wording that differs from a list that is truly empty. Sales Pipeline,
 * Quality Cases and Care Requests are covered in their own screen tests.
 */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

const NOW = Date.UTC(2026, 11, 8, 15);
let search = "";
let answers: Record<string, unknown> = {};
const asked: Record<string, unknown> = {};

vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    asked[getFunctionName(ref)] = args;
    return args === "skip" ? undefined : answers[getFunctionName(ref)];
  },
  useMutation: () => async () => undefined,
  usePaginatedQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    asked[getFunctionName(ref)] = args;
    const page = args === "skip" ? undefined : (answers[getFunctionName(ref)] as unknown[] | undefined);
    return page === undefined ? { results: [], status: "LoadingFirstPage", loadMore: () => undefined } : { results: page, status: "Exhausted", loadMore: () => undefined };
  },
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams(search) }));
vi.mock("@/components/app/use-now", () => ({ useNow: () => NOW }));

const { AddMenu, LayoutToggle, ListSearch, ListToolbar, NoMatches, useListSearch, ViewTabs } = await import("./agentic/list-toolbar");
const { ClientsScreen } = await import("./clients/directory");
const { CleanersScreen } = await import("./cleaners/directory");
const { RetentionRecoveryScreen, recoveryMatches } = await import("./screens/retention/recovery");
const { Library } = await import("./agreements/library");
const { InvoicesTab } = await import("./finance/invoices");

type Role = "owner" | "manager" | "office";
function page(node: React.ReactNode, query = "", role: Role = "owner") {
  search = query;
  try {
    return renderToStaticMarkup(<CompanyProvider company={{ companyId: "c" as never, name: "Brightside Cleaning Co.", timezone: "America/Chicago", role }}>{node}</CompanyProvider>);
  } finally {
    search = "";
  }
}
const text = (html: string) => html.replace(/<[^>]+>/g, " ").replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ");
/** Views come before search, and search before the layout choice, in the one toolbar row. */
function inOrder(html: string, ...marks: string[]) {
  const toolbar = html.slice(html.indexOf('data-testid="list-toolbar"'));
  const at = marks.map((mark) => toolbar.indexOf(mark));
  for (const [i, index] of at.entries()) expect(index, marks[i]).toBeGreaterThan(-1);
  expect([...at].sort((a, b) => a - b)).toEqual(at);
}

describe("the shared list toolbar", () => {
  it("puts the views first, then search, then the layout, in one row", () => {
    const html = renderToStaticMarkup(
      <ListToolbar
        views={<ViewTabs label="Views" value="a" onChange={() => undefined} views={[{ id: "a", label: "All", count: 3 }, { id: "b", label: "Mine" }]} />}
        search={<ListSearch label="Search things" placeholder="Search" value="" onChange={() => undefined} />}
        layout={<LayoutToggle label="Show as" value="list" options={[{ id: "list", label: "List" }, { id: "board", label: "Board" }]} onChange={() => undefined} />}
      />,
    );
    inOrder(html, 'role="tablist"', 'type="search"', 'role="radiogroup"');
    expect(html).toContain('aria-selected="true"');
    expect(html).toContain('aria-checked="true"');
    expect(html).toContain('maxLength="100"');
  });

  it("draws one Add button for one way to add, a menu for several, and nothing for none", () => {
    expect(renderToStaticMarkup(<AddMenu actions={[false, null]} />)).toBe("");
    const one = renderToStaticMarkup(<AddMenu actions={[{ label: "Open a case", onSelect: () => undefined }, false]} />);
    expect(one).toContain("Open a case");
    expect(one).not.toContain('aria-haspopup="menu"');
    const many = renderToStaticMarkup(<AddMenu label="Add cleaners" actions={[{ label: "Add one by hand", onSelect: () => undefined }, { label: "Import from a file", href: "/x" }]} />);
    expect(many).toContain('aria-haspopup="menu"');
    expect(many).toContain('aria-label="Add cleaners"');
  });

  it("says Nobody or Nothing matches, with a way to clear, never the empty-list words", () => {
    const html = text(renderToStaticMarkup(<NoMatches who="nobody" onClear={() => undefined} />));
    expect(html).toContain("Nobody matches");
    expect(html).toContain("Clear the search and filters");
    expect(text(renderToStaticMarkup(<NoMatches />))).toContain("Nothing matches");
  });

  it("starts the search from ?q=", () => {
    function Probe() {
      const [value] = useListSearch();
      return <span>{value}</span>;
    }
    search = "q=dana";
    try {
      expect(renderToStaticMarkup(<Probe />)).toBe("<span>dana</span>");
    } finally {
      search = "";
    }
  });
});

describe("Clients", () => {
  it("has one press for a new client, then the views, then the search with Filters to its right", () => {
    answers = { "clients:directory": [], "clients:needYou": { total: 0, rows: [] } };
    const html = page(<ClientsScreen />);
    const at = ['aria-label="New client"', 'aria-label="Client views"', 'aria-label="Search clients"', ">Filters"].map((mark) => html.indexOf(mark));
    expect(at.every((index) => index > -1), String(at)).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
    expect(html.match(/href="\/app\/clients\/new"/g)?.length).toBeGreaterThan(0);
    expect(html).toContain('aria-label="New client"');
  });

  it("arrives searched from ?q=, sends the search to the server, and says Nobody matches rather than No clients yet", () => {
    answers = { "clients:directory": [], "clients:needYou": { total: 0, rows: [] }, "clients:overview": { counts: { all: 0, prospects: 0, archived: 0 }, cap: 999, attention: [], owners: [], needsPrepare: false, role: "owner", canManage: true } };
    const searched = page(<ClientsScreen />, "q=dana&view=recurring");
    expect(searched).toContain('value="dana"');
    expect(asked["clients:directory"]).toMatchObject({ q: "dana" });
    expect(text(searched)).toContain("Nobody matches");
    expect(text(searched)).not.toContain("No clients yet");
    const empty = text(page(<ClientsScreen />));
    expect(empty).toContain("No clients yet");
    expect(empty).not.toContain("Nobody matches");
  });
});

describe("Cleaners", () => {
  const tile = (count: number) => ({ count, definition: "From the record." });
  const directory = (rows: unknown[], total = rows.length) => ({ "workforce:directory": { overview: { total, ready: tile(total), onboarding: tile(0), attention: tile(0), working: tile(0) }, attention: [], rows, filters: { stages: [], crews: [], areas: [], skills: [], subcontractors: [] }, capped: false } });

  it("has one toolbar row (people, week or table, then search, then filters), one primary Invite cleaner and a More menu, for managers only", () => {
    answers = directory([], 2);
    const html = page(<CleanersScreen />, "q=maria");
    inOrder(html, 'aria-label="Show cleaners as"', 'type="search"', "Filters");
    expect(html).toContain('value="maria"');
    expect(html).toContain("Invite cleaner<");
    expect(html).toContain('aria-label="More"');
    expect(html.match(/ui-btn-primary/g)).toHaveLength(1);
    expect(html).not.toContain("Import cleaners<");
    expect(html).toContain('aria-label="Cleaners"');
    const office = page(<CleanersScreen />, "", "office");
    expect(office).not.toContain('aria-label="More"');
    expect(office).not.toContain("Invite cleaner<");
    // Team Pay is the Owner's: its link is not shown to anyone else.
    expect(office).not.toContain("Team Pay");
  });

  it("says Nobody matches when the search hides everyone, and offers to clear it", () => {
    answers = directory([], 2);
    const html = text(page(<CleanersScreen />, "q=zzz"));
    expect(html).toContain("Nobody matches");
    expect(html).toContain("Clear the search and filters");
    expect(html).not.toContain("Add your first cleaner");
  });
});

describe("Retention › Recovery", () => {
  const card = { caseId: "rc1", customer: "Dana Whitfield", property: "12 Elm St", happened: "The oven was missed", kindWords: "Service concern", kind: "recovery" };

  it("has Open and Closed as views beside the search, and one way to add", () => {
    answers = { "retentionAgent:cases": [] };
    const html = page(<RetentionRecoveryScreen />);
    inOrder(html, 'aria-label="Recovery cases"', "Search recovery cases");
    expect(text(html)).toContain("Closed in the last 90 days");
    expect(text(html)).toContain("Open a case");
    expect(text(html)).toContain("No concern is open");
  });

  it("arrives searched from ?q=, and says Nothing matches when the search hides every case", () => {
    answers = { "retentionAgent:cases": [card] };
    const html = page(<RetentionRecoveryScreen />, "q=zzz");
    expect(html).toContain('value="zzz"');
    expect(text(html)).toContain("Nothing matches");
    expect(text(html)).not.toContain("No concern is open");
  });

  it("matches a case on the customer, property, what happened and its kind", () => {
    for (const query of ["dana", "elm", "oven", "concern", ""]) expect(recoveryMatches(card as never, query), query).toBe(true);
    expect(recoveryMatches(card as never, "shower")).toBe(false);
  });
});

describe("Agreements › All", () => {
  const empty = { rows: [], total: 0, offset: 0, limit: 20, nextOffset: null, capped: false };

  it("splits by whose turn it is, then search, then one button for the finer ways to narrow it", () => {
    answers = { "companyAgreements:list": empty, "companyAgreements:catalog": { capabilities: ["view", "draft"], types: [] } };
    const html = page(<Library preset="all" />);
    inOrder(html, 'aria-label="Whose turn"', "Search agreements", 'aria-label="Narrow it"');
    for (const label of ["All", "You", "Them", "Signed", "Put away"]) expect(html, label).toContain(label);
    expect(text(html)).toContain("No agreements yet");
  });

  it("keeps ?q= with a view from the address, and says Nothing matches rather than Nothing here", () => {
    answers = { "companyAgreements:list": empty, "companyAgreements:catalog": { capabilities: ["view"], types: [] } };
    const html = page(<Library preset="all" />, "view=drafts&q=dana");
    expect(html).toContain('value="dana"');
    expect(asked["companyAgreements:list"]).toMatchObject({ search: "dana", view: "drafts" });
    expect(text(html)).toContain("Nothing matches");
    expect(text(html)).not.toContain("Nothing here");
  });

  it("says which view an address opened, when the tabs don't list it, with a way back to all", () => {
    answers = { "companyAgreements:list": empty, "companyAgreements:catalog": { capabilities: ["view"], types: [] } };
    const html = page(<Library preset="all" />, "view=missing");
    expect(html).toContain("Answers missing");
    expect(html).toContain('aria-label="Show all instead"');
  });
});

describe("Revenue › Invoices", () => {
  const nav = { tab: "invoices", period: "month", filter: null, set: () => undefined, newInvoice: () => undefined } as never;
  const counts = { all: 1, outstanding: 1, overdue: 0, drafts: 0, paid: 0, void: 0 };
  const invoice = { id: "in1", number: "1001", customer: "Dana Whitfield", state: "requested", stateWords: "Requested", totalCents: 18000, balanceCents: 18000, issuedAt: NOW, dueAt: NOW };

  it("has the views, then search, in one row, and arrives searched from ?q=", () => {
    answers = { "finance:invoices": { rows: [invoice], counts, stripe: { state: "active" } } };
    const html = page(<InvoicesTab nav={nav} />, "q=dana");
    inOrder(html, 'aria-label="Show invoices"', "Search invoices");
    expect(html).toContain('value="dana"');
    expect(html).toContain("Dana Whitfield");
  });

  it("says Nothing matches when the search hides every invoice, and No invoices yet when there are none", () => {
    answers = { "finance:invoices": { rows: [invoice], counts, stripe: { state: "active" } } };
    const hidden = text(page(<InvoicesTab nav={nav} />, "q=zzz"));
    expect(hidden).toContain("Nothing matches");
    expect(hidden).not.toContain("No invoices yet");
    answers = { "finance:invoices": { rows: [], counts: { ...counts, all: 0, outstanding: 0 }, stripe: { state: "active" } } };
    const none = text(page(<InvoicesTab nav={nav} />));
    expect(none).toContain("No invoices yet");
    expect(none).not.toContain("Nothing matches");
  });
});
