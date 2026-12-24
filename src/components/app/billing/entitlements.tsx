"use client";

/**
 * What every screen shows about which agents this company has (convex/lib/billing/entitlements.ts through
 * billing.entitlements). The server decides; these components only show the answer: an agent outside the
 * plan stays visible, greyed, with a lock and the plan that adds it, and opening it explains the upgrade.
 * Nothing here unlocks anything: every action is refused on the server as well.
 *
 * While the answer is loading nothing is shown as available, so a locked agent never flashes open.
 */
import { KnowledgeCard } from "@/components/app/agent-runtime/knowledge";
import { OutcomesCard } from "@/components/app/agent-runtime/outcomes";
import {
  ReadinessCard,
  type Readiness,
} from "@/components/app/agent-runtime/readiness";
import { Lock } from "@phosphor-icons/react";
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import dynamic from "next/dynamic";
import { useAgentChat } from "@/components/app/agent-chat/panel";
import { agentById } from "@/lib/app/navigation-helpers";
import { usePathname } from "next/navigation";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useState,
} from "react";

import { AgentOverviewProvider } from "@/components/app/agent-overview";
import { AgentOperationsHeader } from "@/components/app/agent-profile";
import { PaywallArt, Star } from "@/components/app/billing/paywall-art";
import { rememberUpgradeFrom } from "@/components/app/billing/continue-after-upgrade";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { onPlanLimit, type PlanLimit } from "@/lib/app/plan-limit";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../convex/_generated/api";
import { AGENT_PROFILES } from "../../../../convex/lib/departments";

const AgentWorkspace = dynamic(() => import("../agent-workspace/workspace"), {
  loading: () => <Skeleton className="h-64" />,
});

export type Entitlements = NonNullable<
  ReturnType<typeof useQuery<typeof api.billing.entitlements>>
>;
export type AgentAccess = Entitlements["agents"][number];

/** The agent whose pages an address opens (the same rule as convex/lib/billing/entitlements.ts agentForPath). */
function agentForPath(pathname: string): string | null {
  return /^\/app\/agents\/([a-z-]+)/.exec(pathname)?.[1] ?? null;
}

export function useEntitlements(): Entitlements | undefined {
  const { companyId } = useCompany();
  return useQuery(api.billing.entitlements, { companyId });
}

/** Locked: visible, but this company's plan doesn't run it (or no plan is verified where one is required). */
export const isLocked = (access: AgentAccess | undefined | null) =>
  access !== undefined &&
  access !== null &&
  (access.state === "upgrade" ||
    access.state === "waitlist" ||
    access.state === "unavailable" ||
    access.state === "needs_plan");

const usd = (cents: number) =>
  new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: cents % 100 ? 2 : 0,
  }).format(cents / 100);

/** The short line under a locked agent's name. */
export function lockLabel(access: AgentAccess): string {
  if (access.state === "upgrade")
    return access.plan ? `Upgrade · ${access.plan.name}` : "Upgrade";
  if (access.state === "waitlist")
    return access.plan ? `${access.plan.name} waitlist` : "Waitlist";
  if (access.state === "unavailable") return "Not on a plan right now";
  if (access.state === "not_released") return "Coming soon";
  if (access.state === "needs_plan") return "Choose a plan";
  if (access.state === "awaiting_setup") return "Finish setup";
  return access.label;
}

/** A small lock mark with its words, for a row or a card. */
export function LockMark({ access }: { access: AgentAccess }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1 text-2xs leading-none font-medium text-[#5d5878] dark:text-muted-foreground">
      <Lock aria-hidden weight="bold" className="size-3 shrink-0" />
      <span className="truncate">{lockLabel(access)}</span>
    </span>
  );
}

/**
 * What each agent does for the company, in one outcome and one sentence: the headline of its upgrade explanation. No
 * figure is promised (no recovered revenue, no hours saved): only what the agent does.
 */
