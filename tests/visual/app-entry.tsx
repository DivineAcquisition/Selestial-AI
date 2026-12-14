/**
 * The operator visual harness's page (tests/visual/app.mjs): the real application frame (AppShell and Sidebar) around
 * real screens, answered from tests/visual/app-fixture.ts through the interaction harness's stand-ins for
 * "convex/react" and "next/*". `?screen=` picks the screen, `?role=` the signed-in person's role.
 */
import { createRoot } from "react-dom/client";
import { useState } from "react";

import { RunDetail } from "@/components/app/agent-runtime/runs";
import { UpgradeProvider } from "@/components/app/billing/entitlements";
import { ClientsScreen } from "@/components/app/clients/directory";
import { CompanyProvider, type Role } from "@/components/app/company";
import { DetailProvider } from "@/components/app/detail-panel";
import { HelpProvider } from "@/components/app/help/context";
import { ChatProvider } from "@/components/app/chat/chat-context";
import { AgentChatProvider } from "@/components/app/agent-chat/panel";
import { NavOwnerProvider } from "@/components/app/nav-owner";
import { TutorialHost } from "@/components/app/tutorials/host";
import { PageHeader } from "@/components/app/layout";
import { DecisionsScreen } from "@/components/app/screens/decisions";
import { OverviewScreen } from "@/components/app/screens/overview";
import { AppShell } from "@/components/app/shell";
import { Sidebar, SidebarStateProvider } from "@/components/app/sidebar";
import { MotionPreferences } from "@/components/motion/preferences";
import { Button } from "@/components/ui/button";
import { Input, SearchInput } from "@/components/ui/input";
import { Select } from "@/components/ui/selection";
import { Modal } from "@/components/app/modal";
import { Field } from "@/components/app/form";

import { PlaybookScreen as DispatchPlaybookScreen } from "@/components/app/screens/dispatch/playbook";
import { QualityPlaybookScreen } from "@/components/app/screens/quality/playbook";
import { SalesPlaybookScreen } from "@/components/app/screens/sales-agent/playbook";

import playbookAnswers from "../fixtures/playbookScreens.json";
import qualityAnswers from "../fixtures/qualityScreens.json";
import { answers, nextRunStep } from "./app-fixture";

// The live run scenario (app.mjs) adds this step through the page.
(window as Window & { __nextRunStep?: unknown }).__nextRunStep = nextRunStep;

type HarnessWindow = Window & { __answers?: Record<string, unknown>; __calls?: unknown[] };
// The agent Playbooks answer from the fixture their own screen tests use (written by their Convex tests); the
// operator fixture wins where both answer.
(window as HarnessWindow).__answers = { ...playbookAnswers, "quality:playbook": qualityAnswers.playbook, "qualityComms:associations": qualityAnswers.associations, ...answers };
(window as HarnessWindow).__calls = [];

const params = new URLSearchParams(window.location.search);
const screen = params.get("screen") ?? "home";
const role = (params.get("role") ?? "owner") as Role;
if (params.get("theme") === "dark") document.documentElement.classList.add("dark");

