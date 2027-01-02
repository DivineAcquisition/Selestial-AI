/**
 * Help beside the work (./check-support.mjs): the real pages for texting, connected apps, imports, billing and first
 * work, inside the real Help provider and panel, over made-up account records. `?place=` picks the page and
 * `?case=` what account health says about it. Beside them are the things a page has of its own: a note being typed, and
 * buttons that stand in for switching company and for someone's role changing while they look.
 *
 * Every company, person and record here is fictional.
 */
import { useState } from "react";

import BillingPage from "@/app/(product)/app/settings/billing/page";
import FirstWorkPage from "@/app/(product)/app/first-work/page";
import IntegrationsPage from "@/app/(product)/app/settings/connected-apps/page";
import MigrationPage from "@/app/(product)/app/migration/page";
import TextingPage from "@/app/(product)/app/texting/page";
import { CompanyProvider, type Company } from "@/components/app/company";
import { HelpProvider } from "@/components/app/help/context";
import { HelpPanel } from "@/components/app/help/panel";
import { IssueCards } from "@/components/app/issues/issue-cards";

const NOW = Date.now();
const HOUR = 3_600_000;
const row = (key: string, label: string, patch: object) => ({ key, label, tone: "good", summary: "Working.", finding: null, details: [], issues: [], checkedAt: NOW - 2 * HOUR, stale: false, fix: null, guide: null, canCheck: false, noCheck: null, checking: false, unanswered: false, askedAt: null, ...patch });
const healthy = () => [row("email", "Email connection", {}), row("texting", "Phone and texting", {}), row("apps", "Other connected apps", {}), row("imports", "Importing records", {}), row("billing", "Plan and billing", {}), row("agents", "Agents", {}), row("setup", "Setup", {})];
const rowsWith = (key: string, patch: object) => healthy().map((item) => (item.key === key ? { ...item, ...patch } : item));

const issue = {
  id: "incident1",
  reference: "INC-4K2Q9D",
  title: "Your inbox needs reconnecting",
  affected: "Agents can't read new mail in this inbox. Everything already read is saved.",
  done: "Selestial saved everything so far and paused this step until you act.",
  action: { kind: "link", label: "Reconnect Gmail", href: "/app/settings/connected-apps?tool=gmail" },
  places: ["home", "integrations"],
  tone: "action",
  since: NOW - HOUR,
  checkedAt: NOW - HOUR,
  resolvedAt: null,
  supportAsked: false,
  updates: [{ at: NOW - HOUR, words: "Selestial noticed the problem." }],
};

/** What account health says in each case, as convex/lib/support/health.ts writes it. */
const CASES: Record<string, () => { rows: unknown[]; open?: unknown[] }> = {
  healthy: () => ({ rows: healthy() }),
  rejected: () => ({ rows: rowsWith("texting", { tone: "problem", finding: "texting_rejected", summary: "Registration wasn't approved.", details: ["No reason was recorded."], fix: { label: "Open texting", href: "/app/texting" } }) }),
  pending: () => ({ rows: rowsWith("texting", { tone: "working", summary: "Registration is in progress.", details: ["The carriers are reviewing it."] }) }),
  expired: () => ({ rows: rowsWith("email", { tone: "problem", finding: "email_reconnect", summary: "An inbox needs reconnecting. Agents can't read new mail there.", details: ["Gmail · hiring@alpha.example: Reconnect needed"], fix: { label: "Reconnect", href: "/app/settings/connected-apps?tool=gmail" } }) }),
  "expired-card": () => ({ rows: rowsWith("email", { tone: "problem", finding: "email_reconnect", summary: "An inbox needs reconnecting.", issues: [{ title: issue.title, affected: issue.affected, href: null, state: issue.done }] }), open: [issue] }),
  import: () => ({ rows: rowsWith("imports", { tone: "problem", finding: "import_stopped", summary: "The last import run stopped before it finished." }) }),
  billing: () => ({ rows: rowsWith("billing", { tone: "problem", finding: "payment_failed", summary: "A payment failed. Update the payment method to keep the plan." }) }),
  paused: () => ({ rows: rowsWith("agents", { tone: "attention", finding: "agents_paused", summary: "Some agents are paused." }) }),
};

