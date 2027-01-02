import { getFunctionName } from "convex/server";
import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { CompanyProvider, type Role } from "@/components/app/company";
import { KNOWLEDGE_TABS, TEACH_MODES } from "@/lib/app/knowledge";

import type { Id } from "../../../../convex/_generated/dataModel";

let data: Record<string, unknown> = {};
let search = "";
let pathname = "/app/knowledge";

// What is behind the three dots is drawn as if it were open: a closed menu isn't in the page's markup.
vi.mock("@/components/app/clients/menu", () => ({
  ActionMenu: ({ label, actions }: { label: string; actions: { label: string; href?: string }[] }) => (
    <nav aria-label={label}>
      {actions.map((action) => (
        <a key={action.label} href={action.href}>
          {action.label}
        </a>
      ))}
    </nav>
  ),
}));
vi.mock("convex/react", () => ({
  useQuery: (ref: Parameters<typeof getFunctionName>[0], args: unknown) => (args === "skip" ? undefined : data[getFunctionName(ref)]),
  useMutation: () => async () => undefined,
}));
vi.mock("next/navigation", () => ({ usePathname: () => pathname, useRouter: () => ({ push: () => undefined, replace: () => undefined }), useSearchParams: () => new URLSearchParams(search) }));

const { KnowledgeLayout } = await import("@/components/app/knowledge/layout");
const { KnowledgeLibrary } = await import("@/components/app/knowledge/library");
const { KnowledgeEntry } = await import("@/components/app/knowledge/entry");
const { TeachSelestial } = await import("@/components/app/knowledge/teach");
const { NeedsReview } = await import("@/components/app/knowledge/review");
const { AgentUsage } = await import("@/components/app/knowledge/usage");
const { KnowledgeSource } = await import("@/components/app/knowledge/sources");
const { TestKnowledge } = await import("@/components/app/knowledge/preview");

const companyId = "company1" as Id<"companies">;
const as = (role: Role, node: React.ReactNode) => renderToStaticMarkup(<CompanyProvider company={{ companyId, name: "Elm", timezone: "America/Chicago", role }}>{node}</CompanyProvider>);

const workspace = (over: Record<string, unknown> = {}) => ({
  started: true,
  collections: [{ id: "c1", name: "Business policies", description: "", starter: "policies", count: 2 }],
  archivedCollections: [],
  approved: 1,
  total: 2,
  needsReview: 3,
  blocking: 1,
  canApprove: true,
  canManageSources: true,
  role: "owner",
  readers: [{ id: "chat", label: "Company Chat" }, { id: "customer-care", label: "Care" }],
  kinds: [{ id: "policy", label: "Operating policy" }],
  accessLevels: [{ id: "everyone", label: "Everyone in the company" }],
  ...over,
});
const row = { id: "e1", title: "Lockouts", summary: "Wait 15 minutes.", collectionId: "c1", collection: "Business policies", kind: "policy", kindLabel: "Operating policy", state: { key: "approved", label: "Approved", tone: "success" }, access: "everyone", accessLabel: "Everyone in the company", agents: ["chat"], external: false, scope: [], origin: "manual", template: null, updatedAt: 1 };

beforeEach(() => {
  data = {};
  search = "";
  pathname = "/app/knowledge";
});

