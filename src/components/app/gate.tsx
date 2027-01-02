"use client";

import { SecuritySettings } from "@/components/auth/security";
import { readReferralCode, readReferralTokens } from "@/lib/partners/referral";
import { useAuth } from "@clerk/nextjs";
import { ConvexProviderWithAuth, useConvexAuth, useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { ConnectionNotice } from "@/components/app/connection-notice";
import { SlowNotice } from "@/components/app/slow-notice";
import { LockedGate, PaymentWarning } from "@/components/app/billing/locked";
import { PlanScopeNotice } from "@/components/app/billing/plan-scope";
import { CreditsNotice } from "@/components/app/billing/credits-notice";
import { CheckoutProvider } from "@/components/app/billing/checkout/provider";
import { UpgradeProvider } from "@/components/app/billing/entitlements";
import { ClosingGate } from "@/components/app/closing";
import { HelpProvider } from "@/components/app/help/context";
import { HelpPanel } from "@/components/app/help/panel";
import { useNewsMark } from "@/components/app/help/whats-new";
import { ChatProvider } from "@/components/app/chat/chat-context";
import { AskButton, ChatSheets } from "@/components/app/chat/panel";
import { CommandPaletteProvider } from "@/components/app/command-palette";
import { BranchSwitch, BranchView } from "@/components/app/branch-switch";
import { CompanyProvider, type Role, useCompany } from "@/components/app/company";
import { UnhandledFailures } from "@/components/app/unhandled-failures";
import { TutorialHost } from "@/components/app/tutorials/host";
import { DetailProvider } from "@/components/app/detail-panel";
import { useRun } from "@/components/app/form";
import { rememberCleanKind } from "@/lib/app/clean-suggestion";
import { missingSetup, NotSetUp } from "@/components/app/not-set-up";
import { NotificationBell } from "@/components/app/activation/bell";
import { AgentChatDock } from "@/components/app/agent-dock";
import { AreaGate } from "@/components/app/area-gate";
import { AppShell } from "@/components/app/shell";
import { useRecordAuth } from "@/components/app/providers";
import { SupportBanner, type SupportSession } from "@/components/app/support/banner";
import { DocumentNotice } from "@/components/app/document-notice";
import { SupervisorWorkspace } from "@/components/app/supervisor";
import { clearSupportSession, readSupportSession, supportClient } from "@/components/app/support/client";
import { Notice, SubmitButton, TextField } from "@/components/auth/fields";
import { YourLine } from "@/components/art/arrive";
import { AuthAction, AuthShell } from "@/components/auth/shell";
import { UserMenu, useSignOut } from "@/components/auth/user-menu";
import { Sidebar, SidebarStateProvider, type BusinessOption } from "@/components/app/sidebar";
import { NavOwnerProvider } from "@/components/app/nav-owner";
import { useNow } from "@/components/app/use-now";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { convexUrl } from "@/lib/app/config";
import { journeyArgs } from "@/lib/attribution/browser";
import { tutorialDemoEnabled } from "@/lib/app/tutorial-demo";
import { presenterDemoBuild } from "@/lib/app/presenter-demo";
import { DemoIndicator, PresenterConsole, PresenterStart, usePresenterStatus, usePresenting, useRecording } from "@/components/app/presenter/presenter";
import { SandboxConsole, SandboxIndicator, useInternalProbe, useInternalTouch, useSandboxMember } from "@/components/app/presenter/sandbox";
import { sandboxBuild } from "@/lib/app/internal-build";
import { LANDING_PATH, SETUP_PAGES } from "@/lib/app/navigation";
import { failureReport } from "@/lib/app/report-failure";
import { detectedTimeZone } from "@/lib/app/timezones";
import { ReturnToRecruiterSetup, ReturnToSetup } from "@/components/app/setup/return-bar";
import { TimeZonePicker, zoneHint } from "@/components/app/setup/time-zone";
import { allowedDuringRecruiterSetup, allowedDuringSetup, isSetupPage, RECRUITER_SETUP_ROOT } from "../../../convex/lib/setup/routes";
import { AUTH, withNext } from "@/lib/auth/routes";
import { mayRecoverAutomatically, returnTo } from "@/lib/auth/recovery";
import { backoffDelay, RETRY_RULES } from "@/lib/app/retry-policy";

import { api } from "../../../convex/_generated/api";
import { currentVersion } from "../../../convex/lib/trust/documents";
import type { Id } from "../../../convex/_generated/dataModel";
import type { Area } from "../../../convex/lib/areas";
import type { WorkflowPower } from "../../../convex/lib/workflows/powers";
import { Checkbox } from "@/components/ui/selection";
import { useFrameRead } from "@/lib/app/frame-read";

const STORED = "selestial.company";
const SETUP_KEY = "selestial.setupKey";

function newKey(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** The company-creation key this browser is using (convex/companies.ts create: one company per key and person). */
export function setupKeyForThisBrowser(storage: Pick<Storage, "getItem" | "setItem"> | null = typeof window !== "undefined" ? window.localStorage : null): string {
  try {
    const kept = storage?.getItem(SETUP_KEY);
    if (kept && kept.length >= 8 && kept.length <= 80) return kept;
    const made = newKey();
    storage?.setItem(SETUP_KEY, made);
    return made;
  } catch {
    // Storage blocked (private mode): this tab still sends one key for all its retries.
    return newKey();
  }
}

export function clearSetupKey(storage: Pick<Storage, "removeItem"> | null = typeof window !== "undefined" ? window.localStorage : null) {
  try {
    storage?.removeItem(SETUP_KEY);
  } catch {
    // Nothing to clear.
  }
}
const SETUP_PATH = SETUP_PAGES[0].path;

/** Sign out on the company form. The local tutorial demo has no sign-in service to call. */
function LeaveAccount() {
  if (tutorialDemoEnabled()) {
    return (
      <Link href="/" className="font-medium text-[#5126c7] dark:text-brand-300 underline-offset-4 hover:underline">
        Sign out
      </Link>
    );
  }
  return <ClerkLeaveAccount />;
}

function ClerkLeaveAccount() {
  const signOut = useSignOut();
  return (
    <AuthAction onClick={() => void signOut()}>Sign out</AuthAction>
  );
}

function Loading() {
  const [delayed, setDelayed] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setDelayed(true), 15000);
    return () => clearTimeout(timer);
  }, []);
  if (delayed) {
    return (
      <main className="mx-auto max-w-md px-5 py-20 text-center">
        <h1 className="text-xl font-semibold text-strong">Opening your workspace is taking longer than usual</h1>
        <p role="status" className="my-3 text-sm text-muted-foreground">We’re still trying. Check your connection. If you have no pending changes, you can reload this page.</p>
        <button type="button" className="min-h-11 rounded-xl bg-brand-500 px-4 text-sm font-medium text-white" onClick={() => window.location.reload()}>Reload page</button>
      </main>
    );
  }
  return (
    <div className="flex min-h-dvh bg-muted/50" aria-busy="true" aria-label="Loading">
      <div className="hidden w-64 shrink-0 border-r border-border bg-card p-4 lg:block">
        <Skeleton className="h-8 w-36" />
        <div className="mt-8 grid gap-2">
          {Array.from({ length: 8 }, (_, index) => (
            <Skeleton key={index} className="h-8 w-full" />
          ))}
        </div>
      </div>
      <div className="flex-1 p-6">
        <Skeleton className="h-40 w-full rounded-2xl" />
        <div className="mt-4 grid grid-cols-2 gap-3 xl:grid-cols-4">
          {Array.from({ length: 4 }, (_, index) => (
            <Skeleton key={index} className="h-24 rounded-2xl" />
          ))}
        </div>
      </div>
    </div>
  );
}

