/**
 * Recruiter activation screens (docs/recruiter/14-activation-repairs.md), for tests/visual/recruiter-activation.mjs:
 * the Free start paywall (with and without a card on file; Stripe's card form, stood in by ./mocks/react-stripe-js.tsx), the confirmation with its card-check disclosure, the bank's approval step, the role
 * interview, and the finished setup with its links and email status. Made-up records only; Stripe.js is a stand-in
 * that opens nothing (./mocks/stripe-js.ts). `?screen=` picks the screen.
 */
import { createRoot } from "react-dom/client";

import { CompanyProvider } from "@/components/app/company";
import { IntentDialog } from "@/components/app/settings/billing";
import { GuidedSetup } from "@/components/app/recruiter/guided-setup";
import { Completed } from "@/components/app/recruiter/onboarding";
import { RecruiterStart } from "@/components/app/recruiter-start";

import type { Id } from "../../convex/_generated/dataModel";

type HarnessWindow = Window & { __answers?: Record<string, unknown>; __calls?: unknown[]; __afterCall?: Record<string, (answers: Record<string, unknown>, args: unknown) => unknown> };
const NOW = Date.UTC(2026, 11, 19, 20, 0);
const companyId = "company_harbor" as Id<"companies">;
const intentId = "intent_1" as Id<"billingIntents">;

const terms = { freeCredits: 150, monthlyCents: 4900, firstMonthCents: 3900, credits: 500 };
const offerState = { plan: null, active: false, free: false, freeAvailable: true, startingFree: false, freeIntentId: null, eligibility: "not_eligible", processing: false, openIntentId: null, introMonth: false, terms, regular: true, booking: null, progress: null };
const preview = { dueNowCents: 0, lines: [{ label: "Recruiter Free", cents: 0 }], currency: "usd", effectiveAt: null, nextCycleCents: null, nextCycleAt: null, lostAgents: [], lostFeatures: [] };
const baseIntent = { id: intentId, checkout: { hosted: null }, kind: "plan_change", planId: "recruiter", quantity: null, preview, url: null, problem: null, offer: "recruiter_free", trialDays: null, promo: null, terms: { planName: "Recruiter Free", regularMonthlyCents: 0, agents: ["Recruiter"], includedCredits: 150 }, change: { fromName: null, fromMonthlyCents: null, toName: "Recruiter", toMonthlyCents: 0, gains: [] }, card: { status: "valid", details: { brand: "visa", last4: "4242", expMonth: 8, expYear: 2030 } }, cardCheck: null, cardCheckDisclosure: true, payInvoiceId: null };

const role = { needId: "need_1", rev: 1, status: "draft", title: "Residential Cleaner", engagement: null, openings: 2, openingsChosen: true, suggestedDuties: "Clean customers' homes to the company's checklist: kitchens, bathrooms, floors, dusting and tidying.", dutiesAreStock: false, location: "Baltimore, MD", requiredAvailability: "Weekdays, 8am to 4pm.", responsibilities: "Clean clients' homes following each visit's checklist.", experience: "", equipment: "", pay: null, payWords: null, missing: ["Choose contractor or employee."] };
const tasks = [
  { key: "application", state: "ready", words: "Draft prepared", missing: [], problem: null, attempts: 1 },
  { key: "agreement", state: "needs_info", words: "Waiting for your choice: employee or independent contractor", missing: ["Choose whether this role is for employees or independent contractors."], problem: null, attempts: 1 },
  { key: "messages", state: "ready", words: "3 hiring messages prepared for your review", missing: [], problem: null, attempts: 1 },
];
const details = {
  company: { name: "Harbor Cleaning", timezone: "America/New_York", city: "Baltimore", state: "MD", contactEmail: null, contactPhone: null },
  role,
  answers: { payWords: null, payFrequency: null, governingState: null, later: [] },
  handle: { current: null, suggestion: "harbor-cleaning" },
  application: null,
  agreement: null,
  messages: [],
  autonomy: null,
  inbox: { choice: null },
  blockers: ["Choose contractor or employee."],
  canPublish: false,
};
const settingUp = { exists: true, verified: true, owner: true, status: "in_progress", stage: "role", revision: 3, version: 2, tasks, settled: true, checklist: { application: { live: false, url: null, words: "Draft prepared", formId: "form_1" }, agreement: null, messages: { words: "3 hiring messages prepared for your review", ready: true }, inbox: { connected: false, address: null, attention: false, status: null }, decisions: [] }, milestones: { startedAt: NOW - 3_600_000, verifiedAt: NOW - 3_500_000, companyAt: NOW - 3_000_000, roleAt: NOW - 2_000_000 }, details };
const done = {
  ...settingUp,
  status: "complete",
  stage: "review",
  tasks: tasks.map((task) => (task.key === "agreement" ? { ...task, state: "ready", words: "Contractor agreement drafted, ready for review", missing: [] } : task)),
  checklist: {
    application: { live: true, url: "https://apply.example/apply/harbor/residential-cleaner", words: "Application live", formId: "form_1" },
    agreement: { agreementId: "agreement_1", title: "Independent Contractor Agreement: Residential Cleaner", workflow: "draft", words: "Contractor agreement drafted, ready for review", perHire: ["Worker name", "Start date"], decisions: [] },
    messages: { words: "3 hiring messages prepared for your review", ready: true },
    inbox: { connected: false, address: null, attention: false, status: null },
    decisions: [],
  },
};
const emailStatus = { planned: true, emails: [{ kind: "setup", status: "delivered", words: "Delivered", to: "o•••@harbor.example", queuedAt: NOW - 600_000, sentAt: NOW - 590_000, deliveredAt: NOW - 580_000 }], canResend: true, resendAfter: null };

