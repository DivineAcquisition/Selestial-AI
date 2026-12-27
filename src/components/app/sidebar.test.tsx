/**
 * The sidebar after the Company consolidation (December 9, 2026): Chat beside Inbox, Knowledge and Agreements
 * under one Library heading that keeps their own addresses, and Reports reached from Home, not listed.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

let pathname = "/app";
vi.mock("next/navigation", () => ({ usePathname: () => pathname, useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams("") }));
vi.mock("next/image", () => ({ default: () => null }));

const { Sidebar, SidebarStateProvider } = await import("./sidebar");
const { CompanyProvider } = await import("./company");
const { destinationsFor } = await import("@/lib/app/palette");

function page(path: string, role: "owner" | "manager" | "office" = "owner") {
  pathname = path;
  return renderToStaticMarkup(
    <SidebarStateProvider userId="u" companyId="c">
      <Sidebar company="Brightside Cleaning Co." companyId="c" businesses={[]} onSwitchBusiness={() => undefined} role={role} />
    </SidebarStateProvider>,
  );
}
const words = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ");
const linkTo = (markup: string, href: string) => markup.match(new RegExp(`<a[^>]*href="${href}"[^>]*>`))?.[0] ?? null;

describe("the sidebar's company-wide items", () => {
  it("lists Chat right after Inbox, above the agents", () => {
    const text = words(page("/app"));
    const at = ["Home", "Approvals", "Calendar", "Inbox", "Chat", "Agents"].map((label) => text.indexOf(` ${label} `));
    expect(at.every((index) => index > -1), at.join(",")).toBe(true);
    expect([...at].sort((a, b) => a - b)).toEqual(at);
  });

  it("groups Knowledge and Agreements under Library, opened on either page and marking the page", () => {
    const closed = page("/app");
    expect(words(closed)).toContain(" Library ");
    expect(closed).toMatch(/<button[^>]*aria-expanded="false"[^>]*>(?:(?!<\/button>)[\s\S])*Library/);
    expect(linkTo(closed, "/app/knowledge")).toBeNull();
    const open = page("/app/agreements/all");
    expect(open).toMatch(/<button[^>]*aria-expanded="true"[^>]*>(?:(?!<\/button>)[\s\S])*Library/);
    expect(linkTo(open, "/app/knowledge")).not.toBeNull();
    expect(linkTo(open, "/app/agreements")).toContain('aria-current="page"');
    // The order inside the group is Knowledge, then Agreements.
    expect(words(open).indexOf(" Knowledge ")).toBeLessThan(words(open).indexOf(" Agreements "));
  });

  it("keeps Clients, Cleaners, Services and Revenue, and Revenue stays the Owner's link", () => {
    expect(words(page("/app"))).toMatch(/Services Clients Buildings Cleaners Library Revenue/);
    expect(words(page("/app", "manager"))).not.toContain(" Revenue ");
  });

  it("lists neither Reports nor Performance: Performance highlights Home, which opens it", () => {
    expect(words(page("/app"))).not.toContain(" Reports ");
    expect(words(page("/app"))).not.toContain(" Performance ");
    expect(linkTo(page("/app/reports"), "/app")).toContain('aria-current="page"');
  });
});

describe("someone limited to some branches", () => {
  const menu = (limited?: true) => {
    pathname = "/app";
    return renderToStaticMarkup(
      <CompanyProvider company={{ companyId: "c" as never, name: "Brightside", timezone: "America/Chicago", role: "manager", limited }}>
        <SidebarStateProvider userId="u" companyId="c">
          <Sidebar company="Brightside" companyId="c" businesses={[]} onSwitchBusiness={() => undefined} role="manager" />
        </SidebarStateProvider>
      </CompanyProvider>,
    );
  };
  it("isn't shown Chat or Workflows, which cover every branch, and keeps the rest", () => {
    expect(linkTo(menu(), "/app/chat")).not.toBeNull();
    expect(linkTo(menu(true), "/app/chat")).toBeNull();
    expect(linkTo(menu(true), "/app/workflows")).toBeNull();
    for (const kept of ["/app/clients", "/app/calendar", "/app/approvals"]) expect(linkTo(menu(true), kept), kept).not.toBeNull();
  });
  it("doesn't find those pages by searching", () => {
    const access = ["marketing", "prospector", "recruiter", "dispatch"].map((agent) => ({ agent, state: "available" }));
    const found = (limited?: true) => destinationsFor({ role: "manager", access, limited }, true);
    expect(found().some((row) => row.agent === "marketing")).toBe(true);
    expect(found(true).filter((row) => ["marketing", "prospector", "recruiter"].includes(row.agent ?? "") || ["chat", "workflows"].includes(row.key))).toEqual([]);
    expect(found(true).some((row) => row.agent === "dispatch")).toBe(true);
  });
});