/** A signed-in person with no company yet: create one, or join one they were invited to. */
export function Onboarding() {
  const invitations = useQuery(api.members.invitations, {});
  const create = useMutation(api.companies.create);
  const reportSignup = useMutation(api.clientFailures.reportSignup);
  const join = useMutation(api.members.join);
  const [name, setName] = useState("");
  // A Founding Access claim on its way in (/app/founding?claim=...) already named the company: start from it.
  const [claimKey] = useState(() => (typeof window !== "undefined" && window.location.pathname === "/app/founding" ? new URLSearchParams(window.location.search).get("claim") : null));
  const claimed = useFrameRead(api.founding.claimPreview, claimKey ? { claimKey } : "skip");
  // A Founding Partner invitation on its way in (/app/founding-partner?invite=...) named the company too.
  const [partnerToken] = useState(() => (typeof window !== "undefined" && window.location.pathname === "/app/founding-partner" ? new URLSearchParams(window.location.search).get("invite") : null));
  const partnerInvite = useFrameRead(api.foundingPartners.preview, partnerToken ? { token: partnerToken } : "skip");
  const partnerCompany = partnerInvite && partnerInvite.state === "invited" ? partnerInvite.companyName : null;
  const [touched, setTouched] = useState(false);
  // Shown from the claim until the person types their own.
  const companyName = touched ? name : name || claimed?.companyName || partnerCompany || "";
  // Selestial Partners: a partner code the owner was given, if any (convex/partners.ts lockReferral).
  // A referral link opened earlier fills it in, so the owner sees the referral was kept and the code still counts if
  // the link's visit could not be recorded. Left empty when the link's visit was recorded: the click decides.
  const [partnerCode, setPartnerCode] = useState(() => (readReferralTokens().length === 0 ? (readReferralCode() ?? "") : ""));
  const [referredByLink] = useState(() => readReferralTokens().length > 0 || readReferralCode() !== null);
  const [agreed, setAgreed] = useState(false);
  const terms = currentVersion("terms");
  // Starts at the zone this browser reports, for the owner to confirm. Nothing is assumed when it reports none.
  const [timezone, setTimezone] = useState(() => detectedTimeZone() ?? "");
  const { busy, error, run } = useRun();
  // One key for this setup. If the request is sent twice (a double click, a retry after a dropped connection, a
  // reload, a second tab), the record makes one company, not two: the key is kept in this browser until a company
  // is made, then cleared so a later, deliberate second company gets its own.
  const [setupKey] = useState(() => setupKeyForThisBrowser());
  const hasInvitations = Boolean(invitations && invitations.length > 0);
  return (
    <AuthShell
      eyebrow="Your company"
      title="What’s your company called?"
      art={<YourLine stops={2} at={1} running={busy} stopped={error !== null} />}
      status={busy ? "Creating your company" : ""}
      below={<LeaveAccount />}
    >
      {hasInvitations ? (
        <div className="mb-6 grid gap-2">
          <p className="text-center text-sm font-medium text-strong">You have been invited</p>
          {invitations?.map((invitation) => (
            <div key={invitation.companyId} className="flex items-center justify-between gap-3 rounded-2xl white-box px-4 py-3">
              <span className="min-w-0 text-sm">
                <span className="block truncate font-medium text-strong">{invitation.companyName}</span>
                <span className="text-[#667085] dark:text-muted-foreground capitalize">as {invitation.role}</span>
              </span>
              <Button
                variant="primary"
                size="sm"
                loading={busy}
                onClick={() =>
                  void run(async () => {
                    await join({ companyId: invitation.companyId as Id<"companies"> });
                  })
                }
              >
                Join
              </Button>
            </div>
          ))}
          <p className="mt-2 text-center text-sm text-muted-foreground">Or start a new company below.</p>
        </div>
      ) : null}
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          if (busy) return;
          void run(async () => {
            await create({ name: companyName, timezone, setupKey, acceptTerms: terms.id, journey: journeyArgs(), ...referralArgs(partnerCode) }).catch((caught: unknown) => {
              // There is no workspace to report from yet, so this failure has its own way to staff: its kind, and nothing typed here.
              const failure = failureReport(caught, "signup.company", "/app", Date.now());
              if (failure) void reportSignup({ kind: failure.kind, ...(failure.code ? { code: failure.code } : {}) }).catch(() => { /* Reporting must never become a failure of its own; the form shows the real one. */ });
              throw caught;
            });
            clearSetupKey();
          });
        }}
      >
        <TextField label="Company name" name="organization" value={companyName} onChange={(event) => { setTouched(true); setName(event.target.value); }} required maxLength={160} autoComplete="organization" autoFocus={!hasInvitations} />
        <div className="grid gap-1.5">
          <label htmlFor="company-timezone" className="text-sm font-medium text-strong">
            Time zone
          </label>
          <TimeZonePicker id="company-timezone" value={timezone} onChange={setTimezone} describedBy="company-timezone-hint" />
          <p id="company-timezone-hint" className="text-xs text-muted-foreground">
            {zoneHint(timezone)}
          </p>
        </div>
        <details className="text-sm text-[#3d3654] dark:text-foreground" open={referredByLink || undefined}>
          <summary className="cursor-pointer text-xs font-medium text-[#5126c7] dark:text-brand-300">{referredByLink ? "Your partner referral is saved" : "Referred by a Selestial Partner?"}</summary>
          <div className="mt-2">
            <TextField label="Partner code (optional)" name="partner-code" value={partnerCode} onChange={(event) => setPartnerCode(event.target.value)} maxLength={40} autoComplete="off" />
          </div>
        </details>
        <label className="flex items-start gap-2.5 text-sm text-[#3d3654] dark:text-foreground">
          <Checkbox checked={agreed} onCheckedChange={(checked) => setAgreed(checked)} required className="mt-0.5 shrink-0" />
          <span>
            I accept the{" "}
            <a href="/terms" target="_blank" rel="noreferrer" className="font-medium text-[#5126c7] dark:text-brand-300 underline underline-offset-2">
              {terms.title}
            </a>{" "}
            for this company, and have read the{" "}
            <a href="/privacy" target="_blank" rel="noreferrer" className="font-medium text-[#5126c7] dark:text-brand-300 underline underline-offset-2">
              Privacy notice
            </a>
            .
          </span>
        </label>
        {error ? <Notice tone="error">{error}</Notice> : null}
        <SubmitButton busy={busy} busyLabel="Creating your company" disabled={companyName.trim() === "" || timezone.trim() === "" || !agreed}>
          Create company
        </SubmitButton>
      </form>
    </AuthShell>
  );
}