/** Shared controls on one page: a dense toolbar, a form and a dialog, to check heights, edges and text in both themes. */
function Controls() {
  const [open, setOpen] = useState(params.get("dialog") === "1");
  const [sort, setSort] = useState("name");
  return (
    <div className="grid gap-6">
      <PageHeader title="Controls" lead="A toolbar, a form and a dialog drawn with the shared controls." actions={<><Button variant="outline">Export</Button><Button variant="primary" onClick={() => setOpen(true)}>Add client</Button></>} />
      <section className="grid gap-3 rounded-xl border border-border bg-card p-4" aria-label="Dense toolbar">
        <div className="flex flex-wrap items-center gap-2" data-row="compact">
          <SearchInput placeholder="Search clients" className="w-64" />
          <Select density="compact" value={sort} onValueChange={(next) => setSort(next ?? "name")} options={[{ value: "name", label: "Name A–Z" }, { value: "newest", label: "Newest first" }]} aria-label="Sort" className="w-40" />
          <Button variant="outline" size="sm">Filters</Button>
          <Button variant="ghost" size="sm">Reset</Button>
        </div>
        <div className="flex flex-wrap items-center gap-2" data-row="default">
          <Input placeholder="Default input" className="w-64" />
          <Select value={sort} onValueChange={(next) => setSort(next ?? "name")} options={[{ value: "name", label: "Name A–Z" }, { value: "newest", label: "Newest first" }]} aria-label="Sort default" className="w-40" />
          <Button variant="outline">Outline</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="primary">Primary</Button>
          <Button variant="destructive-outline">Remove</Button>
        </div>
      </section>
      <section className="grid max-w-2xl gap-4 rounded-xl border border-border bg-card p-5" aria-label="Form">
        <h2 className="font-heading text-lg text-strong">Client details</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Name" hint="As it appears on invoices."><Input defaultValue="Hannah Morales" /></Field>
          <Field label="Email" error="Enter an email address like name@example.com."><Input defaultValue="hannah@" aria-invalid /></Field>
          <Field label="Phone"><Input placeholder="(312) 555-0100" /></Field>
          <Field label="Start date"><Input type="date" defaultValue="2026-12-17" /></Field>
          <Field label="Disabled"><Input disabled defaultValue="Read only" /></Field>
        </div>
        <p className="text-sm text-muted-foreground">Supporting detail sits under the fields in the secondary tone.</p>
        <p className="text-xs text-muted-foreground">Small supporting detail · 8 min ago</p>
      </section>
      <Modal open={open} onClose={() => setOpen(false)} title="Add a client" description="Who they are, how to reach them and, if you know it, the first property.">
        <div className="grid gap-4">
          <Field label="Name"><Input autoFocus defaultValue="" placeholder="Full name" /></Field>
          <div className="flex justify-end gap-2"><Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary">Save client</Button></div>
        </div>
      </Modal>
    </div>
  );
}

const SCREENS: Record<string, () => React.ReactNode> = {
  home: () => <OverviewScreen />,
  approvals: () => <DecisionsScreen />,
  clients: () => <ClientsScreen />,
  controls: () => <Controls />,
  run: () => <RunDetail runId={"run_1" as never} />,
  "playbook-sales": () => <SalesPlaybookScreen />,
  "playbook-dispatch": () => <DispatchPlaybookScreen />,
  "playbook-quality": () => <QualityPlaybookScreen />,
};

const company = { companyId: "company_visual" as never, name: "Harbor Clean Co.", timezone: "America/Chicago", role, userId: "user_visual" };

/** The shared buttons as the public sites draw them: outside the operator application, so with their gradient. */
function SiteButtons() {
  return (
    <main className="grid gap-4 p-8">
      <h1 className="text-2xl font-semibold">Public site buttons</h1>
      {(["primary", "gradient", "default", "secondary", "outline", "destructive", "destructive-outline", "ghost"] as const).map((variant) => (
        <div key={variant} className="flex items-center gap-3" data-row="default">
          <Button variant={variant}>{variant}</Button>
          <Button variant={variant} size="lg">Book a demo</Button>
          <Button variant={variant} disabled>Disabled</Button>
        </div>
      ))}
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  screen === "site-buttons" ? <SiteButtons /> :
  <MotionPreferences>
    <CompanyProvider company={company}>
      <TutorialHost>
      <UpgradeProvider>
      <NavOwnerProvider>
      <ChatProvider userId="user_visual" companyId="company_visual">
      <HelpProvider>
        <DetailProvider>
        <AgentChatProvider>
          <SidebarStateProvider userId="user_visual" companyId="company_visual">
            <AppShell
              company={company.name}
              decisionCount={3}
              sidebar={(close) => (
                <Sidebar
                  company={company.name}
                  companyId="company_visual"
                  businesses={[{ companyId: "company_visual", name: company.name }]}
                  onSwitchBusiness={() => undefined}
                  role={role}
                  facts={answers["overview:sidebar"] as never}
                  agentAccess={(answers["billing:entitlements"] as { agents: never }).agents}
                  onNavigate={close}
                />
              )}
            >
              {SCREENS[screen]?.() ?? <p>No screen “{screen}”.</p>}
            </AppShell>
          </SidebarStateProvider>
        </AgentChatProvider>
        </DetailProvider>
      </HelpProvider>
      </ChatProvider>
      </NavOwnerProvider>
      </UpgradeProvider>
      </TutorialHost>
    </CompanyProvider>
  </MotionPreferences>,
);