describe("the Company knowledge workspace", () => {
  it("has All knowledge, Needs review, Agent usage and Sources, with Teach Selestial", () => {
    // "Library" is the sidebar group that holds Knowledge and Agreements, so Knowledge's own list is "All knowledge" (December 9, 2026).
    expect(KNOWLEDGE_TABS.map((t) => t.label)).toEqual(["All knowledge", "Needs review", "Agent usage", "Sources", "Decision review"]);
    data["knowledgeBase:workspace"] = workspace();
    const html = as("owner", <KnowledgeLayout>x</KnowledgeLayout>);
    for (const label of ["Company knowledge", "Teach Selestial", "Use a template", "All knowledge", "Needs review", "Agent usage", "Sources"]) expect(html, label).toContain(label);
    expect(html).toContain('aria-current="page"');
  });

  it("doesn't offer Sources to Office", () => {
    data["knowledgeBase:workspace"] = workspace({ canApprove: false, role: "office" });
    expect(as("office", <KnowledgeLayout>x</KnowledgeLayout>)).not.toContain("/app/knowledge/sources");
  });

  it("asks to set up Company knowledge first, and then lists entries with their state", () => {
    data["knowledgeBase:workspace"] = workspace({ started: false });
    expect(as("owner", <KnowledgeLibrary />)).toContain("Set up Company knowledge");
    data["knowledgeBase:workspace"] = workspace();
    data["knowledgeBase:library"] = [row];
    const html = as("owner", <KnowledgeLibrary />);
    expect(html).toContain("Lockouts");
    expect(html).toContain("Approved");
    expect(html).toContain("Internal only");
    expect(html).toContain("Manage collections");
  });

  it("offers every way to teach, and keeps sources to Owners and Managers", () => {
    expect(TEACH_MODES.map((m) => m.label)).toEqual(["Write it yourself", "Chat with Selestial", "Upload a file", "Paste text", "Google Drive", "A web page", "Industry templates", "Voice notes and training recordings"]);
    const office = as("office", <TeachSelestial />);
    expect(office).toContain("Owners and Managers add sources");
    expect(office).toContain("/app/knowledge/new?mode=write");
    expect(office).not.toContain("/app/knowledge/new?mode=upload");
    search = "mode=voice";
    const voice = as("owner", <TeachSelestial />);
    expect(voice).toContain("Upload the recording");
    expect(voice).toContain("sent to ElevenLabs");
    expect(voice).toContain("A call HighLevel or Quo already transcribed");
    search = "mode=upload";
    data["knowledgeBase:workspace"] = workspace();
    const upload = as("owner", <TeachSelestial />);
    expect(upload).toContain("1 credit per 10 pages");
    expect(upload).toContain("Keep the original file");
  });

  it("shows the approved words in use while a change waits, and who may approve", () => {
    data["knowledgeBase:workspace"] = workspace();
    data["knowledgeBase:scopeChoices"] = { services: [], areas: [], customers: [], properties: [] };
    const version = (n: number, body: string, state: string) => ({ version: n, title: "Lockouts", summary: "", body, state, revision: 1, author: "Dana", notes: null, note: null, decidedBy: "Dana", decidedAt: 1, createdAt: 1, provenance: null });
    data["knowledgeBase:entry"] = { ...row, state: { key: "changes", label: "Approved, changes in review", tone: "warning" }, appliesTo: {}, chosen: [], effectiveFrom: null, effectiveUntil: null, reviewEveryDays: null, reviewDueAt: null, hold: null, detached: false, live: version(1, "Wait 15 minutes.", "approved"), working: version(2, "Wait 20 minutes.", "in_review"), versions: [], source: null, reviews: [], usage: { count: 0, readers: [], lastAt: null }, can: { edit: true, approve: true, settings: true, archive: true }, createdBy: "Dana", createdAt: 1 };
    const html = as("manager", <KnowledgeEntry entryId="e1" />);
    expect(html).toContain("In use now");
    expect(html).toContain("Wait 15 minutes.");
    expect(html).toContain("Wait 20 minutes.");
    expect(html).toContain("Approve version 2");
    expect(html).toContain("Send back");
  });

  it("shows a paused entry and what a person can do about it", () => {
    data["knowledgeBase:workspace"] = workspace();
    data["knowledgeBase:scopeChoices"] = { services: [], areas: [], customers: [], properties: [] };
    data["knowledgeBase:entry"] = { ...row, state: { key: "paused", label: "Paused: source unavailable", tone: "error" }, appliesTo: {}, chosen: [], effectiveFrom: null, effectiveUntil: null, reviewEveryDays: null, reviewDueAt: null, hold: { reason: "source_deleted", at: 1 }, detached: false, live: null, working: null, versions: [], source: null, reviews: [], usage: { count: 0, readers: [], lastAt: null }, can: { edit: true, approve: true, settings: true, archive: true }, createdBy: null, createdAt: 1 };
    const html = as("owner", <KnowledgeEntry entryId="e1" />);
    expect(html).toContain("Agents stopped using this entry");
    expect(html).toContain("Keep as written");
  });

  it("lists review items, with a Playbook difference sent to the Playbook page", () => {
    data["knowledgeBase:reviews"] = [
      { id: "r1", kind: "policy_proposal", title: "A document differs from a Playbook", line: "", priority: "normal", status: "open", resolution: null, entry: null, other: null, source: null, detail: { kind: "policy_proposal", target: "care.changeNoticeHours", label: "Change and cancellation notice", current: "24 hours", proposed: "48 hours", proposedValue: 48, quote: "Give us 48 hours.", affects: "Care" }, can: { resolve: true, approve: true }, createdAt: 1, updatedAt: 1 },
      { id: "r2", kind: "gap", title: "Selestial couldn't answer", line: "", priority: "blocking", status: "open", resolution: null, entry: null, other: null, source: null, detail: { kind: "gap", question: "Do you clean ovens?", agents: ["Care"], affects: [], blocking: true, occurrences: 2, lastAt: 1 }, can: { resolve: true, approve: true }, createdAt: 1, updatedAt: 1 },
    ];
    const html = as("owner", <NeedsReview />);
    expect(html).toContain("/app/agents/customer-care/playbook");
    expect(html).toContain("48 hours");
    expect(html).toContain("Stopping agent work");
    expect(html).toContain("Do you clean ovens?");
  });

  it("reports agent usage by agent, without the words sent", () => {
    data["knowledgeBase:usage"] = { days: 30, total: 1, readers: [{ id: "chat", label: "Company Chat", supported: 1, missing: 0, conflict: 0, lastAt: 1 }], top: [{ id: "e1", title: "Lockouts", count: 1, readers: ["Company Chat"], lastAt: 1, state: row.state }], recent: [], openGaps: 0, unused: 0 };
    const html = as("manager", <AgentUsage />);
    expect(html).toContain("Company Chat");
    expect(html).toContain("Lockouts");
    expect(html).toContain("no extra charge");
  });

  it("asks before reading a PDF with AI, with the credits", () => {
    data["knowledgeSources:source"] = { id: "s1", kind: "upload", label: "Handbook.pdf", status: "awaiting_confirmation", statusLabel: "Needs your go-ahead", statusNote: null, size: 1000, contentType: "application/pdf", keepOriginal: false, hasOriginal: true, url: null, driveLink: null, collection: null, method: "PDF, read by AI", extraction: { id: "x", method: "pdf_model", status: "awaiting_confirmation", pages: 23, chars: null, byModel: true, uncertain: false, warnings: [], error: null, credits: 3, drafted: null, drafting: false, draftError: null, sections: 0 }, text: null, textCut: false, entries: [], createdAt: 1, syncedAt: null };
    const html = as("manager", <KnowledgeSource sourceId="s1" />);
    expect(html).toContain("Read it for 3 credits");
    expect(html).toContain("23 pages");
    expect(html).toContain("nothing is charged");
  });
});