export const AGENT_PITCH: Record<string, { headline: string; body: string }> = {
  sales: {
    headline: "Turn inquiries into booked visits",
    body: "Sales answers new inquiries, prepares quotes for you to approve and follows up until the customer books or says no.",
  },
  dispatch: {
    headline: "Give your new hires their first assignments",
    body: "Dispatch offers open visits to the right cleaners, covers callouts and keeps the schedule moving.",
  },
  recruiter: {
    headline: "Hire cleaners without the busywork",
    body: "Recruiter reads applications, schedules interviews and keeps every applicant moving.",
  },
  retention: {
    headline: "Bring past customers back",
    body: "Retention follows up with customers who stopped booking and helps recover a visit that went wrong, with every message routed by your approval settings.",
  },
  "customer-care": {
    headline: "Answer every customer request",
    body: "Care handles routine customer requests, passes schedule changes to Dispatch and brings anything unusual to a person.",
  },
  marketing: {
    headline: "Plan campaigns and content in one place",
    body: "Marketing prepares campaigns, posts and ads for you to review. You stay in control of anything that is published or spends money.",
  },
  quality: {
    headline: "Review every completed visit",
    body: "Quality reads the evidence from each visit, notices patterns and prepares improvements for your team.",
  },
  prospector: {
    headline: "Find commercial accounts worth pursuing",
    body: "Prospector researches commercial accounts and prepares outreach for you to approve.",
  },
};

const pitchOf = (access: AgentAccess) =>
  AGENT_PITCH[access.agent] ?? { headline: access.name, body: "" };

/** The paywall's small label: the agent and where it comes from. Never a price that isn't public. */
function eyebrowOf(access: AgentAccess): string {
  if (access.state === "upgrade" && access.plan)
    return `${access.name} · included with ${access.plan.name}`;
  if (access.state === "waitlist" && access.plan)
    return `${access.name} · ${access.plan.name} waitlist`;
  if (access.state === "not_released") return `${access.name} · coming soon`;
  if (access.state === "needs_plan") return `${access.name} · choose a plan`;
  return access.name;
}

type Open = (access: AgentAccess) => void;
const UpgradeContext = createContext<Open | null>(null);

/** Lets any locked agent anywhere open the one upgrade explanation. Mounted once around the workspace. */
export function UpgradeProvider({ children }: { children: React.ReactNode }) {
  const { companyId } = useCompany();
  const [shown, setShown] = useState<{
    access: AgentAccess;
    companyId: string;
  } | null>(null);
  // A dialog opened for one company never stays open over another's workspace.
  const open = shown && shown.companyId === companyId ? shown.access : null;
  // One function per company, so screens that hold it (in a dependency list, say) don't redraw with every dialog change.
  const show = useCallback<Open>(
    (access) => setShown({ access, companyId }),
    [companyId],
  );
  return (
    <UpgradeContext.Provider value={show}>
      {children}
      <UpgradeDialog access={open} onClose={() => setShown(null)} />
      <LimitPaywall />
    </UpgradeContext.Provider>
  );
}

/**
 * When something is refused because a plan allowance is reached (convex/lib/subscriptions/limits.ts), the form shows
 * the server's words where the person was, and this explains the next step in the paywall's look: the Owner can see
 * the plans; anyone else is told who can. Never a price that isn't public: the words come from the server.
 */