/** The sidebar with the live record behind its badges. */
function LiveSidebar({ businesses, onSwitch, onNavigate }: { businesses: BusinessOption[]; onSwitch: (companyId: string) => void; onNavigate?: () => void }) {
  const { companyId, name, role } = useCompany();
  const now = useNow();
  const facts = useFrameRead(api.overview.sidebar, now ? { companyId, asOf: now } : "skip");
  const help = useFrameRead(api.supportRequests.overview, { companyId });
  const entitlements = useFrameRead(api.billing.entitlements, { companyId });
  const recurring = useFrameRead(api.recurring.access, { companyId });
  // Never throws: a changelog that can't be read shows no mark, and the sidebar is drawn as usual.
  const news = useNewsMark(companyId);
  return <Sidebar branch={<BranchSwitch />} recurring={recurring?.on === true} recruiterOnly={entitlements?.recruiterOnly === true} agentAccess={entitlements === undefined ? "loading" : entitlements.agents} company={name} companyId={companyId} businesses={businesses} onSwitchBusiness={onSwitch} role={role} facts={facts} helpAttention={help?.attention ?? 0} helpNews={news} onNavigate={onNavigate} />;
}

/** The Supervisor's workspace, held to the company's two-step rule like any other. */
function SupervisorGate(props: { companyId: Id<"companies">; userId: string; businesses: BusinessOption[]; onSwitch: (companyId: string) => void }) {
  const twoStep = useQuery(api.teamSecurity.mine, { companyId: props.companyId });
  const signOut = useSignOut();
  if (twoStep === undefined) return <Loading />;
  if (twoStep?.requireTwoStep && !twoStep.satisfied) return <TeamTwoStepRequired />;
  return <SupervisorWorkspace {...props} onSignOut={() => void signOut()} loading={<Loading />} />;
}