describe("Test what Selestial knows", () => {
  const item = (over: Record<string, unknown> = {}) => ({ id: "p1", reader: "customer-care", readerLabel: "Care", question: "When do you arrive?", status: "answered", answer: "Within a two-hour window.", withheld: false, unsure: false, cited: [{ entryId: "e1", title: "Arrival window", version: 2 }], playbook: [], conflicts: [], note: null, charged: 1, kept: false, at: 1, ...over });

  it("is linked from the workspace header", () => {
    data["knowledgeBase:workspace"] = workspace();
    expect(as("owner", <KnowledgeLayout>x</KnowledgeLayout>)).toContain('href="/app/knowledge/test"');
  });

  it("shows the answer with the entries and versions it rests on, the price, and kept questions for managers", () => {
    data["knowledgePreview:list"] = { items: [item()], readers: [{ value: "chat", label: "Company Chat" }, { value: "customer-care", label: "Care" }], canKeep: true };
    data["knowledgePreview:questions"] = [{ id: "q1", reader: "sales", readerLabel: "Sales", question: "Do you bring supplies?", expected: [{ entryId: "e2", title: "Supplies", live: false }], ok: false, checkedAt: 1 }];
    const html = as("owner", <TestKnowledge />);
    for (const words of ["Within a two-hour window.", "Arrival window", "version 2", "1 credit per answer", "Keep as a test question", "Test questions", "Needs a look", "Supplies (not in use)"]) expect(html, words).toContain(words);
  });

  it("hides an answer whose knowledge changed, says plainly when nothing approved answers, and offers Office no kept questions", () => {
    data["knowledgePreview:list"] = { items: [item({ withheld: true, answer: null, cited: [] }), item({ id: "p2", status: "nothing", answer: null, cited: [], charged: 0, note: "Nothing approved answers this. Nothing was charged." })], readers: [{ value: "chat", label: "Company Chat" }], canKeep: false };
    const html = as("office", <TestKnowledge />);
    expect(html).toContain("the answer is hidden");
    expect(html).not.toContain("Within a two-hour window.");
    expect(html).toContain("Nothing approved answers this, so Care would say so");
    expect(html).not.toContain("Test questions");
    expect(html).not.toContain("Keep as a test question");
  });
});
