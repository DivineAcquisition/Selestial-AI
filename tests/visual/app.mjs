/**
 * The operator application's visual check: screenshots of the real frame (AppShell and Sidebar) around real screens
 * (Home, Approvals, Clients and a page of shared controls), in both themes, at the sizes operators use. Nothing signs
 * in: the screens are bundled with Vite over the interaction harness's stand-ins for "convex/react" and "next/*"
 * (tests/interaction/mocks) and a stand-in for "@clerk/nextjs" (./mocks/clerk.tsx), answered from the made-up records
 * in ./app-fixture.ts, with the app's own stylesheet. The browser's clock is the fixture's.
 *
 *   node tests/visual/app.mjs <screenshot-directory> [screen ...]
 *
 * It fails on a page error, a screen wider than its viewport, or a shared control row whose controls differ in
 * height. It also writes metrics.json beside the screenshots: computed text sizes, weights and colours of named
 * elements, so a change to the type scale can be checked by number as well as by eye.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const shots = process.argv[2];
if (!shots) throw new Error("Usage: node tests/visual/app.mjs <screenshot-directory> [screen ...]");
mkdirSync(shots, { recursive: true });
const only = process.argv.slice(3);
const { base, browser, close, root } = await import("./app-server.mjs");
// Services' pages have the ids and the clock of the backend that answered them (convex/serviceScreens.test.ts).
const SERVICES = "/app/services";
const services = JSON.parse(readFileSync(path.join(root, "tests/fixtures/serviceScreens.json"), "utf8"));
const serviceIds = services.ids;
const SERVICES_NOW = services.moments.waiting.each.std["services:service"].waiting.submittedAt + 3_600_000;

const SCREENS = [
  ["home", "/app", "home"],
  // The greeting with everything in it at once, and the frame's floating parts.
  ["home-crowded", "/app", "home", "name=Maximiliana-Konstantina&connection=down"],
  ["home-dock", "/app", "home", "dock=1&companies=2"],
  // Home with the team in each state an operator can meet (./app-fixture.ts teamState).
  ...["long", "many", "all-paused", "clear", "afternoon", "new"].map((state) => [`home-${state}`, "/app", "home", `dock=1&state=${state}`]),
  // The command palette, empty and with something typed.
  ["palette", "/app", "home", "dock=1&act=palette"],
  ["palette-typed", "/app", "home", "dock=1&act=palette-typed"],
  ["palette-free", "/app", "home", "dock=1&act=palette-free"],
  ["approvals", "/app/approvals", "approvals"],
  // Every kind of thing an agent can put on the desk, and an empty desk.
  ["approvals-desk", "/app/approvals", "approvals", "state=desk"],
  ["approvals-clear", "/app/approvals", "approvals", "state=clear"],
  ["schedule-board", "/app/departments/operations", "schedule-board"],
  ["integrations", "/app/settings/connected-apps", "integrations"],
  ["chat", "/app/chat", "chat"],
  ["chat-dispatch", "/app/chat", "chat", "to=dispatch"],
  ["ask", "/app/chat", "chat", "act=ask"],
  ["live-run", "/app/clients", "live-run"],
  ["quiet-drawings", "/app/clients", "quiet-drawings"],
  ["pipeline", "/app/agents/sales/pipeline", "pipeline"],
  ["pipeline-commercial", "/app/agents/sales/pipeline", "pipeline", "pipeline=commercial"],
  ["dispatch-board", "/app/agents/dispatch/dispatch-board", "dispatch-board"],
  // Dispatch › Schedule: the week, one cleaner's day from it, and a single day as lanes.
  ["schedule-week", "/app/agents/dispatch/schedule", "schedule-lanes", "dock=1"],
  ["schedule-person", "/app/agents/dispatch/schedule", "schedule-lanes", "act=person"],
  ["schedule-lanes", "/app/agents/dispatch/schedule", "schedule-lanes", "act=today"],
  ["recruiter-applicants", "/app/agents/recruiter/applicants", "recruiter-applicants"],
  ["applicants-found", "/app/agents/recruiter/applicants", "recruiter-applicants", "rules=1"],
  ["live-jobs-list", "/app/agents/dispatch/live-jobs", "live-jobs", "view=list"],
  ["sales-quotes", "/app/agents/sales/quotes-proposals", "sales-quotes"],
  ["cleaners", "/app/cleaners", "cleaners"],
  // The same people as a week, who is free at a time, one person beside the list, and onboarding as a track.
  ["cleaners-week", "/app/cleaners", "cleaners", "view=week"],
  ["cleaners-free", "/app/cleaners", "cleaners", "avail=2026-12-17,09:00,13:00"],
  ["cleaners-open", "/app/cleaners", "cleaners", "open=cleanerjo1"],
  ["cleaners-onboarding", "/app/cleaners/onboarding", "cleaners-onboarding"],
  ["calendar", "/app/calendar", "calendar"],
  // The whole window, and the other views in the height they are given.
  ["calendar-whole", "/app/calendar", "calendar", "act=calendar-whole"],
  ["calendar-month", "/app/calendar", "calendar", "view=month"],
  ["calendar-day", "/app/calendar", "calendar", "view=day"],
  ["calendar-event", "/app/calendar", "calendar", "item=googleEvents:g1"],
  // Which Google calendars show, which are only avoided, and where visits go.
  ["google-calendars", "/app/settings/connected-apps", "integrations", "tool=calendar"],
  ["finance", "/app/finance", "finance"],
  ["recruiter-interviews", "/app/agents/recruiter/interviews", "recruiter-interviews"],
  ["recruiter-staffing", "/app/agents/recruiter/staffing", "recruiter-staffing"],
  ["settings-overview", "/app/settings", "settings-overview"],
  ["settings-overview-needs", "/app/settings", "settings-overview", "shows=needs"],
  ["settings-overview-done", "/app/settings", "settings-overview", "shows=done"],
  ["settings-overview-office", "/app/settings", "settings-overview", "role=office"],
  ["plan-tab", "/app/settings/billing", "plan-tab", "tab=plan"],
  ["plan-tab-launch", "/app/settings/billing", "plan-tab", "tab=plan&shows=launch"],
  ["plan-tab-none", "/app/settings/billing", "plan-tab", "tab=plan&shows=none"],
  ["plan-tab-ending", "/app/settings/billing", "plan-tab", "tab=plan&shows=ending"],
  ["plan-tab-overdue", "/app/settings/billing", "plan-tab", "tab=plan&shows=overdue"],
  ["plan-tab-trial", "/app/settings/billing", "plan-tab", "tab=plan&shows=trial"],
  ["settings-notifications", "/app/settings/notifications", "settings-notifications"],
  ["settings-activity", "/app/settings/activity", "settings-activity"],
  ["settings-assistants", "/app/settings/assistants", "settings-assistants"],
  ["settings-assistants-new", "/app/settings/assistants", "settings-assistants", "variant=new"],
  ["settings-assistants-closed", "/app/settings/assistants", "settings-assistants", "variant=closed"],
  ["settings-assistants-signin", "/app/settings/assistants", "settings-assistants", "variant=signin"],
  ["settings-assistants-stopped", "/app/settings/assistants", "settings-assistants", "variant=stopped"],
  // Quality and Care from the test backend's own answers (tests/fixtures/qualityScreens.json, careScreens.json).
  ["quality-reviews", "/app/agents/quality/reviews", "quality-reviews"],
  ["quality-cases", "/app/agents/quality/cases", "quality-cases"],
  ["quality-corrections", "/app/agents/quality/corrections", "quality-corrections"],
  ["quality-standards", "/app/agents/quality/standards", "quality-standards"],
  ["quality-insights", "/app/agents/quality/insights", "quality-insights"],
  ["care-requests", "/app/agents/customer-care/requests", "care-requests"],
  ["care-follow-ups", "/app/agents/customer-care/follow-ups", "care-follow-ups"],
  // Retention (tests/fixtures/retentionScreens.json, the test backend's answers): its home, its pages, and a case open over one.
  ["retention-home", "/app/agents/retention", "retention-home"],
  ["retention-operations", "/app/agents/retention", "retention-operations", "view=operations"],
  ["retention-attention", "/app/agents/retention/needs-attention", "retention-attention"],
  ["retention-recovery", "/app/agents/retention/recovery", "retention-recovery"],
  ["retention-plans", "/app/agents/retention/continuity-renewals", "retention-plans"],
  ["retention-back", "/app/agents/retention/re-engagement", "retention-back"],
  ["retention-case", "/app/agents/retention/recovery", "retention-recovery", "case=000000000000010588retentionCases"],
  ["retention-serious", "/app/agents/retention/recovery", "retention-recovery", "case=000000000000010533retentionCases"],
  ["retention-clear", "/app/agents/retention", "retention-clear"],
  ["clients", "/app/clients", "clients"],
  ["clients-all", "/app/clients/all", "clients-all"],
  ["client-new", "/app/clients/new", "client-new"],
  // What an import's notes seem to say: everyone's, and on one client's page beside what HighLevel holds.
  ["client-notes", "/app/clients/imported-notes", "client-notes"],
  ["client-noted", "/app/clients/visual/overview", "client-profile", "part=overview&notes=1"],
  // HighLevel: still reading, then ready for agents.
  ["highlevel-reading", "/app/settings/connected-apps/highlevel", "highlevel"],
  ["highlevel-ready", "/app/settings/connected-apps/highlevel", "highlevel", "state=ready"],
  ["client-plan", "/app/clients/visual/services", "client-profile", "part=services&view=plans"],
  ["client-messages", "/app/clients/visual/conversations", "client-profile", "part=conversations"],
  ["client-money", "/app/clients/visual/billing", "client-profile", "part=billing"],
  ["client-home", "/app/clients/visual/properties/visual", "client-profile", "part=properties"],
  ["client-details", "/app/clients/visual/details", "client-profile", "part=details"],
  ["booking-forms", "/app/agents/sales/booking-forms", "booking-forms"],
  ["booking-forms-rules", "/app/agents/sales/booking-forms", "booking-forms", "panel=rules&act=booking-policies"],
  ["booking-forms-confirm-time", "/app/agents/sales/booking-forms", "booking-forms", "act=booking-confirm-time"],
  ["booking-forms-remove", "/app/agents/sales/booking-forms", "booking-forms", "act=booking-remove"],
  ["booking-forms-archived", "/app/agents/sales/booking-forms", "booking-forms", "act=booking-archived"],
  ["booking-builder", "/app/agents/sales/booking-forms/experience_1", "booking-builder"],
  ["client-profile", "/app/clients/customer_hannah/overview", "client-profile", "dock=1"],
  ["cleaner-profile", "/app/cleaners/cleaner_jo/overview", "cleaner-profile"],
  ["cleaner-paperwork", "/app/cleaners/cleaner_jo/onboarding", "cleaner-profile", "section=onboarding"],
  ["cleaner-schedule", "/app/cleaners/cleaner_jo/availability", "cleaner-profile", "section=availability"],
  ["cleaner-activity", "/app/cleaners/cleaner_jo/activity", "cleaner-profile", "section=activity"],
  ["controls", "/app/settings", "controls"],
  ["controls-dialog", "/app/settings", "controls", "dialog=1"],
  ["home-office", "/app", "home", "role=office"],
  ["site-buttons", "/", "site-buttons"],
  // A signed-in person with no company yet: the sign-in frame, in the theme they chose.
  ["company-form", "/app", "company-form"],
  ["run", "/app/agents/runs/run_1", "run"],
  ["sales-home", "/app/agents/sales", "sales-home"],
  ["sales-booking", "/app/agents/sales/internal-booking", "sales-booking"],
  ["booking-steps", "/app/agents/sales/book/visual", "booking-steps", "act=step-schedule"],
  ["booking-who", "/app/agents/sales/book/visual", "booking-steps", "act=step-customer"],
  ["booking-send", "/app/agents/sales/book/visual", "booking-steps", "act=step-review"],
  ["sales-operations", "/app/agents/sales", "sales-operations", "view=operations"],
  ["sales-customer", "/app/agents/sales/pipeline", "sales-customer", "open=opp00000001"],
  ["sales-deal", "/app/agents/sales/pipeline", "sales-deal", "open=opp00000001"],
  ["playbook-sales", "/app/agents/sales", "playbook-sales"],
  ["playbook-dispatch", "/app/agents/dispatch", "playbook-dispatch"],
  ["playbook-quality", "/app/agents/quality", "playbook-quality"],
  ["playbook-retention", "/app/agents/retention/playbook", "playbook-retention"],
  ["playbook-care", "/app/agents/customer-care/playbook", "playbook-care"],
  ["playbook-recruiter", "/app/agents/recruiter/playbook", "playbook-recruiter"],
  ["playbook-marketing", "/app/agents/marketing/playbook", "playbook-marketing"],
  ["playbook-part", "/app/agents/sales/playbook", "playbook-sales", "act=playbook-voice"],
  ["locked-upgrade", "/app/agents/retention", "locked-upgrade"],
  ["locked-upgrade-office", "/app/agents/retention", "locked-upgrade", "role=office"],
  ["locked-waitlist", "/app/agents/quality", "locked-waitlist"],
  ["locked-coming-soon", "/app/agents/prospector", "locked-coming-soon"],
  ["locked-needs-plan", "/app/agents/sales", "locked-needs-plan"],
  ["upgrade-dialog", "/app", "upgrade-dialog"],
  ["home-launch", "/app", "home-launch"],
  ["agent-home", "/app/agents/dispatch", "agent-home", "dock=1"],
  ["agent-art", "/app/settings/agents", "agent-art"],
  ["spots", "/app", "spots"],
  ["plan-compare", "/app/settings/billing", "plan-compare"],
  ["spot-places", "/app", "spot-places"],
  ["recovery", "/app/clients", "recovery"],
  ["recovery-missing", "/app/clients/x", "recovery-missing"],
  ["waitlist-joined", "/app/agents/quality", "waitlist-joined"],
  ["plan-moments", "/app/settings/billing", "plan-moments"],
  ["limit-popup", "/app/cleaners", "limit-popup"],
  ["notices-empty", "/app/clients", "notices-empty"],
  ["notices-office", "/app/clients", "notices-empty", "role=office"],
  ["notices-low", "/app/agents/recruiter", "notices-low"],
  ["read-only", "/app/agents/quality/playbook", "read-only"],
  ["staff-access", "/staff/finance", "staff-access"],
  ["plan-team", "/app/settings/billing", "plan-team"],
  ["plan-upgrade", "/app/settings/billing", "plan-upgrade"],
  ["plan-downgrade", "/app/settings/billing", "plan-downgrade"],
  ["plan-topup", "/app/settings/billing", "plan-topup"],
  // Buy AI credits, in place from Usage, at each point a purchase can be in.
  ...["plan-moves", "plan-moves-blocked", "plan-move-scheduled", "plan-move-early"].map((name) => [name, "/app/settings/billing", name, "tab=plan"]),
  ...["hosted-review", "hosted-review-no-card", "hosted-review-trial", "hosted-card-needed", "hosted-checking-card", "hosted-page-open", "hosted-funds-review"].map((name) => [name, "/app/settings/billing", name, "tab=plan"]),
  ...["hosted-back-open", "hosted-back-paid", "hosted-back-support", "hosted-back-done", "hosted-back-trial", "hosted-back-trial-starting", "hosted-back-closed", "hosted-back-declined"].map((name) => [name, "/app/settings/billing", name, "billing=returned&purchase=intent0upgrade"]),
  ...["hosted-credits", "hosted-credits-open"].map((name) => [name, "/app/settings/billing", name, "tab=usage"]),
  ["checkout-ready", "/app/settings/billing", "checkout-ready", "tab=usage"],
  ["checkout-preparing", "/app/settings/billing", "checkout-preparing", "tab=usage"],
  ["checkout-no-card", "/app/settings/billing", "checkout-no-card", "tab=usage"],
  ["checkout-processing", "/app/settings/billing", "checkout-processing", "tab=usage"],
  ["checkout-bank", "/app/settings/billing", "checkout-bank", "tab=usage"],
  ["checkout-checking", "/app/settings/billing", "checkout-checking", "tab=usage"],
  ["checkout-paid", "/app/settings/billing", "checkout-paid", "tab=usage"],
  ["checkout-done", "/app/settings/billing", "checkout-done", "tab=usage"],
  ["checkout-failed", "/app/settings/billing", "checkout-failed", "tab=usage"],
  ["checkout-form-choice", "/app/settings/billing", "checkout-form-choice", "tab=usage"],
  ["checkout-form", "/app/settings/billing", "checkout-form", "tab=usage"],
  // The Inbox (made-up records in ./inbox-fixture.ts): the list on its own, a text conversation with a draft to OK,
  // one with a failed send, an unknown number, a blocked provider, and business email.
  ["inbox-list", "/app/inbox", "inbox"],
  ["inbox-thread", "/app/inbox", "inbox", "c=conv_hannah"],
  ["inbox-failed", "/app/inbox", "inbox", "c=conv_rosa"],
  ["inbox-unknown", "/app/inbox", "inbox", "c=conv_unknown&view=all"],
  ["inbox-blocked", "/app/inbox", "inbox", "c=conv_long&view=all"],
  ["inbox-email", "/app/inbox", "inbox", "tab=email&thread=email_kim"],
  ["inbox-email-list", "/app/inbox", "inbox", "tab=email"],
  // Performance (tests/fixtures/performanceScreens.json, the Convex test backend's answers for the reference fixture):
  // November 1–30, 2026 against October 2–31, on the fixture's clock, December 18, 2026, 8:05 AM in New York.
  ["performance", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&compare=previous_period"],
  ["performance-conversion", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&compare=previous_period&metric=inquiry_conversion"],
  ["performance-retention", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&compare=previous_period&metric=client_retention"],
  ["performance-capacity", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&compare=previous_period&metric=capacity_committed"],
  ["performance-records", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&compare=previous_period&records=inquiry_conversion"],
  ["performance-setup", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&variant=setup"],
  ["performance-manager", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&role=manager"],
  ["performance-revenue", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&view=revenue"],
  ["performance-sales", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&view=sales"],
  ["performance-tab-retention", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&view=retention"],
  ["performance-operations", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&view=operations"],
  ["performance-team", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&view=team"],
  ["performance-marketing", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&view=marketing"],
  ["performance-quality", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&view=quality"],
  ["performance-agents", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&view=agents"],
  // The reference company has no agent work in November, so the busy page is drawn from invented counts.
  ["performance-agents-busy", "/app/reports", "performance", "period=custom&from=2026-11-01&to=2026-11-30&view=agents&variant=busy"],
  // Marketing, from its home to its results (tests/visual/marketing-fixture.ts; docs/marketing/03-pages.md).
  ["marketing-home", "/app/agents/marketing", "marketing-home"],
  ["marketing-empty", "/app/agents/marketing", "marketing-empty"],
  ["marketing-operations", "/app/agents/marketing", "marketing-operations", "view=operations"],
  ["marketing-campaigns", "/app/agents/marketing/campaigns", "marketing-campaigns"],
  ["marketing-offers", "/app/agents/marketing/campaigns", "marketing-campaigns", "view=offers"],
  ["marketing-new", "/app/agents/marketing/campaigns", "marketing-campaigns", "view=new"],
  ["marketing-sentence", "/app/agents/marketing/campaigns/camp00move", "marketing-review", "stage=start"],
  ["marketing-draft", "/app/agents/marketing/campaigns/camp0office", "marketing-draft"],
  ["marketing-picture", "/app/agents/marketing/campaigns/camp00move", "marketing-review", "stage=creative"],
  ["marketing-where", "/app/agents/marketing/campaigns/camp0office", "marketing-draft", "stage=channel"],
  ["marketing-review", "/app/agents/marketing/campaigns/camp00move", "marketing-review"],
  ["marketing-launch", "/app/agents/marketing/campaigns/camp0weekly", "marketing-launch"],
  ["marketing-running", "/app/agents/marketing/campaigns/camp00deep", "marketing-running"],
  ["marketing-google", "/app/agents/marketing/campaigns/camp00deep", "marketing-limit", "stage=launch"],
  ["marketing-limit", "/app/agents/marketing/campaigns/camp00deep", "marketing-limit", "stage=limit"],
  ["marketing-results", "/app/agents/marketing/results", "marketing-results"],
  ["marketing-sources", "/app/agents/marketing/results", "marketing-sources", "view=sources"],
  // Setting up Meta (tests/visual/meta-fixture.ts; docs/marketing/04-meta-ads.md).
  ["marketing-meta-start", "/app/agents/marketing/results", "marketing-meta-new", "view=connections"],
  ["marketing-meta-accounts", "/app/agents/marketing/results", "marketing-meta-working", "view=connections"],
  ["marketing-meta-lost", "/app/agents/marketing/results", "marketing-meta-lost", "view=connections"],
  ["marketing-meta-page", "/app/agents/marketing/results", "marketing-meta-new", "view=connections&meta=confirm&pending=abc&capability=leads"],
  ["marketing-meta-map", "/app/agents/marketing/results", "marketing-meta-forms", "view=forms"],
  ["marketing-meta-forms", "/app/agents/marketing/results", "marketing-meta-working", "view=forms"],
  ["marketing-meta-campaigns", "/app/agents/marketing/results", "marketing-meta-working", "view=campaigns-meta"],
  ["marketing-meta-campaign", "/app/agents/marketing/results", "marketing-meta-working", "view=campaigns-meta&campaign=camp00home"],
  ["marketing-meta-feedback", "/app/agents/marketing/results", "marketing-meta-working", "view=feedback"],
  ["marketing-studio", "/app/agents/marketing/content-creative", "marketing-studio"],
  ["marketing-compose", "/app/agents/marketing/content-creative", "marketing-studio", "view=compose"],
  ["marketing-posts", "/app/agents/marketing/content-creative", "marketing-studio", "view=plan"],
  ["marketing-month", "/app/agents/marketing/content-creative", "marketing-studio", "view=plan&act=posts-month"],
  // Prospector campaigns (tests/fixtures/prospectorScreens.json, the test backend's answers at each stage).
  ["prospector-first", "/app/agents/prospector", "prospector-first"],
  ["prospector-guide", "/app/agents/prospector/guide", "prospector-guide"],
  ["prospector-hours", "/app/agents/prospector/playbook", "prospector-hours", "part=hours"],
  ["prospector-which", "/app/agents/prospector/campaigns/c", "prospector-which", "step=which"],
  ["prospector-ask", "/app/agents/prospector/campaigns/c", "prospector-review", "step=ask"],
  ["prospector-review", "/app/agents/prospector/campaigns/c", "prospector-review", "step=when"],
  ["prospector-running", "/app/agents/prospector/campaigns/c", "prospector-running"],
  ["prospector-results", "/app/agents/prospector", "prospector-results"],
  ["prospector-overview", "/app/agents/prospector", "prospector-overview"],
  ["prospector-today", "/app/agents/prospector", "prospector-today"],
  ["prospector-new", "/app/agents/prospector/campaigns/c", "prospector-new"],
  ["prospector-compose", "/app/agents/prospector/campaigns/c", "prospector-compose"],
  ["prospector-replies", "/app/agents/prospector/campaigns/c", "prospector-replies"],
  ["prospector-calls", "/app/agents/prospector/accounts", "prospector-calls", "view=call"],
  ["prospector-nobody", "/app/agents/prospector/accounts", "prospector-nobody", "view=call"],
  ["prospector-call", "/app/agents/prospector/accounts", "prospector-call", "view=call&account=c"],
  ["prospector-call-quiet", "/app/agents/prospector/accounts", "prospector-call-quiet", "view=call&account=c"],
  ["prospector-visits", "/app/agents/prospector/accounts", "prospector-visits", "view=visit"],
  ["prospector-visits-later", "/app/agents/prospector/accounts", "prospector-visits-later", "view=visit"],
  ["prospector-door", "/app/agents/prospector/accounts", "prospector-door", "view=visit&account=c"],
  ["prospector-spotted", "/app/agents/prospector/accounts", "prospector-spotted", "view=spotted"],
  ["prospector-spotted-new", "/app/agents/prospector/accounts", "prospector-spotted-new", "view=spotted"],
  ["prospector-accounts", "/app/agents/prospector/accounts", "prospector-accounts"],
  ["prospector-account", "/app/agents/prospector/accounts", "prospector-accounts", "account=c"],
  ["prospector-conversations", "/app/agents/prospector/conversations", "prospector-conversations"],
  ["prospector-activity", "/app/agents/prospector", "prospector-today", "view=activity"],
  ["prospector-performance", "/app/agents/prospector", "prospector-today", "view=performance"],
  ["prospector-playbook", "/app/agents/prospector/playbook", "prospector-playbook"],
  ["prospector-playbook-who", "/app/agents/prospector/playbook", "prospector-playbook", "#who"],
  ["prospector-playbook-offer", "/app/agents/prospector/playbook", "prospector-playbook", "#offer"],
  ["prospector-playbook-pace", "/app/agents/prospector/playbook", "prospector-playbook", "#pace"],
  ["prospector-playbook-sources", "/app/agents/prospector/playbook", "prospector-playbook", "#sources"],
  ["prospector-setup", "/app/agents/prospector/playbook", "prospector-setup"],
  ["prospector-visit", "/c/visit/visual", "prospector-visit"],
  ["prospector-manage", "/c/visit/manage/visual", "prospector-manage"],
  // Commercial cleaning (tests/fixtures/commercialScreens.json, the test backend's answers at each step).
  ["commercial-walkthrough", "/c/assess/visual", "commercial-walkthrough"],
  ["commercial-proposal", "/app/agents/sales/book/visual", "commercial-proposal"],
  // The bid task by task, started from the walkthrough's counts, with the speeds still to enter.
  ["commercial-price", "/app/agents/sales/book/visual", "commercial-proposal", "act=step-pricing"],
  ["commercial-scope", "/app/agents/sales/book/visual", "commercial-proposal", "act=step-plan"],
  ["commercial-tasks", "/app/agents/sales/book/visual", "commercial-proposal", "act=bid-tasks"],
  ["commercial-launch", "/app/agents/sales/book/visual", "commercial-launch"],
  ["commercial-client", "/c/proposal/visual", "commercial-client"],
  ["commercial-contract", "/app/agents/sales/setups/visual", "commercial-contract"],
  // A contract with a fixed fee (tests/fixtures/contractScreens.json).
  ["commercial-money", "/app/agents/sales/setups/visual", "commercial-money"],
  ["commercial-report", "/app/agents/sales/setups/visual", "commercial-money", "act=client-report"],
  ["commercial-contracts", "/app/clients/contracts", "commercial-contracts"],
  // Branches and Supervisors, not released (tests/fixtures/branchScreens.json).
  ["branch-settings", "/app/settings/people", "branch-settings", "act=show-branches"],
  ["branch-access", "/app/settings/people", "branch-settings", "act=branch-access"],
  ["branch-client", "/app/clients/visual", "branch-client"],
  ["branch-supervisor", "/app/buildings", "branch-supervisor"],
  ["branch-supervisor-site", "/app/clients/visual/properties/visual", "branch-supervisor-site"],
  // Expand's commercial screens, not released (tests/fixtures/expandScreens.json).
  ["expand-supplies", "/app/clients/supplies", "expand-supplies"],
  ["expand-ask", "/app/clients/supplies", "expand-supplies", "act=ask-work-order"],
  ["expand-site", "/app/clients/visual/properties/visual", "expand-site", "part=access&act=show-supplies"],
  ["expand-portal-access", "/app/clients/visual", "expand-portal-access", "act=portal-access"],
  ["expand-commitments", "/app/agents/sales/setups/visual", "expand-commitments", "act=show-commitments"],
  ["expand-times", "/app/agents/sales/setups/visual", "expand-commitments", "act=edit-commitments"],
  ["expand-portfolio", "/app/clients/portfolio", "expand-portfolio"],
  ["expand-portal", "/c/facility/visual", "expand-portal"],
  // Buildings (tests/fixtures/buildingScreens.json).
  ["buildings", "/app/buildings", "buildings"],
  ["buildings-several", "/app/buildings", "buildings", "at=several"],
  ["buildings-covered", "/app/buildings", "buildings", "at=covered"],
  ["buildings-none", "/app/buildings", "buildings", "at=none"],
  ["buildings-locked", "/app/buildings", "buildings", "at=locked"],
  ["buildings-list", "/app/buildings", "buildings", "view=list"],
  ["buildings-days", "/app/buildings", "buildings", "view=week"],
  ["buildings-contracts", "/app/clients/contracts", "buildings-contracts", "rows=1"],
  ["building-home", "/app/clients/visual/properties/visual", "building"],
  ["building-waiting", "/app/clients/visual/properties/visual", "building", "at=waiting"],
  ["building-nobody", "/app/clients/visual/properties/visual", "building", "at=nobody"],
  ["building-tonight", "/app/clients/visual/properties/visual", "building", "at=tonight"],
  ["building-shifts", "/app/clients/visual/properties/visual", "building", "part=shifts"],
  ["building-crew", "/app/clients/visual/properties/visual", "building", "part=crew"],
  ["building-tasks", "/app/clients/visual/properties/visual", "building", "part=work&change=1"],
  ["building-getting-in", "/app/clients/visual/properties/visual", "building", "part=access"],
  ["building-checks", "/app/clients/visual/properties/visual", "building", "part=checks&due=1"],
  ["building-contract", "/app/clients/visual/properties/visual", "building", "part=contract"],
  ["building-people", "/app/clients/visual/properties/visual", "building", "part=client"],
  ["building-details", "/app/clients/visual/properties/visual", "building", "part=details"],
  ["building-history", "/app/clients/visual/properties/visual", "building", "part=history"],
  ["building-locked", "/app/clients/visual/properties/visual", "building", "at=locked"],
  // Services: the front page, one service with each page and window, and the pages for all of them (tests/fixtures/serviceScreens.json).
  ["services", SERVICES, "services"],
  ["services-several", SERVICES, "services", "at=several"],
  ["services-clear", SERVICES, "services", "at=clear"],
  ["services-writing", SERVICES, "services", "at=writing"],
  ["services-first", SERVICES, "services", "at=first"],
  ["services-manager", SERVICES, "services", "role=manager"],
  ["services-office", SERVICES, "services", "role=office"],
  ["services-stopped", SERVICES, "services", "view=stopped"],
  ["service", `${SERVICES}/${serviceIds.std}`, "services"],
  ["service-changing", `${SERVICES}/${serviceIds.std}`, "services", "at=changing"],
  ["service-unsure", `${SERVICES}/${serviceIds.std}`, "services", "concern=1"],
  ["service-new", `${SERVICES}/${serviceIds.windows}`, "services"],
  ["service-stopped", `${SERVICES}/${serviceIds.gutter}`, "services"],
  ["service-manager", `${SERVICES}/${serviceIds.std}`, "services", "role=manager"],
  ["service-office", `${SERVICES}/${serviceIds.std}`, "services", "role=office"],
  ["service-price", `${SERVICES}/${serviceIds.std}`, "services", "at=changing&part=price"],
  ["service-when", `${SERVICES}/${serviceIds.std}`, "services", "at=changing&part=when"],
  ["service-included", `${SERVICES}/${serviceIds.std}`, "services", "at=changing&part=included"],
  ["service-extras", `${SERVICES}/${serviceIds.std}`, "services", "at=changing&part=extras"],
  ["service-team", `${SERVICES}/${serviceIds.std}`, "services", "at=changing&part=team"],
  ["service-booking", `${SERVICES}/${serviceIds.std}`, "services", "at=changing&part=booking"],
  ["service-guests", `${SERVICES}/${serviceIds.turnover}`, "services", "part=guests"],
  ["service-own", `${SERVICES}/${serviceIds.std}`, "services", "part=own"],
  ["service-costs", `${SERVICES}/${serviceIds.std}`, "services", "part=costs"],
  ["service-history", `${SERVICES}/${serviceIds.std}`, "services", "part=history"],
  ["service-finish", `${SERVICES}/${serviceIds.windows}`, "services", "part=finish"],
  ["service-side-check", `${SERVICES}/${serviceIds.std}`, "services", "at=changing&open=review"],
  ["service-side-selestial", `${SERVICES}/${serviceIds.deep}`, "services", "open=assistant"],
  ["service-side-method", `${SERVICES}/${serviceIds.std}`, "services", "at=changing&part=price&open=method"],
  ["service-side-back", `${SERVICES}/${serviceIds.std}`, "services", "open=back"],
  ["service-side-stop", `${SERVICES}/${serviceIds.std}`, "services", "at=clear&open=stop"],
  ["service-side-words", `${SERVICES}/${serviceIds.std}`, "services", "at=changing&open=words"],
  ["service-side-customers", `${SERVICES}/${serviceIds.std}`, "services", "open=customers"],
  ["service-side-own", `${SERVICES}/${serviceIds.std}`, "services", "part=own&open=own"],
  ["services-new", `${SERVICES}/new`, "services"],
  ["services-ready", `${SERVICES}/new`, "services", "mode=template"],
  ["services-empty", `${SERVICES}/new`, "services", "mode=blank"],
  ["services-bring", `${SERVICES}/new`, "services", "mode=import"],
  ["services-sorting", `${SERVICES}/imports/${serviceIds.importId}`, "services", "at=import-working"],
  ["services-found", `${SERVICES}/imports/${serviceIds.importId}`, "services", "at=import-ready"],
  ["services-review", `${SERVICES}/review`, "services", "at=several"],
  ["services-try", `${SERVICES}/studio`, "services"],
  ["services-market", `${SERVICES}/research`, "services"],
  ["services-market-one", `${SERVICES}/research/${serviceIds.briefId}`, "services"],
  ["services-costs", `${SERVICES}/setup`, "services"],
  ["services-costs-first", `${SERVICES}/setup`, "services", "costs=none"],
  ["services-changes", `${SERVICES}/changes`, "services"],
  // Agreements: the front page, one agreement in every place it can be, and everything around it (tests/fixtures/agreementScreens.json).
  ["agreements", "/app/agreements", "agreements"],
  ["agreements-office", "/app/agreements", "agreements", "role=office"],
  ["agreements-clear", "/app/agreements", "agreements", "agreements=clear"],
  ["agreements-none", "/app/agreements", "agreements", "agreements=none"],
  ["agreements-list", "/app/agreements/all", "agreements-list"],
  ["agreements-list-narrow", "/app/agreements/all", "agreements-list", "act=agreement-narrow"],
  ["agreements-archive", "/app/agreements/archive", "agreements-list", "preset=archive"],
  ["agreements-new", "/app/agreements/new", "agreements-new"],
  ["agreements-new-kind", "/app/agreements/new", "agreements-new", "act=agreement-kind"],
  ["agreements-new-kinds", "/app/agreements/new", "agreements-new", "act=agreement-kinds"],
  ["agreements-upload", "/app/agreements/new", "agreements-new", "mode=upload"],
  ["agreements-upload-filed", "/app/agreements/new", "agreements-new", "mode=upload&file=ready&act=agreement-file"],
  ["agreement-priya", "/app/agreements/visual", "agreements-one", "who=priya"],
  ["agreement-lakeview", "/app/agreements/visual", "agreements-one", "who=lakeview"],
  ["agreement-approved", "/app/agreements/visual", "agreements-one", "who=approved"],
  ["agreement-hannah", "/app/agreements/visual", "agreements-one", "who=hannah"],
  ["agreement-theo", "/app/agreements/visual", "agreements-one", "who=theo"],
  ["agreement-marcus", "/app/agreements/visual", "agreements-one", "who=marcus"],
  ["agreement-grace", "/app/agreements/visual", "agreements-one", "who=grace"],
  ["agreement-jo", "/app/agreements/visual", "agreements-one", "who=jo"],
  ["agreement-acme", "/app/agreements/visual", "agreements-one", "who=acme"],
  ["agreement-yourturn", "/app/agreements/visual", "agreements-one", "who=yourTurn"],
  ["agreement-takenback", "/app/agreements/visual", "agreements-one", "who=takenBack"],
  ["agreement-declined", "/app/agreements/visual", "agreements-one", "who=declined"],
  ["agreement-expired", "/app/agreements/visual", "agreements-one", "who=expired"],
  ["agreement-ended", "/app/agreements/visual", "agreements-one", "who=ended"],
  ["agreement-endssoon", "/app/agreements/visual", "agreements-one", "who=endsSoon"],
  ["agreement-office-theo", "/app/agreements/visual", "agreements-one", "who=theo&role=office"],
  ["agreement-office-lakeview", "/app/agreements/visual", "agreements-one", "who=lakeview&role=office"],
  ["agreement-side-answers", "/app/agreements/visual", "agreements-one", "who=priya&act=agreement-answers"],
  ["agreement-side-records", "/app/agreements/visual", "agreements-one", "who=priya&act=agreement-records"],
  ["agreement-side-look", "/app/agreements/visual", "agreements-one", "who=priya&act=agreement-look"],
  ["agreement-side-who", "/app/agreements/visual", "agreements-one", "who=priya&act=agreement-who"],
  ["agreement-side-dates", "/app/agreements/visual", "agreements-one", "who=priya&act=agreement-dates"],
  ["agreement-side-notes", "/app/agreements/visual", "agreements-one", "who=priya&act=agreement-notes"],
  ["agreement-side-more", "/app/agreements/visual", "agreements-one", "who=priya&act=agreement-more"],
  ["agreement-side-words", "/app/agreements/visual", "agreements-one", "who=priya&act=agreement-words"],
  ["agreement-side-copy", "/app/agreements/visual", "agreements-one", "who=marcus&act=agreement-copy"],
  ["agreement-side-end", "/app/agreements/visual", "agreements-one", "who=grace&act=agreement-end"],
  ["agreement-side-back", "/app/agreements/visual", "agreements-one", "who=hannah&act=agreement-back"],
  ["agreement-history", "/app/agreements/visual", "agreements-one", "who=hannah&view=history"],
  ["agreement-earlier", "/app/agreements/visual", "agreements-one", "who=hannah&version=1"],
  ["agreements-templates", "/app/agreements/templates", "agreements-templates"],
  ["agreements-templates-shelf", "/app/agreements/templates", "agreements-templates", "act=agreement-shelf"],
  ["agreements-template", "/app/agreements/templates/visual", "agreements-template"],
  ["agreements-template-draft", "/app/agreements/templates/visual", "agreements-template", "which=evenings"],
  ["agreements-template-edit", "/app/agreements/templates/visual", "agreements-template", "act=agreement-part"],
  ["agreements-client", "/app/clients/visual", "agreements-client"],
  ["agreement-sign", "/c/sign/visual", "agreement-sign"],
  ["agreement-sign-signed", "/c/sign/visual", "agreement-sign", "sign=signed"],
  ["agreement-sign-expired", "/c/sign/visual", "agreement-sign", "sign=expired"],
].filter(([name]) => !only.length || only.some((pick) => name.startsWith(pick)));
// The usual run: the sizes operators use. VISUAL_SIZES=all adds the design system's twelve-viewport sweep (phones,
// tablets, laptops and a wide desk), each checked for overflow and control alignment like the usual five.
const SIZES = process.env.VISUAL_SIZES === "all" ? [
  ["2560", { width: 2560, height: 1440 }],
  ["1920", { width: 1920, height: 1080 }],
  ["1440", { width: 1440, height: 900 }],
  ["1366", { width: 1366, height: 768 }],
  ["1280", { width: 1280, height: 800 }],
  ["1024", { width: 1024, height: 768 }],
  ["834", { width: 834, height: 1194 }],
  ["768", { width: 768, height: 1024 }],
  ["430", { width: 430, height: 932 }],
  ["390", { width: 390, height: 844 }],
  ["360", { width: 360, height: 780 }],
  ["320", { width: 320, height: 640 }],
] : process.env.VISUAL_SIZES === "review" ? [
  // The two sizes a design review compares, for a quick look between changes.
  ["1440", { width: 1440, height: 900 }],
  ["390", { width: 390, height: 844 }],
] : process.env.VISUAL_SIZES === "320" ? [
  // The narrowest phone, on its own.
  ["320", { width: 320, height: 640 }],
] : process.env.VISUAL_SIZES === "1440" ? [
  ["1440", { width: 1440, height: 900 }],
] : [
  ["1440", { width: 1440, height: 900 }],
  ["1366", { width: 1366, height: 768 }],
  ["1024", { width: 1024, height: 768 }],
  ["390", { width: 390, height: 844 }],
  ["320", { width: 320, height: 640 }],
];
const THEMES = process.env.VISUAL_THEME ? [process.env.VISUAL_THEME] : ["light", "dark"];
const PERFORMANCE_SIZES = [
  ["1440", { width: 1440, height: 900 }],
  ["1280", { width: 1280, height: 800 }],
  ["1024", { width: 1024, height: 768 }],
  ["768", { width: 768, height: 1024 }],
  ["390", { width: 390, height: 844 }],
  ["320", { width: 320, height: 640 }],
];

/** Text and edge measurements of the elements that set the impression of a page. */
const MEASURE = {
  pageTitle: "main h1",
  sectionHeading: "main h2",
  navItem: "nav[aria-label='Main'] a",
  navActive: "nav[aria-label='Main'] [aria-current='page']",
  body: "main p",
  small: "main .text-xs",
  input: "[data-slot='input-control']",
  button: "main [data-slot='button']",
};