type WorkspaceProps = { companyId: Id<"companies">; role: Role; userId: string; businesses: BusinessOption[]; onSwitch: (companyId: string) => void; workflowPowers?: readonly WorkflowPower[]; limited?: true; areas?: readonly Area[]; support?: { session: SupportSession; onExit: () => void }; children: React.ReactNode };

/**
 * A company whose Owner requires two-step verification refuses every read from a sign-in without it
 * (convex/lib/access.ts requireMember). Ask first, so the person sees what to do instead of an error.
 */
function Workspace(props: WorkspaceProps) {
  const twoStep = useQuery(api.teamSecurity.mine, props.support ? "skip" : { companyId: props.companyId });
  if (!props.support && twoStep === undefined) return <Loading />;
  if (twoStep?.requireTwoStep && !twoStep.satisfied) return <TeamTwoStepRequired />;
  return <WorkspaceInner {...props} />;
}

function TeamTwoStepRequired() {
  // The account security settings use only the sign-in service, so they work here, before the company opens.
  return (
    <main className="min-h-dvh bg-muted/50 p-6">
      <div className="mx-auto grid w-full max-w-2xl gap-4">
        <div>
          <h1 className="text-lg font-semibold text-strong">Turn on two-step verification</h1>
          <p className="mt-1 text-sm text-muted-foreground">Your company requires two-step verification to open the workspace. Set it up below, then sign out and sign in again.</p>
        </div>
        <SecuritySettings />
      </div>
    </main>
  );
}

