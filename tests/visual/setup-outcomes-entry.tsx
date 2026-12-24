/**
 * Multi-agent setup screens (docs/setup/multi-agent-onboarding.md), for tests/visual/setup-outcomes.mjs: the first screen
 * on Operate and on Launch, the Baltimore request read into chips, the hiring questions with another outcome's group, and
 * the result list of every chosen outcome. Made-up records only; nothing reaches Convex. `?screen=` picks the screen.
 */
import { useState } from "react";
import { createRoot } from "react-dom/client";

import { CompanyProvider } from "@/components/app/company";
import { SelectionPreview } from "@/components/app/setup/selection-preview";
import { ContextStep, OutcomeStep, type Form } from "@/components/app/setup/steps";
import { OutcomeStatus } from "@/components/app/setup/flow";

import type { Id } from "../../convex/_generated/dataModel";
import { agentAccessFor } from "../../convex/lib/billing/entitlements";
import { AGENT_IDS } from "../../convex/lib/billing/publicCatalog";
import { NO_RECORDS } from "../../convex/lib/setup/path";
import { outcomeAccess } from "../../convex/lib/setup/outcomes";
import { previewFor } from "../../convex/lib/setup/preview";
import { proposalFrom } from "../../convex/lib/setup/proposal";

const companyId = "company_novara" as Id<"companies">;
const screen = new URLSearchParams(window.location.search).get("screen") ?? "outcome-operate";
const access = (plan: "operate" | "essentials") => outcomeAccess(AGENT_IDS.map((agent) => agentAccessFor({ plan }, agent)), []);

const base: Form = { priority: null, secondary: [], deferred: [], answers: {}, facts: { "company.location": "Baltimore, MD", "services.categories": ["residential", "commercial"] }, name: "Novara Cleaning", timezone: "America/New_York", methods: ["manual"], firstRequest: "" };
const baltimore: Form = { ...base, priority: "recruiter", secondary: ["sales"], firstRequest: "Hire three weekday cleaners in Baltimore and quote office jobs" };
const hiring: Form = { ...baltimore, secondary: ["sales", "marketing"], answers: { "hiring.now": "now", "hiring.role": "residential_cleaner", "hiring.openings": "3", "hiring.engagement": "contractor", "hiring.days": ["weekdays"], "hiring.payBasis": "share", "hiring.payAmount": "45", "hiring.payFrequency": "weekly" }, facts: { ...base.facts, "workforce.arrangement": ["employees", "contractors"] } };

const view = { company: { name: "Novara Cleaning", timezone: "America/New_York" }, facts: {}, prepared: { service: null, agreement: null, booking: null, hiringBrief: null } };

const outcomes = [
  { priority: "recruiter", outcome: "recruiter", primary: true, hasTask: true, state: "ready", templates: ["recruiter.role_draft"], words: "Ready for your review.", action: null },
  { priority: "sales", outcome: "sales", primary: false, hasTask: true, state: "working", templates: ["sales.faq_answers"], words: "Being prepared now.", action: null },
  { priority: "dispatch", outcome: "dispatch", primary: false, hasTask: false, state: "waiting", templates: ["dispatch.coverage_review"], words: "No upcoming visits yet: add one and Dispatch reviews its coverage.", action: { label: "Add one upcoming job", href: "/app/schedule" } },
  { priority: "marketing", outcome: "marketing", primary: false, hasTask: false, state: "set_up_later", templates: [], words: "Setup doesn't prepare Marketing's first draft yet. Start it in Marketing.", action: { label: "Open Marketing", href: "/app/agents/marketing" } },
] as const;

function Screen() {
  const [form, setForm] = useState<Form>(screen === "outcome-baltimore" ? baltimore : screen === "context-hiring" ? hiring : base);
  const update = (patch: Record<string, unknown>) => setForm((current) => ({ ...current, ...(patch as Partial<Form>), answers: { ...current.answers, ...((patch.answers as Form["answers"]) ?? {}) }, facts: { ...current.facts, ...((patch.facts as Form["facts"]) ?? {}) } }));
  if (screen === "outcome-operate" || screen === "outcome-baltimore") return <OutcomeStep form={form} update={update as never} access={access("operate")} proposal={proposalFrom(form.firstRequest, access("operate"))} onLater={() => undefined} />;
  if (screen === "outcome-launch") return <OutcomeStep form={{ ...form, priority: "sales" }} update={update as never} access={access("essentials")} proposal={null} onLater={() => undefined} />;
  if (screen === "preview") {
    const content = previewFor({ company: "Novara Cleaning", priority: "recruiter", secondary: ["sales", "quality"], answers: hiring.answers, facts: hiring.facts, access: access("operate"), records: NO_RECORDS });
    return <SelectionPreview preview={{ ...content, activate: null, ready: true, converted: false, current: true, revision: 1 } as never} stale={false} onEdit={() => undefined} onAside={() => undefined} />;
  }
  if (screen === "context-hiring") return <ContextStep view={view as never} form={form} update={update as never} records={NO_RECORDS} onLeave={() => undefined} />;
  return <OutcomeStatus outcomes={outcomes as never} onChange={() => undefined} onRebuild={() => undefined} busy={false} />;
}

function Page() {
  return (
    <CompanyProvider company={{ companyId, name: "Novara Cleaning", timezone: "America/New_York", role: "owner", userId: "user_1" }}>
      <div className="auth-page min-h-screen px-4 py-8 sm:px-8">
        <div className="mx-auto grid max-w-2xl gap-6">
          <Screen />
        </div>
      </div>
    </CompanyProvider>
  );
}

createRoot(document.getElementById("root")!).render(<Page />);