/** What a person does before the picture is taken (`act=` on a screen). */
/** Opens one step of a booking or a proposal, as its link does. */
const step = (id) => async (page) => {
  await page.evaluate((hash) => (window.location.hash = hash), id);
  await page.locator(`section#${id}:not([hidden])`).waitFor();
  await page.waitForTimeout(300);
};
/** Presses what opens at the side, and waits past its opening. */
const pressed = async (page, name) => {
  await page.getByRole("button", { name, exact: typeof name === "string" }).first().click();
  await page.getByRole("dialog").waitFor();
  await page.waitForTimeout(500);
};
const ACTS = {
  "calendar-whole": async (page) => {
    // Only a wide window has it: a phone's Calendar is a page.
    const expand = page.getByRole("button", { name: "Expand", exact: true });
    if (await expand.isVisible()) await expand.click();
    await page.waitForTimeout(200);
  },
  "agreement-narrow": async (page) => pressed(page, "Filters"),
  "agreement-kind": async (page) => page.getByRole("button", { name: /^Priya Shah/ }).click(),
  "agreement-kinds": async (page) => {
    await page.getByRole("button", { name: /^Priya Shah/ }).click();
    await pressed(page, /^Something else/);
  },
  // A file chosen from the computer; what the server says about it comes from the fixture.
  "agreement-file": async (page) => {
    await page.route("**/upload-here", (route) => route.fulfill({ json: { storageId: "kg0000visual" } }));
    await page.getByLabel("Choose a file").setInputFiles({ name: "signed-agreement.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") });
    await page.getByRole("heading", { name: "What is this?" }).waitFor();
  },
  "agreement-answers": async (page) => pressed(page, /^Answers/),
  "agreement-records": async (page) => pressed(page, /from your records$/),
  "agreement-look": async (page) => pressed(page, /worth a second look$/),
  "agreement-who": async (page) => pressed(page, "Who signs"),
  "agreement-dates": async (page) => pressed(page, "Dates"),
  "agreement-notes": async (page) => pressed(page, /^Notes/),
  "agreement-more": async (page) => pressed(page, "More"),
  "agreement-words": async (page) => page.getByText("Every word", { exact: true }).first().click(),
  "agreement-copy": async (page) => pressed(page, /^Get the signed copy/),
  "agreement-end": async (page) => pressed(page, /^End it/),
  "agreement-back": async (page) => pressed(page, "Take it back"),
  "agreement-shelf": async (page) => pressed(page, /^Homes/),
  "agreement-part": async (page) => {
    if (await page.getByRole("button", { name: /^4\s*Schedule/ }).isVisible()) await page.getByRole("button", { name: /^4\s*Schedule/ }).click();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByLabel("Its heading").fill("When we come");
  },
  "booking-remove": async (page) => {
    await page.getByRole("button", { name: "More for Offices" }).click();
    await page.getByRole("menuitem", { name: "Remove draft" }).click();
    await page.getByRole("alertdialog").waitFor();
    // Past its opening fade, so the picture is of the dialog and not of both.
    await page.waitForTimeout(600);
  },
  "booking-policies": async (page) => page.getByRole("heading", { name: "Payment policies" }).evaluate((el) => el.scrollIntoView({ block: "center" })),
  "booking-confirm-time": async (page) => {
    await page.getByRole("button", { name: "Confirm time" }).click();
    await page.getByRole("dialog").getByLabel("Start time").fill("13:30");
    await page.getByText("Agree this with the customer first").waitFor();
    await page.waitForTimeout(600);
  },
  "booking-archived": async (page) => {
    await page.getByRole("button", { name: /Archived forms/ }).click();
    await page.getByRole("button", { name: "Restore Spring special" }).scrollIntoViewIfNeeded();
  },
  "show-branches": async (page) => page.getByText("Who works with what").scrollIntoViewIfNeeded(),
  "branch-access": async (page) => {
    await page.getByRole("button", { name: "Change what Morgan works with" }).click();
    await page.getByRole("dialog").waitFor();
    await page.waitForTimeout(600);
  },
  "ask-work-order": async (page) => {
    await page.getByRole("button", { name: "Ask for something" }).first().click();
    await page.getByRole("dialog").waitFor();
    // Past its opening fade, so the picture is of the dialog and not of both.
    await page.waitForTimeout(600);
  },
  "show-supplies": async (page) => page.getByRole("region", { name: "Supplies" }).scrollIntoViewIfNeeded(),
  "portal-access": async (page) => {
    await page.getByRole("button", { name: "Give access" }).click();
    await page.getByRole("dialog").waitFor();
    // Past its opening fade, so the picture is of the dialog and not of both.
    await page.waitForTimeout(600);
  },
  "show-commitments": async (page) => page.getByText("Response and resolution times").scrollIntoViewIfNeeded(),
  "edit-commitments": async (page) => {
    await page.getByRole("button", { name: "Change the times" }).click();
    await page.getByText("Hours the contract counts").scrollIntoViewIfNeeded();
  },
  "client-report": async (page) => {
    await page.getByRole("button", { name: "Prepare a report" }).click();
    await page.getByText("Service report for April 2027").waitFor();
  },
  inspect: async (page) => {
    await page.getByRole("button", { name: /^(Inspect the visit|Continue)/ }).first().click();
    await page.getByRole("button", { name: "Issue" }).nth(1).click();
    await page.getByText("Who puts the issue right").waitFor();
    await page.waitForTimeout(400);
  },
  "step-schedule": step("schedule"),
  "step-customer": step("customer"),
  "step-review": step("review"),
  "step-pricing": step("pricing"),
  "step-plan": step("plan"),
  "playbook-voice": async (page) => {
    await page.getByRole("tab", { name: /^Pricing & booking/ }).click();
    await page.waitForTimeout(150);
  },
  "bid-tasks": async (page) => {
    await step("pricing")(page);
    const bid = page.getByRole("region", { name: "Bid" });
    await bid.getByRole("button", { name: /^Labor/ }).click();
    await bid.getByText("Task by task").click();
    await bid.getByRole("button", { name: /from the walkthrough and scope/ }).click();
    await bid.getByText("enter how much one person cleans in an hour").waitFor();
    if (await bid.getByRole("radiogroup", { name: "Price to use" }).count()) throw new Error("A bid with an unknown speed showed a price.");
    if (await bid.getByRole("button", { name: "Put it on the proposal" }).isEnabled()) throw new Error("A bid with an unknown speed could be used.");
  },
  today: async (page) => {
    await page.getByRole("tab", { name: "Today" }).click();
    await page.waitForTimeout(150);
  },
  person: async (page) => {
    await page.getByRole("button", { name: /^Jo Park/ }).locator("visible=true").first().click();
    await page.getByRole("dialog", { name: "Jo Park" }).getByText("Overlaps another visit").first().waitFor();
    await page.waitForTimeout(350);
  },
  palette: async (page) => {
    await page.click("[data-palette-button]");
    await page.waitForSelector("[data-command-palette] input");
    await page.waitForTimeout(350);
  },
  ask: async (page) => {
    await page.locator("[data-chat-composer] textarea").fill("Cover Thursday and find me two more cleaners");
    await page.waitForTimeout(150);
    await page.clock.runFor(1200);
  },
  "posts-month": async (page) => {
    await page.getByRole("tab", { name: "Month", exact: true }).click();
    await page.getByRole("button", { name: /^Thu, Dec 17/ }).click();
    await page.waitForTimeout(150);
  },
  "palette-typed": async (page) => {
    await ACTS.palette(page);
    await page.keyboard.type("dan");
    await page.clock.runFor(400);
    await page.waitForSelector('[data-palette-row^="client:"]');
  },
  "palette-free": async (page) => {
    await ACTS.palette(page);
    await page.keyboard.type("find available cleaners tomorrow");
    await page.clock.runFor(400);
    await page.waitForSelector('[data-palette-row="free"]');
  },
};