function WorkspaceInner({ companyId, role, userId, businesses, onSwitch, workflowPowers, limited, areas, support, children }: WorkspaceProps) {
  const company = useQuery(api.companies.get, { companyId });
  const count = useFrameRead(api.overview.decisionCount, { companyId });
  const setup = useQuery(api.setup.state, { companyId });
  const router = useRouter();
  const pathname = usePathname();
  // The presenter demo (src/components/app/presenter): its strip always, its console unless recording.
  const presenting = usePresenting() && !support;
  const [recording] = useRecording();
  // The sandbox (src/components/app/presenter/sandbox.tsx): its strip and its small panel, for people with a role there.
  const sandboxMember = useSandboxMember() && !support;
  useInternalTouch(presenting || sandboxMember);
  // The Founding Access claim page is part of setup: it links the claim before setup starts, so it is
  // shown full screen, like setup, and an Owner in setup is not sent away from it (and its claim) first.
  // A Founding Partner activation is part of setup in the same way: it comes before setup, full screen.
  const onFounding = pathname === "/app/founding" || pathname === "/app/founding-partner";
  // The Recruiter start (from a booked demo) is the same: shown full screen for a new company, which it then
  // takes straight to Recruiter instead of the full-platform setup (convex/recruiterOffer.ts linkBooking).
  const onRecruiterStart = pathname === RECRUITER_SETUP_ROOT;
  // Recruiter's guided setup is its own full screen until Recruiter is set up, for the Owner and for staff
  // looking at its status. Once complete, the page opens inside the workspace like any other.
  const recruiterOpen = setup?.recruiterRequired === true || (setup?.recruiter !== null && setup?.recruiter !== undefined && setup.recruiter.status !== "complete");
  const inSetup = isSetupPage(pathname) || (onFounding && setup?.required === true) || (onRecruiterStart && (setup?.required === true || recruiterOpen));
  // Only an Owner who has not yet opened the workspace is taken to setup. Staff and older companies never are.
  // Pages setup itself sends them to (integrations and their OAuth returns, imports, drafts, approvals,
  // billing) stay reachable, with a bar back to setup; every other page still returns them to setup
  // (lib/setup/routes.ts). Sign-in, company and role checks are unchanged on every page.
  const handoff = setup?.required === true && !inSetup && allowedDuringSetup(pathname);
  const sendToSetup = setup?.required === true && !inSetup && !handoff;
  // An Owner whose Recruiter plan is verified and not yet set up is led to Recruiter's guided setup, never
  // the full-platform one. Billing recovery, help, Gmail's return and the drafts it links to stay reachable.
  const recruiterHandoff = setup?.recruiterRequired === true && !onRecruiterStart && allowedDuringRecruiterSetup(pathname);
  const sendToRecruiter = setup?.recruiterRequired === true && !inSetup && !recruiterHandoff && !support;
  useEffect(() => {
    if (sendToSetup) router.replace(SETUP_PATH);
    else if (sendToRecruiter) router.replace(RECRUITER_SETUP_ROOT);
  }, [sendToSetup, sendToRecruiter, router]);
  if (company === undefined || setup === undefined || sendToSetup || sendToRecruiter) return <Loading />;
  // Setup is its own full screen: no sidebar, dock or chat until the owner opens the workspace.
  const own = support ? (
    <SupportBanner session={support.session} onExit={support.onExit} />
  ) : (
    <>
      {role === "owner" ? <PaymentWarning companyId={companyId} /> : null}
      <DocumentNotice companyId={companyId} />
      <PlanScopeNotice pathname={pathname} />
      <CreditsNotice pathname={pathname} />
    </>
  );
  const banner = (
    <>
      <ConnectionNotice />
      <SlowNotice />
      {presenting ? <DemoIndicator /> : null}
      {sandboxMember ? <SandboxIndicator /> : null}
      {handoff && !support ? <ReturnToSetup /> : null}
      {recruiterHandoff && !support ? <ReturnToRecruiterSetup /> : null}
      {own}
    </>
  );
  if (inSetup) {
    return (
      <CompanyProvider company={{ companyId, name: company.name, timezone: company.timezone, role, userId, workflowPowers, limited, areas, support: support ? true : undefined }}>
        <UnhandledFailures />
        {/* Setup is part of the operator app: the same type, edges and Violet Glass, full screen without the sidebar. */}
        <div data-app-text data-operator className="contents">
          {banner ? <div className="sticky top-0 z-header">{banner}</div> : null}
          <TutorialHost>{children}</TutorialHost>
        </div>
      </CompanyProvider>
    );
  }
  return (
    <CompanyProvider company={{ companyId, name: company.name, timezone: company.timezone, role, userId, workflowPowers, limited, areas, support: support ? true : undefined }}>
      <UnhandledFailures />
      <TutorialHost welcome={!support}>
      <UpgradeProvider>
      <CheckoutProvider>
      <NavOwnerProvider>
      <ChatProvider key={userId + ":" + companyId} userId={userId} companyId={companyId} support={!!support}>
        <HelpProvider enabled={!support}>
        <DetailProvider>
          <SidebarStateProvider userId={userId} companyId={companyId}>
            <CommandPaletteProvider>
            <AppShell
              company={company.name}
              decisionCount={count}
              sidebar={(close) => <LiveSidebar businesses={businesses} onSwitch={onSwitch} onNavigate={close} />}
              userSlot={<UserMenu />}
              banner={banner}
              // A support session has no chat and no notification inbox: those belong to the company's own people.
              assistant={support ? null : <AskButton />}
              notices={support || (presenting && recording) ? null : <NotificationBell />}
              panel={
                support ? null : (
                  <>
                    <ChatSheets />
                    <HelpPanel />
                    {presenting ? <PresenterConsole /> : null}
                    {sandboxMember ? <SandboxConsole /> : null}
                  </>
                )
              }
              dock={<AgentChatDock />}
            >
              <AreaGate>{children}</AreaGate>
            </AppShell>
            </CommandPaletteProvider>
          </SidebarStateProvider>
        </DetailProvider>
        </HelpProvider>
      </ChatProvider>
      </NavOwnerProvider>
      </CheckoutProvider>
      </UpgradeProvider>
      </TutorialHost>
    </CompanyProvider>
  );
}

/**
 * CompleteRegistration waits when a company is created before the email is verified. Once this person is in
 * a company and the session says the email is verified, ask once. A verified sign-up already sent the event
 * at creation, and this call then does nothing.
 */