const screen = new URLSearchParams(window.location.search).get("screen") ?? "free-start";
const w = window as HarnessWindow;
// ?theme=dark draws the screen in the dark theme.
if (new URLSearchParams(window.location.search).get("theme") === "dark") document.documentElement.classList.add("dark");
w.__answers = {
  // free-start: nothing on file yet, so Stripe's form is open. free-start-card(-consent): a valid card on file.
  "recruiterOffer:state": { ...offerState, card: screen.startsWith("free-start-c") ? { status: "valid", details: { brand: "visa", last4: "4242", expMonth: 8, expYear: 2030 } } : { status: "none", details: null } },
  "setup:state": { required: false, recruiterRequired: false, recruiter: null },
  "recruiterOnboarding:state": screen === "completed" ? done : { exists: false, verified: false, owner: true },
  "recruiterOnboarding:emailStatus": emailStatus,
  "recruiterOnboarding:handleAvailable": { ok: true, handle: "harbor-cleaning" },
  "earlyOffer:mine": null,
  "billing:intent": screen === "bank-approval" ? { ...baseIntent, offer: "recruiter_intro", stage: "checking_card", cardCheck: { status: "authenticating", strict: true, authExpiresAt: NOW + 30 * 60_000 } } : { ...baseIntent, stage: "awaiting_confirmation" },
  "billingCardUpdate:setup": { status: "ready", publishableKey: "pk_test_sample", clientSecret: "seti_sample_secret_sample", locked: false },
  "billingCardCheck:authentication": { clientSecret: "pi_sample_secret_sample", publishableKey: "pk_test_sample", expiresAt: NOW + 30 * 60_000 },
};

// The paywall's card form asks for a card setup when it opens.
w.__afterCall = { "billingCardUpdate:start": () => "setup_1" };

/** Recruiter's guided setup at one of its questions (?screen=ask-pay), with everything before it answered. */
const asking = screen.startsWith("ask-") ? screen.slice(4) : null;
const answered = { ...role, engagement: asking === "terms" ? null : asking === "pay" ? "employee" : "contractor", pay: asking === "terms" ? null : asking === "pay" ? { kind: "hourly", hourlyCents: 2250 } : { kind: "share", shareBps: 4500 }, payWords: "45% of each job", openings: asking === "people" ? 8 : 3 };
const atQuestion = {
  ...settingUp,
  stage: asking === "website" || asking === "place" ? "company" : asking === "inbox" ? "inbox" : "review",
  details: { ...details, role: answered, handle: { current: asking === "link" ? null : "harbor-cleaning", suggestion: "harbor-cleaning" }, blockers: asking === "review" ? [] : details.blockers, canPublish: asking === "review" },
};
if (asking) window.history.replaceState(null, "", `${window.location.pathname}${window.location.search}&at=${asking}`);
w.__answers["setupWebsite:status"] = null;
w.__answers["managedEmail:card"] = null;

function Page() {
  if (asking)
    return (
      <CompanyProvider company={{ companyId, name: "Harbor Cleaning", timezone: "America/New_York", role: "owner", userId: "user_1" }}>
        <div data-app-text data-operator>
          <GuidedSetup state={atQuestion as never} facts={{ "company.has_website": { value: "no", state: "confirmed", source: "owner", sourceRef: null, conflict: null } } as never} />
        </div>
      </CompanyProvider>
    );
  return (
    <CompanyProvider company={{ companyId, name: "Harbor Cleaning", timezone: "America/New_York", role: "owner", userId: "user_1" }}>
      <div data-app-text data-operator className="glass-canvas min-h-screen px-4 py-8 [--glass-left:0px] sm:px-8">
        <div className="mx-auto max-w-6xl">
          {screen.startsWith("free-start") ? <RecruiterStart /> : null}
          {screen === "confirm" || screen === "bank-approval" ? (
            <div className="mx-auto max-w-xl">
              <IntentDialog intentId={intentId} onClose={() => undefined} />
            </div>
          ) : null}
          {screen === "completed" ? (
            <div className="mx-auto max-w-3xl">
              <Completed state={done as never} />
            </div>
          ) : null}
        </div>
      </div>
    </CompanyProvider>
  );
}

createRoot(document.getElementById("root")!).render(<Page />);
