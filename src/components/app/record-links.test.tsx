/**
 * Shareable record links on Clients, Cleaners and Dispatch Board: `?open=<id>` opens the record beside the
 * list (or under it on a narrow screen), and the older names these pages used (`?client=`, `?cleaner=`,
 * `?job=`) still open it. Quality, Care and Sales are covered in their own screen tests.
 */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

import { CompanyProvider } from "@/components/app/company";

const NOW = Date.UTC(2026, 11, 8, 15);
let search = "";
let answers: Record<string, unknown> = {};

vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : answers[getFunctionName(ref)]),
  useMutation: () => async () => undefined,
  usePaginatedQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    const page = args === "skip" ? undefined : (answers[getFunctionName(ref)] as unknown[] | undefined);
    return page === undefined ? { results: [], status: "LoadingFirstPage", loadMore: () => undefined } : { results: page, status: "Exhausted", loadMore: () => undefined };
  },
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app", useRouter: () => ({ replace: () => undefined, push: () => undefined }), useSearchParams: () => new URLSearchParams(search) }));
// Whether there is room beside a list is measured in a browser. Here there is.
vi.mock("@/components/app/records/inspector", async (original) => ({ ...(await original<typeof import("@/components/app/records/inspector")>()), useRoom: () => ({ room: true, marker: null }) }));
vi.mock("@/components/app/use-now", () => ({ useNow: () => NOW }));

const { ClientsScreen } = await import("./clients/directory");
const { CleanersScreen } = await import("./cleaners/directory");
const { DispatchBoardScreen } = await import("./screens/dispatch/board");

const ID = "k57a2b3c4d5e6f7g8h9j0k1m2n3p4q5r";

function page(node: React.ReactNode, query: string, role: "owner" | "manager" | "office" = "owner") {
  search = query;
  try {
    return renderToStaticMarkup(<CompanyProvider company={{ companyId: "c" as never, name: "Brightside Cleaning Co.", timezone: "America/Chicago", role }}>{node}</CompanyProvider>);
  } finally {
    search = "";
  }
}

const tile = (count: number) => ({ count, definition: "From the record." });

describe("record links on Clients, Cleaners and Dispatch Board", () => {
  it("Clients opens a client beside the directory from ?open= and the older ?client=", () => {
    answers = {};
    for (const query of [`open=${ID}`, `client=${ID}`]) {
      const html = page(<ClientsScreen />, query);
      expect(html, query).toContain('data-testid="record-panel"');
      expect(html, query).toContain('aria-label="Client"');
      expect(html, query).toContain("Loading the client");
    }
    expect(page(<ClientsScreen />, "")).not.toContain('data-testid="record-panel"');
  });

  it("Cleaners opens a person beside the directory from ?open= and the older ?cleaner=", () => {
    answers = {
      "workforce:directory": {
        overview: { total: 1, ready: tile(1), onboarding: tile(0), attention: tile(0), working: tile(0) },
        attention: [],
        rows: [],
        filters: { stages: [], crews: [], areas: [], skills: [], subcontractors: [] },
        capped: false,
      },
    };
    for (const query of [`open=${ID}`, `cleaner=${ID}&section=pay`]) {
      const html = page(<CleanersScreen />, query);
      expect(html, query).toContain('data-testid="record-panel"');
      expect(html, query).toContain('aria-label="Cleaner"');
      // The directory's own empty state still reads as a search result, not an empty workforce.
      expect(html, query).toContain("Nobody matches");
    }
  });

  it("Dispatch Board opens a visit beside the board from ?open= and the older ?job=, and leaves job: links to the shared sheet", () => {
    answers = { "dispatchViews:boardPage": [], "dispatchViews:rangeTotal": { total: 0, atLeast: false } };
    for (const query of [`open=${ID}`, `job=${ID}`]) {
      const html = page(<DispatchBoardScreen />, query);
      expect(html, query).toContain('data-testid="record-panel"');
      expect(html, query).toContain('aria-label="Visit"');
    }
    expect(page(<DispatchBoardScreen />, `open=job:${ID}`)).not.toContain('data-testid="record-panel"');
  });
});
