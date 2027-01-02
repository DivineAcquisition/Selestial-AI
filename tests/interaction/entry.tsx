/**
 * The interaction harness's page: real screens and dialogs, mounted in a real browser over fixtures, with
 * "convex/react" and "next/*" replaced by the stand-ins in ./mocks (see run.mjs). `?screen=` picks one.
 */
import { HostedDemo, hostedScreens } from "./hosted-checkout";
import { checkoutAnswers, CreditCheckoutDemo, noCardFormAnswers } from "./credit-checkout";
import { prepareWorkspace, WorkspaceDemo } from "./workspaces";
import { useState } from "react";
import { createRoot } from "react-dom/client";

import { TaskForm } from "@/components/app/calendar/create-forms";
import { CompanyProvider } from "@/components/app/company";
import { RecordPaymentDialog, RefundDialog } from "@/components/app/finance/actions";
import { PaymentsSetup } from "@/components/app/finance/setup";
import { PricingSetup } from "@/components/app/services/setup";
import { CoverageSection } from "@/components/app/settings/coverage";
import { Field } from "@/components/app/form";
import { MarketingSetupScreen } from "@/components/app/marketing/setup";
import { Modal } from "@/components/app/modal";
import { useReasonPrompt } from "@/components/app/reason-prompt";
import { CareSetupScreen } from "@/components/app/screens/care/setup";
import { PlaybookScreen as DispatchPlaybookScreen } from "@/components/app/screens/dispatch/playbook";
import { QualityPlaybookScreen } from "@/components/app/screens/quality/playbook";
import { QualityStandardsScreen } from "@/components/app/screens/quality/standards";
import { HiringSetupScreen } from "@/components/app/screens/recruiter/hiring-setup";
import { QuickBooksSetupScreen } from "@/components/app/screens/quickbooks-setup";
import { RetentionPlaybookScreen } from "@/components/app/screens/retention/playbook";
import { SalesPlaybookScreen } from "@/components/app/screens/sales-agent/playbook";
import { Button } from "@/components/ui/button";
import { CentsField, Disclosure, PhoneInput, StoredNumberField } from "@/components/ui/fields";
import { LeaveDemo, RecoveryDemo } from "./recovery-demo";
import { TestingCenterView } from "@/components/staff/testing-center";
import { prepareSidebar, SidebarDemo } from "./sidebar";
import { prepareStudio, StudioDemo } from "./studio";
import { prepareSupportEmail, SupportEmailDemo } from "./support-email";
import { prepareReleases, ReleasesDemo } from "./releases";
import { prepareSupport, SupportHelpDemo } from "./support-help";

/** A button that asks for a reason the way the real screens do, and shows what came back. */
function ReasonDemo() {
  const { ask, element } = useReasonPrompt();
  const [result, setResult] = useState("Nothing yet");
  return (
    <div className="grid gap-3">
      <Button
        onClick={async () => {
          const reason = await ask({ title: "Why is this visit skipped?", description: "The cleaner and the customer keep the rest of the plan.", hint: "Kept with the visit.", confirmLabel: "Skip the visit" });
          setResult(reason === null ? "Went back" : `Reason: ${reason}`);
        }}
      >
        Skip a visit
      </Button>
      <output data-testid="result">{result}</output>
      {element}
    </div>
  );
}

/** The booking preview's dialog: opened from a button, closed with Escape or its close button. */
function ModalDemo() {
  const [open, setOpen] = useState(false);
  return (
    <div className="grid gap-3">
      <Button variant="outline" onClick={() => setOpen(true)}>
        See what the customer sees
      </Button>
      <Modal open={open} onClose={() => setOpen(false)} title="What the customer sees" description="Access notes and office notes are not shown to the customer.">
        <p>Standard clean, Tuesday at 9:00.</p>
        <a href="#terms">Read the terms</a>
      </Modal>
    </div>
  );
}

/** Calendar's "Add a task", reopened after each one is added, as the Calendar does. */
function TaskDemo() {
  const [added, setAdded] = useState(0);
  return (
    <div className="grid gap-3">
      <output data-testid="added">{added} added</output>
      <TaskForm key={added} day="2026-12-08" onDone={() => setAdded((count) => count + 1)} />
    </div>
  );
}