const { NOW } = { NOW: Date.UTC(2026, 11, 14, 15, 0) };
// Performance's fixture has its own clock: Friday, December 18, 2026, 8:05 AM in New York (./performance-fixture.ts).
const PERFORMANCE_NOW = Date.UTC(2026, 11, 18, 13, 5);
// Prospector's fixture keeps the test backend's clock: Monday, March 1, 2027, 10:00 AM in Austin.
const LIVE_NOW = JSON.parse(readFileSync(path.join(root, "tests/fixtures/fieldScreens.json"), "utf8")).now;
const BRANCH_NOW = JSON.parse(readFileSync(path.join(root, "tests/fixtures/branchScreens.json"), "utf8")).recordedAt;
const EXPAND_NOW = JSON.parse(readFileSync(path.join(root, "tests/fixtures/expandScreens.json"), "utf8")).recordedAt;
// Retention's fixture keeps the test backend's clock too (convex/retentionScreens.test.ts).
const RETENTION_NOW = JSON.parse(readFileSync(path.join(root, "tests/fixtures/retentionScreens.json"), "utf8")).now;
const PROSPECTOR_NOW = JSON.parse(readFileSync(path.join(root, "tests/fixtures/prospectorScreens.json"), "utf8")).recordedAt;
// PERFORMANCE_SIZES=all: the dashboard's own sweep (1440, 1280, 1024, 768, 390, 320), both themes at every size.
const PERFORMANCE_SWEEP = process.env.PERFORMANCE_SIZES === "all";
const failures = [];
const metrics = {};
// VISUAL_CONTRAST=1: also measures every piece of text against what is behind it (./contrast-audit.mjs).
const contrast = process.env.VISUAL_CONTRAST === "1" ? {} : null;
const { audit } = await import("./contrast-audit.mjs");
// Each picture has a browser context of its own, so a few can be taken at once (VISUAL_WORKERS, three by default).
const captures = SCREENS.flatMap(([name, address, screen, extra]) =>
  THEMES.flatMap((theme) =>
    (screen === "performance" && PERFORMANCE_SWEEP ? PERFORMANCE_SIZES : SIZES)
      .filter(([size]) => !(theme === "dark" && (size === "1024" || size === "320") && !(screen === "performance" && PERFORMANCE_SWEEP)))
      .map(([size, viewport]) => ({ name, address, screen, extra, theme, size, viewport })),
  ),
);
async function capture({ name, address, screen, extra, theme, size, viewport }) {
  // The Inbox's records are in the company's own time zone (Chicago), as an operator there sees them.
  const context = await browser.newContext({ viewport, deviceScaleFactor: Number(process.env.VISUAL_SCALE) || 1, ...(screen === "inbox" || screen === "services" || screen.startsWith("prospector") || screen.startsWith("commercial") ? { timezoneId: "America/Chicago" } : screen === "performance" ? { timezoneId: "America/New_York" } : {}) });
  await context.clock.install({ time: screen === "live-jobs" ? LIVE_NOW : screen === "services" ? SERVICES_NOW : screen.startsWith("retention-") ? RETENTION_NOW : screen === "performance" ? PERFORMANCE_NOW : screen.startsWith("branch") && !screen.startsWith("branch-supervisor") ? BRANCH_NOW : screen.startsWith("expand") ? EXPAND_NOW : screen.startsWith("prospector") || screen.startsWith("commercial") ? PROSPECTOR_NOW : NOW });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => {
    if (message.type() === "error" && !/Failed to load resource/.test(message.text())) errors.push(message.text());
  });
  const url = new URL(`${base}${address}`);
  url.searchParams.set("screen", screen);
  if (theme === "dark") url.searchParams.set("theme", "dark");
  // "a=b#part" opens a part of the page as its own address would.
  const [pairs, part] = (extra ?? "").split("#");
  if (part) url.hash = part;
  for (const pair of pairs.split("&").filter(Boolean)) url.searchParams.set(...pair.split("="));
  const act = url.searchParams.get("act");
  url.searchParams.delete("act");
  await page.goto(url.href, { waitUntil: "networkidle" });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(250);
  if (act) await ACTS[act](page).catch((error) => errors.push(`${act}: ${String(error).split("\n")[0]}`));
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  if (wide > 1) {
    // Name the narrowest-nested elements that reach past the screen, so the failure says where to look.
    const culprits = await page.evaluate(() => {
      const out = [];
      for (const node of document.querySelectorAll("body *")) {
        const box = node.getBoundingClientRect();
        if (box.width === 0 || box.right <= window.innerWidth + 1) continue;
        if ([...node.children].some((child) => child.getBoundingClientRect().right > window.innerWidth + 1)) continue;
        let clipped = false;
        for (let up = node.parentElement; up && up !== document.body; up = up.parentElement) {
          if (getComputedStyle(up).overflowX !== "visible" && up.getBoundingClientRect().right <= window.innerWidth + 1) {
            clipped = true;
            break;
          }
        }
        if (clipped) continue;
        const label = node.getAttribute("aria-label") || (node.textContent || "").trim().slice(0, 40);
        out.push(`${node.tagName.toLowerCase()}${node.className && typeof node.className === "string" ? "." + node.className.split(/\s+/).slice(0, 3).join(".") : ""} "${label}" (right ${Math.round(box.right)})`);
        if (out.length >= 3) break;
      }
      return out;
    });
    errors.push(`${wide}px wider than the screen${culprits.length ? `: ${culprits.join("; ")}` : ""}`);
  }
  if (screen === "read-only") {
    // Earlier records of a locked agent: every control inside the read-only view is disabled, so nothing can start work.
    const live = await page.evaluate(() => {
      const view = document.querySelector("[data-read-only-records]");
      if (!view) return ["no read-only view"];
      return [...view.querySelectorAll("button, input, select, textarea, [role='combobox'], [role='switch'], [role='checkbox']")]
        .filter((element) => !element.matches(":disabled, [role='checkbox'], [role='switch']") && element.getAttribute("aria-disabled") !== "true" && !element.hasAttribute("data-disabled"))
        .map((element) => element.outerHTML.slice(0, 200));
    });
    // Reading stays open: a door and a step still show what is behind them.
    const step = page.locator("[data-read-only-records] ol [role='button']").first();
    if (await step.count()) {
      await step.click();
      if ((await step.getAttribute("aria-expanded")) !== "true") errors.push("a step in the read-only view can't be read");
      await step.click();
    } else errors.push("the read-only view has no step to read");
    if (live.length) errors.push(`read-only view has ${live.length} live control(s): ${live.slice(0, 5).join(", ")}`);
    // Controls drawn as ARIA widgets aren't disabled by the fieldset: a click on one must change nothing.
    const widget = page.locator("[data-read-only-records] [role='checkbox'], [data-read-only-records] [role='switch']").first();
    if (await widget.count()) {
      const before = await widget.getAttribute("aria-checked");
      await widget.evaluate((element) => element.click());
      if ((await widget.getAttribute("aria-checked")) !== before) errors.push("a checkbox in the read-only view changed when clicked");
    }
  }
  if (screen === "controls" && !extra) {
    const rows = await page.evaluate(() =>
      [...document.querySelectorAll("[data-row]")].map((row) => ({
        row: row.getAttribute("data-row"),
        heights: [...row.children].map((child) => Math.round(child.getBoundingClientRect().height)).filter((height) => height > 4),
      })),
    );
    for (const { row, heights } of rows) if (new Set(heights).size > 1) errors.push(`${row} control row heights differ: ${heights.join(", ")}`);
    metrics[`${name}-${theme}-${size}-rows`] = rows;
  }
  if (size === "1440" || size === "390") {
    metrics[`${name}-${theme}-${size}`] = await page.evaluate((measure) => {
      const result = {};
      for (const [key, selector] of Object.entries(measure)) {
        const element = document.querySelector(selector);
        if (!element) continue;
        const style = getComputedStyle(element);
        result[key] = { size: style.fontSize, line: style.lineHeight, weight: style.fontWeight, color: style.color, tracking: style.letterSpacing, border: style.borderTopColor, height: Math.round(element.getBoundingClientRect().height) };
      }
      return result;
    }, MEASURE);
  }
  const file = `${name}-${theme}-${size}.png`;
  if (contrast) contrast[`${name}-${theme}-${size}`] = await audit(page);
  await page.screenshot({ path: path.join(shots, file), fullPage: size !== "1366" && !act });
  if (size === "1366" && !act) await page.screenshot({ path: path.join(shots, `${name}-${theme}-${size}-full.png`), fullPage: true });
  if (errors.length) failures.push(`${name} (${theme}, ${size}):\n  ${errors.join("\n  ")}`);
  else console.log(`ok   ${name} (${theme}, ${size})`);
  await context.close();
}
await Promise.all(
  Array.from({ length: Math.max(1, Number(process.env.VISUAL_WORKERS) || 3) }, async () => {
    for (let next = captures.shift(); next; next = captures.shift()) await capture(next);
  }),
);
// Performance's interactions (./performance-checks.mjs): keyboard, touch, reduced motion, 200% zoom, Customize, print.
if (only.includes("performance-checks")) {
  const { run } = await import("./performance-checks.mjs");
  await run({ browser, base, shots, failures, now: PERFORMANCE_NOW });
}
// The Inbox's interactions (./inbox-checks.mjs): only when asked for by name, `inbox-checks`.
if (only.includes("inbox-checks")) {
  const { run } = await import("./inbox-checks.mjs");
  await run({ browser, base, shots, failures });
}