function useConfirmVerifiedAccount(hasCompany: boolean) {
  const confirm = useMutation(api.acquisition.confirmRegistration);
  const ran = useRef(false);
  useEffect(() => {
    if (!hasCompany || ran.current) return;
    ran.current = true;
    // Nothing waits on this, so a failure isn't shown. It is tried again a few times with backoff (the "read"
    // rule: the call is idempotent), and then left for the next visit, never retried in a loop.
    let timer: ReturnType<typeof setTimeout> | undefined;
    let live = true;
    const attempt = (n: number) => {
      confirm({}).catch(() => {
        if (!live || n >= RETRY_RULES.read.retries) return;
        timer = setTimeout(() => attempt(n + 1), backoffDelay(RETRY_RULES.read, n + 1));
      });
    };
    attempt(0);
    return () => {
      live = false;
      if (timer) clearTimeout(timer);
    };
  }, [hasCompany, confirm]);
}

function CheckMembership({ whenEmpty }: { whenEmpty?: React.ReactNode }) {
  const reconnect = useMutation(api.companies.reconnect);
  // Someone with no company may have one under an earlier sign-in (the sign-in service changed). Look
  // once, before offering to create a company; a reconnected membership arrives through `mine`.
  const [lookup, setLookup] = useState<"checking" | "empty" | "failed" | "restoring">("checking");
  useEffect(() => {
    if (lookup !== "checking") return;
    let live = true;
    // A failed lookup is not proof of a new account. Wait for mine to
    // reflect restored memberships before allowing any new setup.
    void reconnect({}).then(
      ({ reconnected }) => { if (live) setLookup(reconnected > 0 ? "restoring" : "empty"); },
      () => { if (live) setLookup("failed"); },
    );
    return () => {
      live = false;
    };
  }, [lookup, reconnect]);
  if (whenEmpty) return whenEmpty;
  if (lookup === "failed") {
    return (
      <main className="mx-auto max-w-md px-5 py-20 text-center">
        <h1 className="text-xl font-semibold text-strong">We couldn’t check your workspaces</h1>
        <p role="alert" className="my-3 text-sm text-muted-foreground">Check your connection or sign in with another account.</p>
        <div className="flex items-center justify-center gap-4">
          <button type="button" className="min-h-11 rounded-xl bg-brand-500 px-4 text-sm font-medium text-white" onClick={() => setLookup("checking")}>Try again</button>
          <LeaveAccount />
        </div>
      </main>
    );
  }
  return lookup === "empty" ? <Onboarding /> : <Loading />;
}

function Companies({ userId, whenEmpty, children }: { userId: string; whenEmpty?: React.ReactNode; children: React.ReactNode }) {
  const router = useRouter();
  const mine = useQuery(api.companies.mine, {});
  useConfirmVerifiedAccount(Boolean(mine && mine.length > 0));
  // A link that names its company (?company=<id>: a checkout return, an email's link to one agreement) opens in
  // that company, whichever was last open. Only a company the person belongs to is ever chosen; any other is
  // refused on screen, never swapped silently for another company's workspace.
  const [requested, setRequested] = useState<string | null>(() => {
    try {
      return window.location.pathname.startsWith("/app") ? new URLSearchParams(window.location.search).get("company") : null;
    } catch {
      return null;
    }
  });
  const [declined, setDeclined] = useState(false);
  const [chosen, setChosen] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(STORED);
    } catch {
      return null;
    }
  });
  const member = Boolean(requested && mine?.some((row) => row.companyId === requested));
  useEffect(() => {
    if (!member || !requested) return;
    try {
      window.localStorage.setItem(STORED, requested);
    } catch {
      // Not remembered across visits; this visit still opens it (`current` below reads `requested`).
    }
  }, [member, requested]);
  if (mine === undefined) return <Loading />;
  if (mine.length === 0) return <CheckMembership whenEmpty={whenEmpty} />;
  if (requested && !member && !declined) {
    return (
      <main className="mx-auto max-w-md px-5 py-20 text-center">
        <h1 className="text-xl font-semibold text-strong">This link is for another business</h1>
        <p role="alert" className="my-3 text-sm text-muted-foreground">You&rsquo;re signed in, but not as a member of the business this link belongs to. Sign in with the account that received it, or continue to your own workspace.</p>
        <div className="flex items-center justify-center gap-4">
          <button type="button" className="min-h-11 rounded-xl bg-brand-500 px-4 text-sm font-medium text-white" onClick={() => { setDeclined(true); setRequested(null); router.push(LANDING_PATH); }}>Continue to my workspace</button>
          <LeaveAccount />
        </div>
      </main>
    );
  }
  const current = mine.find((row) => row.companyId === (member ? requested : chosen)) ?? mine[0];
  // Switching company changes the whole workspace, so it lands on Home: a page for one company's
  // record means nothing in another.
  const switchTo = (companyId: string) => {
    try {
      window.localStorage.setItem(STORED, companyId);
    } catch {
      // Not remembered across visits, but the switch still happens.
    }
    setRequested(null);
    setChosen(companyId);
    router.push(LANDING_PATH);
  };
  const businesses = mine.map((row) => ({ companyId: row.companyId, name: row.name, locked: row.locked }));
  // Selestial is deleting the company at its Owner's request: its status instead of the workspace.
  if (current.closing) return <ClosingGate key={current.companyId} companyId={current.companyId as Id<"companies">} name={current.name} owner={current.role === "owner"} />;
  // The Selestial plan is unpaid 7 days after the first failed payment: the payment screen instead of the workspace.
  if (current.locked) return <LockedGate key={current.companyId} companyId={current.companyId as Id<"companies">} businesses={businesses} onSwitch={switchTo} fallback={<Loading />} />;
  // A Supervisor has a workspace of their own: their buildings, and nothing that needs a function closed to them.
  if (current.role === "supervisor") return <SupervisorGate key={current.companyId} companyId={current.companyId as Id<"companies">} userId={userId} businesses={businesses} onSwitch={switchTo} />;
  return (
    <BranchView key={current.companyId} companyId={current.companyId}>
    <Workspace key={current.companyId} companyId={current.companyId as Id<"companies">} role={current.role as Role} workflowPowers={current.workflowPowers} limited={current.limited} areas={current.areas} userId={userId} businesses={businesses} onSwitch={switchTo}>
      {children}
    </Workspace>
    </BranchView>
  );
}

