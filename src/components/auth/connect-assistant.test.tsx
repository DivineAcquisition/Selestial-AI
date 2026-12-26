/**
 * The page where a person lets an assistant in: nothing to press for an assistant Selestial hasn't checked or a company
 * that can't, read-only to begin with, and the sign-in service's own approval only after the person has chosen.
 */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

let data: unknown;
vi.mock("convex/react", () => ({ useConvexAuth: () => ({ isAuthenticated: true, isLoading: false }), useMutation: () => async () => null, useQuery: (ref: Parameters<typeof getFunctionName>[0]) => (getFunctionName(ref) === "mcpAccess:connectChoices" ? data : undefined) }));
vi.mock("@clerk/nextjs", () => ({ OAuthConsent: () => <form data-approval /> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: () => undefined }), useSearchParams: () => new URLSearchParams({ client_id: "https://claude.ai/oauth/mcp-oauth-client-metadata" }) }));

const { ConnectAssistant } = await import("./connect-assistant");
const html = () => renderToStaticMarkup(<ConnectAssistant />);
const choices = [
  { scope: "objectives:read", words: "See your objectives", writes: false },
  { scope: "objectives:draft", words: "Save a draft objective", writes: true },
];
const assistant = { name: "Claude", where: "on the web, desktop and phone" };

beforeEach(() => {
  data = { assistant, choices, companies: [{ companyId: "c1", name: "Harbor Clean Co.", why: null }] };
});

describe("letting an assistant in", () => {
  it("asks what it may do first, drafting not chosen, and shows no approval yet", () => {
    const page = html();
    expect(page).toContain("Let Claude use Selestial");
    expect(page).toContain("Harbor Clean Co.");
    expect(page.match(/aria-checked="true"/g)).toHaveLength(1);
    expect(page).toMatch(/can.t send a message, charge anyone/);
    expect(page).not.toContain("data-approval");
  });

  it("shows Claude's logo and Selestial's together, by name", () => {
    const page = html();
    expect(page).toContain("/integrations/claude.svg");
    expect(page).toMatch(/>Claude<\/span>[\s\S]*>Selestial<\/span>/);
    // An assistant Selestial doesn't know is never shown wearing a logo.
    data = { assistant: null, choices: [], companies: [] };
    expect(html()).not.toContain("claude.svg");
  });

  it("says why a company can't be chosen", () => {
    data = { assistant, choices, companies: [{ companyId: "c1", name: "Harbor Clean Co.", why: null }, { companyId: "c2", name: "Northside", why: "Only the Owner can connect an assistant here." }] };
    expect(html()).toContain("Only the Owner can connect an assistant here.");
  });

  it.each([
    ["an assistant Selestial hasn't checked", () => ({ assistant: null, choices: [], companies: [] }), /can.t be connected/],
    ["no company of theirs", () => ({ assistant, choices, companies: [] }), /Only an Owner or a Manager/],
    ["no company that may", () => ({ assistant, choices, companies: [{ companyId: "c1", name: "Harbor Clean Co.", why: "Assistants are part of the Operate plan." }] }), /part of the Operate plan/],
  ])("ends safely with %s", (_, make, words) => {
    data = make();
    const page = html();
    expect(page).toMatch(words);
    expect(page).toContain("Nothing was shared");
    expect(page).not.toMatch(/Continue<|data-approval/);
  });
});