function LimitPaywall() {
  const { companyId, role } = useCompany();
  const pathname = usePathname();
  const [shown, setShown] = useState<{
    limit: PlanLimit;
    companyId: string;
  } | null>(null);
  useEffect(
    () => onPlanLimit((limit) => setShown({ limit, companyId })),
    [companyId],
  );
  const limit = shown && shown.companyId === companyId ? shown.limit : null;
  const close = () => setShown(null);
  const owner = role === "owner";
  return (
    <Dialog
      open={limit !== null}
      onOpenChange={(next) => (next ? undefined : close())}
    >
      <DialogPopup className="overflow-hidden bg-card p-0 sm:max-w-lg">
        {limit ? (
          <>
            <PaywallArt
              subject="plan"
              eyebrow={`${limit.plan} · ${limit.used} of ${limit.limit} ${limit.what}`}
              phrase="room to grow"
              compact
            >
              <DialogTitle className="text-base font-semibold">
                You&apos;ve reached your {limit.plan} allowance
              </DialogTitle>
            </PaywallArt>
            <DialogHeader className="pt-5">
              <DialogDescription>{limit.message}</DialogDescription>
            </DialogHeader>
            {owner ? null : (
              <p className="px-6 pb-2 text-sm text-muted-foreground">
                Only the company&apos;s Owner can change the plan. Ask them to
                look at Plan &amp; Usage.
              </p>
            )}
            <DialogFooter>
              <Button variant="outline" onClick={close}>
                {owner ? "Not now" : "Close"}
              </Button>
              {owner ? (
                <Button
                  variant="default"
                  render={
                    <Link
                      href={planHref()}
                      onClick={() => {
                        rememberUpgradeFrom(companyId, pathname);
                        close();
                      }}
                    />
                  }
                >
                  See plans
                </Button>
              ) : null}
            </DialogFooter>
          </>
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

export function useUpgrade(): Open {
  const open = useContext(UpgradeContext);
  return open ?? (() => undefined);
}

/** The Plan tab. Where the Owner came from is remembered separately (continue-after-upgrade.tsx), never trusted from the address. */
function planHref(): string {
  return "/app/settings/billing?tab=plan";
}

/** The title, the words and what to do next, from the server's answer alone (convex/lib/billing/entitlements.ts). */
export function upgradeCopy(
  access: AgentAccess,
  role: string,
): {
  title: string;
  lines: string[];
  action: { kind: "plans" | "choose_plan" | "waitlist"; label: string } | null;
} {
  const pitch = pitchOf(access);
  const owner = role === "owner";
  const kept = "Your current agents, records and settings stay as they are.";
  if (access.state === "upgrade" && access.plan) {
    const price =
      access.plan.monthlyCents !== null
        ? `, ${usd(access.plan.monthlyCents)} a month`
        : "";
    return {
      title: pitch.headline,
      lines: [
        pitch.body,
        `${access.name} is included with ${access.plan.name}${price}. ${kept}`,
        owner
          ? "Billing shows what changes today before you confirm."
          : "Only the company Owner can change the plan.",
      ].filter(Boolean),
      action: owner
        ? { kind: "plans", label: `Explore ${access.plan.name}` }
        : null,
    };
  }
  if (access.state === "waitlist" && access.plan) {
    return {
      title: pitch.headline,
      lines: [
        pitch.body,
        `${access.name} comes with ${access.plan.name}, which opens to new companies from its waitlist. Joining is free and commits you to nothing.`,
      ].filter(Boolean),
      action:
        role === "owner" || role === "manager"
          ? { kind: "waitlist", label: `Join the ${access.plan.name} waitlist` }
          : null,
    };
  }
  if (access.state === "not_released")
    return {
      title: `${access.name} is coming soon`,
      lines: [
        pitch.body,
        "It isn't released yet, so there's nothing to buy. It will appear here when it's ready.",
      ].filter(Boolean),
      action: null,
    };
  if (access.state === "needs_plan") {
    return {
      title: "Choose a plan to start",
      lines: [
        `${access.name} and the rest of your AI team start once your company has an active plan. If you just subscribed, this updates as soon as billing confirms it.`,
        owner ? "" : "Only the company Owner can choose the plan.",
      ].filter(Boolean),
      action: owner ? { kind: "choose_plan", label: "Choose a plan" } : null,
    };
  }
  return {
    title: `${access.name} isn't on a plan right now`,
    lines: [
      "No plan offered today includes it. Everything you already use keeps working.",
    ],
    action: null,
  };
}

/** Joins the plan's waitlist from where the agent was opened, or says the company is already on it. No price, no checkout. */
function WaitlistAction({
  access,
  label,
}: {
  access: AgentAccess;
  label: string;
}) {
  const { companyId } = useCompany();
  const mine = useQuery(api.waitlist.mine, { companyId });
  const join = useMutation(api.waitlist.joinFromApp);
  const { busy, error, run } = useRun();
  const plan = access.plan?.id === "expand" ? "expand" : null;
  if (!plan) return null;
  const joined = mine?.find((row) => row.plan === plan);
  if (joined) {
    return (
      <p
        role="status"
        className="inline-flex items-center gap-2.5 rounded-xl bg-[linear-gradient(100deg,#F3EFFF,#E6DDFF)] px-3.5 py-2 text-sm font-semibold text-[#2A1C78] ring-1 ring-[#7B57FA]/20 dark:bg-[linear-gradient(100deg,#1D1648,#2A1C78)] dark:text-white dark:ring-white/10"
      >
        <Star className="relative size-4 shrink-0 text-[#7B57FA] dark:text-[#C3B6FE]" />
        {joined.invited
          ? `You’re invited to start ${access.plan?.name}. Choose it in Plan & Usage.`
          : `You’re on the ${access.plan?.name} waitlist.`}
      </p>
    );
  }
  return (
    <div className="grid gap-2">
      <Button
        variant="default"
        loading={busy}
        onClick={() =>
          void run(() =>
            join({
              companyId,
              plan,
              reasons: [],
              source: `agent:${access.agent}`,
            }),
          )
        }
      >
        {label}
      </Button>
      <FormError message={error} />
    </div>
  );
}

function NextStep({
  access,
  onDone,
  size,
}: {
  access: AgentAccess;
  onDone?: () => void;
  size?: "lg";
}) {
  const { companyId, role } = useCompany();
  const { action } = upgradeCopy(access, role);
  if (!action) return null;
  if (action.kind === "waitlist")
    return <WaitlistAction access={access} label={action.label} />;
  const go = () => {
    rememberUpgradeFrom(companyId, `/app/agents/${access.agent}`);
    onDone?.();
  };
  return (
    <Button
      variant="default"
      size={size}
      render={<Link href={planHref()} onClick={go} />}
    >
      {action.label}
    </Button>
  );
}

/** The upgrade explanation for one agent: its outcome, the lowest plan that adds it, and the one next step that applies. */
export function UpgradeDialog({
  access,
  onClose,
}: {
  access: AgentAccess | null;
  onClose: () => void;
}) {
  const { role } = useCompany();
  const copy = access ? upgradeCopy(access, role) : null;
  return (
    <Dialog
      open={access !== null}
      onOpenChange={(next) => (next ? undefined : onClose())}
    >
      <DialogPopup className="overflow-hidden bg-card p-0 sm:max-w-lg">
        {access && copy ? (
          <>
            <PaywallArt
              subject={access.agent}
              eyebrow={eyebrowOf(access)}
              compact
            >
              <DialogTitle className="text-base font-semibold">
                {copy.title}
              </DialogTitle>
            </PaywallArt>
            <DialogHeader className="pt-5">
              <DialogDescription>{copy.lines[0]}</DialogDescription>
            </DialogHeader>
            <div className="grid gap-2 px-6 pb-2 text-sm text-muted-foreground">
              {copy.lines.slice(1).map((line) => (
                <p key={line}>{line}</p>
              ))}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                Not now
              </Button>
              <NextStep access={access} onDone={onClose} />
            </DialogFooter>
          </>
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

/**
 * Around every agent page: a page reached by its address for an agent outside the plan shows the upgrade
 * explanation instead, with a way to look at records made before. That view is read only: a labelled banner, and every
 * control inside it is disabled (a disabled fieldset), so nothing on it can start work; the server refuses any change
 * either way (convex/lib/billing/entitledModules.ts). Nothing renders as available while the answer loads, and the
 * choice to look at earlier records is forgotten when the company or the agent changes.
 */
export function AgentLockGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const agent = agentForPath(pathname);
  const { support } = useAgentChat();
  const entitlements = useEntitlements();
  const { companyId } = useCompany();
  const [viewing, setViewing] = useState<string | null>(null);
  if (!agent) return <>{children}</>;
  if (entitlements === undefined)
    return <Skeleton className="m-6 h-64 rounded-2xl" />;
  const access = entitlements.agents.find((row) => row.agent === agent);
  if (access && isLocked(access) && viewing === `${companyId}:${agent}`)
    return (
      <ReadOnlyRecords access={access} onClose={() => setViewing(null)}>
        {children}
      </ReadOnlyRecords>
    );
  if (!access || !isLocked(access)) {
    // On the agent's own overview, what it can do now and what stops more (components/app/agent-runtime/readiness.tsx).
    if (access && pathname.replace(/\/+$/, "") === `/app/agents/${agent}`) {
      // Placed by the page's own header (components/app/agent-overview.tsx): its title inside the agent's profile, the
      // cards under it, in the page's column. Drawn here, above the page, they sat over its title with a different inset.
      const operations = (
        <AgentOverviewProvider
          header={(page) => <AgentOperationsHeader agent={agent} {...page} />}
          cards={
            <>
              <ReadinessCard agent={agent as Readiness["agent"]} />
              <OutcomesCard agent={agent as Readiness["agent"]} />
              <KnowledgeCard
                agent={agent as Readiness["agent"]}
                name={
                  AGENT_PROFILES[agent as Readiness["agent"]]?.name ??
                  "This agent"
                }
              />
            </>
          }
        >
          {children}
        </AgentOverviewProvider>
      );
      const entry = agentById(agent);
      if (support || entry?.workflow !== "built" || entry.id === "prospector")
        return operations;
      return (
        <AgentWorkspace key={companyId + agent} agent={entry.id}>
          {operations}
        </AgentWorkspace>
      );
    }
    return <>{children}</>;
  }
  return (
    <LockedAgentPage
      access={access}
      recruiterOnly={entitlements.recruiterOnly}
      onView={() => setViewing(`${companyId}:${agent}`)}
    />
  );
}

/**
 * A disabled fieldset disables native buttons and fields, but not controls drawn as ARIA widgets (a checkbox or switch
 * that is a span). Their clicks and keys stop here instead, before they reach the control.
 */
const WIDGETS =
  "[role='checkbox'], [role='switch'], [role='radio'], [role='slider'], [role='option'], [role='menuitem'], [role='menuitemcheckbox'], [role='menuitemradio']";
function holdWidget(event: React.SyntheticEvent) {
  if (event.target instanceof Element && event.target.closest(WIDGETS)) {
    event.preventDefault();
    event.stopPropagation();
  }
}

/** Earlier records, read only: labelled, and with every control inside disabled. */
function ReadOnlyRecords({
  access,
  onClose,
  children,
}: {
  access: AgentAccess;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <>
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#e2d9ff] bg-[#eee8ff] dark:border-border dark:bg-muted mb-5 px-4 py-2.5 text-sm text-strong"
      >
        <span>
          <span className="font-medium">Read only.</span> {access.name}&apos;s
          earlier records, as they were. Nothing here can start new work.
        </span>
        <button
          type="button"
          onClick={onClose}
          className="font-medium text-[#5126c7] dark:text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-[#6838ef]"
        >
          Close
        </button>
      </div>
      <fieldset
        disabled
        aria-label={`${access.name}, read only`}
        // A choice that can't be made here looks it, not only behaves it.
        className="contents [&_[role=combobox]:disabled]:cursor-not-allowed [&_[role=combobox]:disabled]:opacity-60"
        data-read-only-records
        onClickCapture={holdWidget}
        onKeyDownCapture={holdWidget}
      >
        {children}
      </fieldset>
    </>
  );
}

export function LockedAgentPage({
  access,
  recruiterOnly,
  onView,
}: {
  access: AgentAccess;
  recruiterOnly: boolean;
  onView: () => void;
}) {
  const { role } = useCompany();
  const copy = upgradeCopy(access, role);
  const back = recruiterOnly
    ? { href: "/app/agents/recruiter", label: "Back to Recruiter" }
    : { href: "/app", label: "Back to Home" };
  return (
    <main className="mx-auto grid w-full max-w-4xl gap-5 px-4 py-8 sm:px-6 sm:py-10">
      <section
        aria-labelledby="locked-agent"
        className="shadow-[0_40px_90px_-50px_rgba(91,47,224,0.45)]"
      >
        <PaywallArt
          subject={access.agent}
          eyebrow={eyebrowOf(access)}
          title={copy.title}
          level="h1"
          headingId="locked-agent"
        >
          {copy.lines.map((line, index) => (
            <p
              key={line}
              className={
                index === 0
                  ? "max-w-md text-[15px] leading-6 text-[#5E5872] dark:text-white/70"
                  : "max-w-md text-sm leading-6 text-[#5E5872] dark:text-white/75"
              }
            >
              {line}
            </p>
          ))}
          <div className="mt-2 flex flex-wrap items-start gap-3">
            <NextStep access={access} size="lg" />
            <Link
              href={back.href}
              className="inline-flex h-10 items-center rounded-lg border border-[#7B57FA]/25 bg-white/70 px-4 text-sm font-medium text-[#100D1C] hover:bg-white focus-visible:outline-2 focus-visible:outline-[#7B57FA] dark:border-white/20 dark:bg-transparent dark:text-white/90 dark:hover:bg-white/10"
            >
              {back.label}
            </Link>
          </div>
          {access.state !== "needs_plan" ? (
            <button
              type="button"
              onClick={onView}
              className="justify-self-start text-sm font-medium text-[#5B2FE0] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-[#7B57FA] dark:text-[#C3B6FE]"
            >
              View records from before (read only)
            </button>
          ) : null}
        </PaywallArt>
      </section>
    </main>
  );
}
