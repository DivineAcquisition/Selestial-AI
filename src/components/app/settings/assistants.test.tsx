/**
 * Settings › Assistants, as the Owner, a Manager and the office see it: read-only to begin with, honest about what can connect
 * and what was really used, and never a sign of a token outside the one-time box.
 */
import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CompanyProvider, type Role } from "@/components/app/company";

import type { Id } from "../../../../convex/_generated/dataModel";

let data: Record<string, unknown> = {};
const asked: string[] = [];
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => {
    if (args === "skip") return undefined;
    asked.push(getFunctionName(ref));
    return data[getFunctionName(ref)];
  },
  useMutation: () => async () => undefined,
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/app/settings/assistants", useRouter: () => ({ replace: () => undefined }), useSearchParams: () => new URLSearchParams() }));

const { AssistantsSettings } = await import("./assistants");

const companyId = "company1" as Id<"companies">;
const read = { scope: "objectives:read", words: "See your objectives" };
const access = (over: Record<string, unknown> = {}) => ({ id: "t1", kind: "token", yours: true, name: "Claude Code", person: "Dana Owner", scopes: [read], state: "active", createdAt: 1, expiresAt: Date.UTC(2027, 5, 1), revokedAt: null, lastUsedAt: null, ...over });
const overview = (over: Record<string, unknown> = {}) => ({ address: "https://app.selestial.io/api/mcp", blocked: null, stoppedAt: null, signIn: false, managersAllowed: false, idleDays: 90, choices: [{ ...read, writes: false }], access: [access()], activity: [], logDays: 30, ...over });
const html = (role: Role = "owner") =>
  renderToStaticMarkup(
    <CompanyProvider company={{ companyId, name: "Alpha Cleaning", timezone: "America/Chicago", role }}>
      <AssistantsSettings />
    </CompanyProvider>,
  );

beforeEach(() => {
  asked.length = 0;
  data = { "mcpAccess:overview": overview() };
});

describe("Settings › Assistants", () => {
  it("is for Owners and Managers: the office's screen asks for nothing", () => {
    expect(html("office")).toContain("Only Owners and Managers");
    expect(asked).toEqual([]);
  });

  it("tells a Manager to ask the Owner until they're allowed, and never offers them the Owner's controls", () => {
    data = { "mcpAccess:overview": overview({ blocked: "managers", access: [] }) };
    expect(html("manager")).toContain("Ask the Owner");
    expect(html("manager")).not.toMatch(/claude mcp add|Let Managers<|Create/);
    data = { "mcpAccess:overview": overview({ managersAllowed: true }) };
    expect(html("manager")).toContain("Give an assistant access");
    expect(html("manager")).not.toMatch(/Stop Managers|Stop all assistant access/);
    expect(html("owner")).toMatch(/Stop Managers/);
    data = { "mcpAccess:overview": overview({ blocked: "stopped" }) };
    expect(html("manager")).toContain("The Owner stopped assistant access");
    expect(html("manager")).not.toContain("Turn back on");
  });

  it("offers signing in only while it's on, and never a dead end about it", () => {
    expect(html()).not.toContain("Connectors");
    data = { "mcpAccess:overview": overview({ signIn: true, access: [access({ kind: "connection", name: "Claude", expiresAt: null, state: "waiting" })] }) };
    const page = html();
    expect(page).toContain("Connectors");
    expect(page).toContain("Waiting for you to finish approving it");
    expect(page).not.toMatch(/can.t connect yet/);
  });

  it("never says connected, and says it isn't used until an assistant got an answer", () => {
    const page = html();
    expect(page).toContain("Not used yet");
    expect(page).toContain("Read-only");
    expect(page).not.toMatch(/\bconnected\b/i);
    data = { "mcpAccess:overview": overview({ access: [access({ scopes: [read, { scope: "objectives:draft", words: "Save a draft" }], lastUsedAt: Date.UTC(2027, 0, 5, 18) })] }) };
    expect(html()).toContain("Jan 5, 2027");
    expect(html()).toContain("Can save drafts");
  });

  it("names only the assistant that was tried, and says the Claude apps can't connect yet", () => {
    const page = html();
    expect(page).toContain("claude mcp add --transport http selestial https://app.selestial.io/api/mcp");
    expect(page).toContain("YOUR_TOKEN");
    expect(page).toMatch(/website and phone apps can.t connect yet/);
    expect(page).not.toMatch(/smcp_|ChatGPT/);
    expect(page).toMatch(/handled under that provider.s terms/);
  });

  it.each([
    ["not_open", /Not open for your company yet/],
    ["off", /Not available yet/],
    ["plan", /Needs an active plan/],
    ["plan_not_included", /Part of the Operate plan/],
    ["company_unavailable", /isn.*t available/],
  ])("offers no way in while it's %s", (blocked, words) => {
    data = { "mcpAccess:overview": overview({ blocked, access: [] }) };
    const page = html();
    expect(page).toMatch(words);
    expect(page).not.toContain("Give an assistant access");
    expect(page).not.toContain("claude mcp add");
  });

  it("still lets the Owner revoke while everything is stopped, and turn it back on", () => {
    data = { "mcpAccess:overview": overview({ blocked: "stopped" }) };
    const page = html();
    expect(page).toContain("Turn back on");
    expect(page).toContain("Revoke");
    expect(page).not.toContain("Give an assistant access");
  });

  it("lists what was asked for, and why it was refused, in words", () => {
    data = { "mcpAccess:overview": overview({ activity: [{ id: "a", at: 1, name: "Claude Code", operation: "service_capacity", allowed: true, why: null }, { id: "b", at: 1, name: "Claude Code", operation: "draft_objective", allowed: false, why: "Not part of this token's access" }] }) };
    const page = html();
    expect(page).toContain("Asked about open cleaner time");
    expect(page).toContain("Refused: Not part of this token&#x27;s access");
    expect(page).not.toMatch(/service_capacity|draft_objective/);
  });
});