/**
 * No session: the workspace is taken off the screen and the person goes to sign-in, which remembers
 * this page. This covers a session that ended while the page was open, as well as a fresh visit.
 */
function ToSignIn() {
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    // The whole address, query included: a checkout or onboarding return must survive signing in.
    router.replace(withNext(AUTH.login, returnTo(pathname, window.location.search)));
  }, [pathname, router]);
  return <Loading />;
}

/**
 * The sign-in service knows this person, but the record did not accept their session (an expired or refused token,
 * or a setup gap). The page tries once by itself, remembered for this tab so it can never loop; then the person
 * can try again or sign in again, coming back to this same page.
 */
function SessionNotAccepted() {
  const { signOut } = useAuth();
  const [automatic] = useState(() => (typeof window === "undefined" ? false : mayRecoverAutomatically(safeSessionStorage(), Date.now())));
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (!automatic) return;
    const timer = setTimeout(() => window.location.reload(), 1500);
    return () => clearTimeout(timer);
  }, [automatic]);
  if (automatic) return <Loading />;
  const signInAgain = () => {
    setLeaving(true);
    const back = returnTo(window.location.pathname, window.location.search);
    void signOut({ redirectUrl: withNext(AUTH.login, back) }).catch(() => window.location.assign(withNext(AUTH.login, back)));
  };
  return (
    <main className="mx-auto max-w-md px-5 py-20 text-center">
      <h1 className="text-xl font-semibold text-strong">We couldn’t confirm your sign-in</h1>
      <p role="alert" className="my-3 text-sm text-muted-foreground">You’re signed in, but your workspace didn’t accept the session. Trying again usually fixes it. If it doesn’t, sign in again and you’ll come back to this page.</p>
      <div className="flex items-center justify-center gap-4">
        <button type="button" className="min-h-11 rounded-xl bg-brand-500 px-4 text-sm font-medium text-white" onClick={() => window.location.reload()}>Try again</button>
        <button type="button" disabled={leaving} className="font-medium text-[#5126c7] dark:text-brand-300 underline-offset-4 hover:underline disabled:opacity-60" onClick={signInAgain}>
          {leaving ? "Signing out…" : "Sign in again"}
        </button>
      </div>
    </main>
  );
}

function safeSessionStorage(): Storage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

/** A support session that ended or was never this person's: nothing of the company is shown. */
function SupportEnded({ reason }: { reason: string | null }) {
  useEffect(() => clearSupportSession(), []);
  const words = reason === "expired" ? "It expired." : reason === "revoked" ? "Access was ended." : reason === "exited" ? "You exited it." : "It is not available.";
  return <NotSetUp title="This support session has ended" body={`${words} Start a new one from the staff console if you still need to help.`} action={{ label: "Back to Operations", href: "/staff/operations" }} />;
}

/**
 * A browser tab in an Admin Support Session (docs/operations/03-support-sessions.md). The company comes
 * from the session, never from the company chosen in other tabs, and every request carries the session
 * through this tab's own record client. The server checks the session on each one.
 */
function SupportWorkspace({ sessionId, userId, children }: { sessionId: Id<"supportSessions">; userId: string; children: React.ReactNode }) {
  const session = useQuery(api.support.session, { sessionId });
  const client = useMemo(() => supportClient(convexUrl()!, sessionId), [sessionId]);
  if (session === undefined) return <Loading />;
  if (session === null || !session.open) return <SupportEnded reason={session?.endReason ?? null} />;
  const onExit = () => {
    clearSupportSession();
    // A full page load on purpose: it drops this tab's support client and everything it had read.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/staff/operations");
  };
  return (
    <ConvexProviderWithAuth client={client} useAuth={useRecordAuth}>
      <Workspace key={session.companyId} companyId={session.companyId as Id<"companies">} role={session.previewRole} userId={userId} businesses={[]} onSwitch={() => undefined} support={{ session, onExit }}>
        {children}
      </Workspace>
    </ConvexProviderWithAuth>
  );
}