type HarnessWindow = Window & { __answers?: Record<string, unknown>; __notify?: () => void; __setCase?: (name: string) => void };
const params = () => new URLSearchParams(window.location.search);

const answer = (id: string) => ({ id, title: "About texting", startedAt: NOW, updatedAt: NOW, escalated: null, writing: false, draft: null, messages: [{ id: "m1", author: "person", body: `Question in ${id}`, at: NOW, state: "done", cards: [], notice: null, feedback: null }, { id: "m2", author: "assistant", body: "The record says it wasn't approved, and no reason was recorded.", at: NOW, state: "done", cards: [], notice: null, feedback: null }] });

export function prepareSupport() {
  const w = window as HarnessWindow;
  const answers = (w.__answers ??= {});
  const setCase = (name: string) => {
    const { rows, open = [] } = CASES[name]();
    answers["supportHealth:overview"] = { tone: "problem", rows, readAt: NOW };
    answers["operations:issues"] = { open, fixed: [] };
    w.__notify?.();
  };
  setCase(params().get("case") ?? "healthy");
  w.__setCase = setCase;
  Object.assign(answers, {
    "supportAssistant:availability": params().get("ai") === "off" ? { state: "off", words: "The assistant isn't available right now. Search the guides, or talk to our team.", accountTools: false, billingTools: false } : { state: "on", words: null, accountTools: true, billingTools: true },
    "supportAssistant:conversations": [],
    "supportAssistant:conversation": ((asked: { requestId: string }) => (cache[asked.requestId] ??= answer(asked.requestId))) as unknown,
    "supportRequests:overview": { open: true, notOpenWords: null, attention: 0, inSupportSession: false, seesCompany: true, emailUpdates: false, replyByEmail: false },
    "supportRequests:draft": null,
    "supportHealth:forArea": { parts: [], rows: null },
    "supportFixes:available": [],
  });
}
// The same object for the same conversation: a query's answer is compared by identity.
const cache: Record<string, unknown> = {};

const PAGES: Record<string, () => React.ReactNode> = { texting: () => <TextingPage />, integrations: () => <IntegrationsPage />, migration: () => <MigrationPage />, billing: () => <BillingPage />, "first-work": () => <FirstWorkPage />, home: () => <IssueCards place="home" /> };

export function SupportHelpDemo() {
  const [company, setCompany] = useState<Company>({ companyId: "company-a" as never, name: "Alpha Cleaning", timezone: "America/Chicago", role: (params().get("role") ?? "owner") as Company["role"], ...(params().get("limited") ? { limited: true as const } : {}) });
  const [note, setNote] = useState("");
  const Page = PAGES[params().get("place") ?? "texting"];
  return (
    <CompanyProvider company={company}>
      {/* As in the workspace (components/app/gate.tsx): a new company is a new Help panel, a new role isn't. */}
      <HelpProvider key={company.companyId} enabled={params().get("support") !== "1"}>
        <Page />
        <div className="mt-8 flex flex-wrap items-end gap-3 border-t border-border pt-4 text-xs">
          <label className="grid gap-1">
            Unsaved note
            <input value={note} onChange={(event) => setNote(event.target.value)} className="rounded-lg border border-field px-3 py-2" />
          </label>
          <button type="button" onClick={() => setCompany((now) => ({ ...now, companyId: "company-b" as never, name: "Bright Cleaning" }))}>
            Switch company
          </button>
          <button type="button" onClick={() => setCompany((now) => ({ ...now, role: "office" }))}>
            Become Office
          </button>
        </div>
        <HelpPanel />
      </HelpProvider>
    </CompanyProvider>
  );
}