// Live updates (Stage 4): Home open, then the record changes. A Sales → Dispatch handoff arrives and the first
// decision is decided. The new line must step in with its handoff, and the decision must leave the queue; nothing
// may animate on first draw. Then the same with reduced motion: the change shows, with no movement.
if (!only.length || only.includes("live")) {
  for (const reducedMotion of ["no-preference", "reduce"]) {
    const name = `live ${reducedMotion === "reduce" ? "(reduced motion)" : ""}`.trim();
    const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1, reducedMotion });
    const page = await context.newPage();
    const errors = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    await page.goto(`${base}/app?screen=home`, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(300);
    const before = await page.evaluate(() => ({ arrived: document.querySelectorAll("[data-arrived]").length, decisions: document.querySelectorAll("#decisions [data-slot], #decisions article, #decisions h3").length }));
    if (before.arrived) errors.push(`${before.arrived} rows animated on first draw`);
    await page.evaluate(() => {
      const w = window;
      const answers = w.__answers;
      const events = answers["details:activity"];
      answers["details:activity"] = [{ ...events[0], id: "event_live", at: Date.now(), type: "opportunity.booked", text: "booked Dana Lee and handed the visit to Dispatch.", actor: { kind: "agent", label: "Sales", agent: "sales" }, ref: null }, ...events];
      answers["overview:decisions"] = answers["overview:decisions"].slice(1);
      w.__notify();
    });
    await page.waitForTimeout(60);
    if (shots) await page.screenshot({ path: path.join(shots, `${name.replace(/[^a-z]+/g, "-")}-during.png`) });
    await page.waitForTimeout(700);
    const after = await page.evaluate(() => ({
      arrived: [...document.querySelectorAll("[data-arrived]")].map((row) => row.getAttribute("data-highlight")),
      handoff: document.querySelector('[data-highlight="event_live"] [data-handoff]')?.getAttribute("data-handoff") ?? null,
      words: document.querySelector('[data-highlight="event_live"] [data-handoff] .sr-only')?.textContent ?? null,
      opacity: getComputedStyle(document.querySelector('[data-highlight="event_live"]')).opacity,
    }));
    if (!after.arrived.includes("event_live")) errors.push("the new event did not arrive as new");
    if (after.handoff !== "sales>dispatch") errors.push(`handoff chip: ${after.handoff}`);
    if (after.words !== "From Sales to Dispatch") errors.push(`handoff words: ${after.words}`);
    if (after.opacity !== "1") errors.push(`the new row settled at opacity ${after.opacity}`);
    if (shots) await page.screenshot({ path: path.join(shots, `${name.replace(/[^a-z]+/g, "-")}-after.png`) });
    if (errors.length) failures.push(`${name}: ${errors.join("; ")}`);
    console.log(`${errors.length ? "FAIL" : "ok  "} ${name}`);
    await context.close();
  }
}