/** A Finance dialog opened from a button, as the invoice and payment pages open them. */
function FinanceDemo({ kind }: { kind: "payment" | "refund" }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="grid gap-3">
      <Button variant="outline" onClick={() => setOpen(true)}>
        {kind === "payment" ? "Record a payment" : "Refund"}
      </Button>
      {kind === "payment" ? (
        <RecordPaymentDialog invoiceId={"inv" as never} number="INV-1042" owedCents={18000} booking={{ neededCents: 9000, times: [Date.UTC(2099, 2, 2, 15)], detailsMissing: false }} open={open} onClose={() => setOpen(false)} />
      ) : (
        <RefundDialog paymentId={"pay" as never} refundableCents={18000} open={open} onClose={() => setOpen(false)} />
      )}
    </div>
  );
}

/** The stored-number fields as the Booking Forms rules use them: what is kept is shown beside each. */
function FieldsDemo() {
  const [minutes, setMinutes] = useState<number | null>(30);
  const [cents, setCents] = useState<number | null>(2500);
  const [phone, setPhone] = useState("");
  return (
    <div className="grid max-w-md gap-4">
      <Field label="Hold a slot for">
        <StoredNumberField number={minutes} onNumber={setMinutes} min={0} suffix="minutes" />
      </Field>
      <output data-testid="minutes">{JSON.stringify(minutes)}</output>
      <Field label="Deposit">
        <CentsField cents={cents} onCents={setCents} />
      </Field>
      <output data-testid="cents">{JSON.stringify(cents)}</output>
      <Field label="Mobile">
        <PhoneInput value={phone} onChange={setPhone} />
      </Field>
      <output data-testid="phone">{phone}</output>
      <Disclosure title="Time slots and holds" summary="30-minute slots · held 15 minutes">
        <p>Slot length and hold time.</p>
      </Disclosure>
    </div>
  );
}

const SCREENS: Record<string, () => React.ReactNode> = {
  task: () => <TaskDemo />,
  payment: () => <FinanceDemo kind="payment" />,
  refund: () => <FinanceDemo kind="refund" />,
  fields: () => <FieldsDemo />,
  workspace: () => <WorkspaceDemo/>,
  sales: () => <SalesPlaybookScreen />,
  retention: () => <RetentionPlaybookScreen />,
  dispatch: () => <DispatchPlaybookScreen />,
  quality: () => <QualityPlaybookScreen />,
  care: () => <CareSetupScreen />,
  marketing: () => <MarketingSetupScreen />,
  recruiter: () => <HiringSetupScreen />,
  pricing: () => <PricingSetup />,
  coverage: () => <CoverageSection />,
  "payments-setup": () => <PaymentsSetup />,
  standards: () => <QualityStandardsScreen />,
  workflows: () => <StudioDemo />,
  sidebar: () => <SidebarDemo />,
  testing: () => <TestingCenterView />,
  support: () => <SupportHelpDemo />,
  "support-email": () => <SupportEmailDemo />,
  releases: () => <ReleasesDemo />,
  reason: () => <ReasonDemo />,
  modal: () => <ModalDemo />,
  recovery: () => <RecoveryDemo />,
  quickbooks: () => <QuickBooksSetupScreen />,
  leave: () => <LeaveDemo />,
  "credit-checkout": () => <CreditCheckoutDemo />,
  "credit-checkout-form": () => <CreditCheckoutDemo />,
};

const screen = new URLSearchParams(window.location.search).get("screen") ?? "sales";
// The credit checkout reads its own made-up purchase (./credit-checkout.tsx).
if (screen === "credit-checkout") Object.assign((window as Window & { __answers?: Record<string, unknown> }).__answers ?? {}, checkoutAnswers);
if (screen === "credit-checkout-form") Object.assign((window as Window & { __answers?: Record<string, unknown> }).__answers ?? {}, noCardFormAnswers);
if (screen in hostedScreens) Object.assign((window as Window & { __answers?: Record<string, unknown> }).__answers ?? {}, hostedScreens[screen as keyof typeof hostedScreens]);
const role = (new URLSearchParams(window.location.search).get("role") ?? "owner") as "owner" | "manager" | "office";
const render = screen in hostedScreens ? () => <HostedDemo screen={screen} /> : SCREENS[screen];
const host = document.getElementById("root");
if (!host || !render) throw new Error(`No screen called ${screen}`);
if (screen === "workflows") {
  document.body.replaceChildren(host);
  prepareStudio();
}
if (screen === "sidebar") {
  document.body.replaceChildren(host);
  prepareSidebar();
}
if (screen === "support") prepareSupport();
if (screen === "support-email") prepareSupportEmail();
if (screen === "releases") prepareReleases();
if (screen === "workspace") {
  document.body.replaceChildren(host);
  prepareWorkspace();
}
createRoot(host).render(<CompanyProvider company={{ companyId: "c" as never, name: "Alpha Cleaning", timezone: "America/Chicago", role }}>{render()}</CompanyProvider>);