function SignedIn({ children }: { children: React.ReactNode }) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  const { isLoaded, isSignedIn, userId } = useAuth();
  // Read once per tab: a support session lives in this tab only.
  const [supportSessionId] = useState(() => (typeof window === "undefined" ? null : readSupportSession()));
  if (isLoading || !isLoaded) return <Loading />;
  if (!isSignedIn || !userId) return <ToSignIn />;
  if (!isAuthenticated) return <SessionNotAccepted />;
  if (supportSessionId) return <SupportWorkspace key={userId} sessionId={supportSessionId as Id<"supportSessions">} userId={userId}>{children}</SupportWorkspace>;
  if (presenterDemoBuild()) return <PresenterGuard userId={userId}>{children}</PresenterGuard>;
  if (sandboxBuild()) return <SandboxGuard userId={userId}>{children}</SandboxGuard>;
  return <Companies key={userId} userId={userId}>{children}</Companies>;
}

/**
 * A presenter demo build (src/lib/app/presenter-demo.ts). The backend decides: off the demo it says "off" and
 * the workspace opens as anywhere else; on the demo only a presenter gets in, and a presenter with no demo
 * company yet is offered to build one. A backend whose demo settings are unsafe opens for nobody.
 */
function PresenterGuard({ userId, children }: { userId: string; children: React.ReactNode }) {
  const status = usePresenterStatus();
  if (status === undefined) return <Loading />;
  if (status.state === "off") return <Companies key={userId} userId={userId}>{children}</Companies>;
  if (status.state === "unsafe") return <NotSetUp title="This demo is closed" body={"reason" in status && status.reason ? `Its backend is not configured safely: ${status.reason}` : "Its backend is not configured safely, so it opens for nobody until that is fixed."} />;
  if (!status.presenter) return <NotSetUp title="This is a private demo" body="Only invited presenters can open it. If you should have access, ask for your confirmed email address to be added to the presenter list." />;
  return (
    <Companies key={userId} userId={userId} whenEmpty={<PresenterStart />}>
      {children}
    </Companies>
  );
}

/**
 * A sandbox build (src/lib/app/internal-build.ts). As with the demo, the backend decides: off the sandbox it says
 * "off" and the workspace opens as anywhere else; on the sandbox only people with a role there get in.
 */
function SandboxGuard({ userId, children }: { userId: string; children: React.ReactNode }) {
  const probe = useInternalProbe();
  if (probe === undefined) return <Loading />;
  if (probe.kind === "off") return <Companies key={userId} userId={userId}>{children}</Companies>;
  if (probe.kind === "unsafe") return <NotSetUp title="The sandbox is closed" body="Its backend is not configured safely, so it opens for nobody until that is fixed. A Founder can see why in the Convex dashboard." />;
  if (!("member" in probe) || !probe.member) return <NotSetUp title="This is a private sandbox" body="Only invited Founders and Developers can open it. If you should have access, ask a Founder to invite your work email." />;
  return <Companies key={userId} userId={userId}>{children}</Companies>;
}

/** The local tutorial demo is already accepted by the record: there is no sign-in service in that process. */
function DemoSignedIn({ children }: { children: React.ReactNode }) {
  const { isLoading, isAuthenticated } = useConvexAuth();
  if (isLoading) return <Loading />;
  if (!isAuthenticated) return <NotSetUp title="The tutorial demo could not sign in" body="The local demo token server is not running, so this workspace cannot open." />;
  return <Companies userId="tutorial-jordan">{children}</Companies>;
}

/** Everything under /app passes through here: set up, signed in, accepted by the record, and inside a company. */
export function AppGate({ children }: { children: React.ReactNode }) {
  // Noted before sign-up moves on: the page they came from was about one kind of cleaning (src/lib/app/clean-suggestion.ts).
  useEffect(() => rememberCleanKind(window.location.search), []);
  const missing = missingSetup();
  if (missing.length > 0) {
    return <NotSetUp title="We’ll be right back" body="Selestial isn’t available right now. Please try again in a few minutes." />;
  }
  if (tutorialDemoEnabled()) return <DemoSignedIn>{children}</DemoSignedIn>;
  return <SignedIn>{children}</SignedIn>;
}

/** The partner referral the company is created with: the link cookie's click tokens and any typed code. */
function referralArgs(code: string): { referral?: { tokens?: string[]; code?: string } } {
  const tokens = readReferralTokens();
  const typed = code.trim();
  if (tokens.length === 0 && !typed) return {};
  return { referral: { ...(tokens.length ? { tokens } : {}), ...(typed ? { code: typed } : {}) } };
}