// A run followed live: a step is recorded and the run stops to wait for a decision. The step steps onto the
// timeline, the badge changes in place, the "working" tail becomes the Approvals link, and the change is said once.
if (!only.length || only.includes("live")) {
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(`${base}/app/agents/runs/run_1?screen=run`, { waitUntil: "networkidle" });
  await page.waitForTimeout(300);
  if (await page.locator("[data-arrived]").count()) errors.push("steps animated on first draw");
  if ((await page.locator("[data-run-tail]").getAttribute("data-run-tail")) !== "running") errors.push("no working tail while running");
  if (await page.locator("[data-run-outcome]").count()) errors.push("an outcome was said on first draw");
  await page.evaluate(() => {
    const run = window.__answers["agentRuntime:run"];
    window.__answers["agentRuntime:run"] = { ...run, status: "waiting_approval", turns: 2, steps: [...run.steps, window.__nextRunStep] };
    window.__notify();
  });
  await page.waitForTimeout(80);
  if (shots) await page.screenshot({ path: path.join(shots, "live-run-during.png") });
  await page.waitForTimeout(600);
  const after = await page.evaluate(() => ({
    arrived: [...document.querySelectorAll("[data-arrived]")].map((row) => row.getAttribute("data-step")),
    tail: document.querySelector("[data-run-tail]")?.getAttribute("data-run-tail") ?? null,
    outcome: document.querySelector("[data-run-outcome]")?.textContent ?? null,
    badge: document.querySelector("h1")?.textContent ?? "",
  }));
  if (after.arrived.join() !== "2") errors.push(`arrived steps: ${after.arrived.join()}`);
  if (after.tail !== "waiting_approval") errors.push(`tail: ${after.tail}`);
  if (!/waiting for your decision/i.test(after.outcome ?? "")) errors.push(`outcome: ${after.outcome}`);
  if (!/Waiting for you/.test(after.badge)) errors.push(`badge: ${after.badge}`);
  if (shots) await page.screenshot({ path: path.join(shots, "live-run-after.png"), fullPage: true });
  if (errors.length) failures.push(`live run: ${errors.join("; ")}`);
  console.log(`${errors.length ? "FAIL" : "ok  "} live run`);
  await context.close();
}

writeFileSync(path.join(shots, "metrics.json"), JSON.stringify(metrics, null, 2));
if (contrast) writeFileSync(path.join(shots, "contrast.json"), JSON.stringify(contrast, null, 1));
await close();
if (failures.length) {
  console.error(`\n${failures.length} screen(s) failed:\n${failures.join("\n")}`);
  process.exitCode = 1;
}
