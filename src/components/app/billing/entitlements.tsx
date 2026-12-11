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
import { ReadinessCard, type Readiness } from "@/components/app/agent-runtime/readiness";
import { Lock } from "@phosphor-icons/react";
import { useQuery } from "convex/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useContext, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogFooter, DialogHeader, DialogPopup, DialogTitle } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../convex/_generated/api";
import { AGENT_PROFILES } from "../../../../convex/lib/departments";

export type Entitlements = NonNullable<ReturnType<typeof useQuery<typeof api.billing.entitlements>>>;
export type AgentAccess = Entitlements["agents"][number];

/** The agent whose pages an address opens (the same rule as convex/lib/billing/entitlements.ts agentForPath). */
function agentForPath(pathname: string): string | null {
  return /^\/app\/agents\/([a-z-]+)/.exec(pathname)?.[1] ?? null;
}

export function useEntitlements(): Entitlements | undefined {
  const { companyId } = useCompany();
  return useQuery(api.billing.entitlements, { companyId });
}

/** Locked: visible, but this company's plan doesn't run it. */
export const isLocked = (access: AgentAccess | undefined | null) => access !== undefined && access !== null && (access.state === "upgrade" || access.state === "unavailable");

const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);

/** The short line under a locked agent's name. */
export function lockLabel(access: AgentAccess): string {
  if (access.state === "upgrade") return access.plan ? `Upgrade · ${access.plan.name}` : "Upgrade";
  if (access.state === "unavailable") return "Not on a plan right now";
  if (access.state === "not_released") return "Coming soon";
  if (access.state === "awaiting_setup") return "Finish setup";
  return access.label;
}

/** A small lock mark with its words, for a row or a card. */
export function LockMark({ access }: { access: AgentAccess }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-1 text-[11px] leading-none font-medium text-[#5d5878]">
      <Lock aria-hidden weight="bold" className="size-3 shrink-0" />
      <span className="truncate">{lockLabel(access)}</span>
    </span>
  );
}

type Open = (access: AgentAccess) => void;
const UpgradeContext = createContext<Open | null>(null);

/** Lets any locked agent anywhere open the one upgrade explanation. Mounted once around the workspace. */
export function UpgradeProvider({ children }: { children: React.ReactNode }) {
  const [shown, setShown] = useState<AgentAccess | null>(null);
  const entitlements = useEntitlements();
  return (
    <UpgradeContext.Provider value={setShown}>
      {children}
      <UpgradeDialog access={shown} plan={entitlements?.upgradePlan ?? null} onClose={() => setShown(null)} />
    </UpgradeContext.Provider>
  );
}

export function useUpgrade(): Open {
  const open = useContext(UpgradeContext);
  return open ?? (() => undefined);
}

/** The upgrade explanation: what a full-platform plan adds, with the plan and price from the live catalog. */
export function UpgradeDialog({ access, plan, onClose }: { access: AgentAccess | null; plan: Entitlements["upgradePlan"]; onClose: () => void }) {
  const { role } = useCompany();
  const target = access?.plan ?? plan;
  return (
    <Dialog open={access !== null} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogPopup className="bg-card sm:max-w-lg">
        {access ? (
          <>
            <DialogHeader>
              <DialogTitle>{access.state === "upgrade" ? "Expand your AI team" : `${access.name} isn't available yet`}</DialogTitle>
              <DialogDescription>
                {access.state === "upgrade"
                  ? "Add agents for sales, dispatch, customer follow-up and more with a full-platform plan."
                  : access.state === "unavailable"
                    ? `${access.name} isn't part of a plan on sale right now. Your Recruiter keeps working as usual.`
                    : `${access.name} hasn't been released yet. Nothing to buy: it will appear here when it's ready.`}
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-3 px-6 pb-2 text-sm text-muted-foreground">
              {access.state === "upgrade" && target ? (
                <p>
                  <span className="font-medium text-strong">{access.name}</span> is included with <span className="font-medium text-strong">{target.name}</span>, {usd(target.monthlyCents)} a month. Upgrading keeps everything in Recruiter, and you pay only the difference for the rest of this month, as billing shows before you confirm.
                </p>
              ) : null}
              <p>Records you already have stay yours to view and export.</p>
              {role !== "owner" ? <p>Only the company Owner can change the plan.</p> : null}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>
                Not now
              </Button>
              {access.state === "upgrade" && role === "owner" ? (
                <Button variant="default" render={<Link href="/app/settings/billing" onClick={onClose} />}>
                  Explore plans
                </Button>
              ) : null}
            </DialogFooter>
          </>
        ) : null}
      </DialogPopup>
    </Dialog>
  );
}

/**
 * Around every agent page: a page reached by its address for an agent outside the plan shows the upgrade
 * explanation instead, with a way to look at records made before (read and export only; the server refuses
 * any change). Nothing renders as available while the answer loads.
 */
export function AgentLockGate({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const agent = agentForPath(pathname);
  const entitlements = useEntitlements();
  const [viewing, setViewing] = useState<string | null>(null);
  if (!agent) return <>{children}</>;
  if (entitlements === undefined) return <Skeleton className="m-6 h-64 rounded-2xl" />;
  const access = entitlements.agents.find((row) => row.agent === agent);
  if (!access || !isLocked(access) || viewing === agent) {
    // On the agent's own overview, what it can do now and what stops more (components/app/agent-runtime/readiness.tsx).
    if (access && !isLocked(access) && pathname.replace(/\/+$/, "") === `/app/agents/${agent}`) {
      return (
        <>
          <div className="grid gap-3 px-4 pt-4 sm:px-6">
            <ReadinessCard agent={agent as Readiness["agent"]} />
            <OutcomesCard agent={agent as Readiness["agent"]} />
            <KnowledgeCard agent={agent as Readiness["agent"]} name={AGENT_PROFILES[agent as Readiness["agent"]]?.name ?? "This agent"} />
          </div>
          {children}
        </>
      );
    }
    return <>{children}</>;
  }
  return <LockedAgentPage access={access} plan={entitlements.upgradePlan} onView={() => setViewing(agent)} />;
}

export function LockedAgentPage({ access, plan, onView }: { access: AgentAccess; plan: Entitlements["upgradePlan"]; onView: () => void }) {
  const { role } = useCompany();
  const target = access.plan ?? plan;
  return (
    <main className="mx-auto grid w-full max-w-2xl gap-5 px-4 py-10 sm:px-6">
      <section aria-labelledby="locked-agent" className="grid gap-4 rounded-2xl border border-[#e7e3f5] bg-white p-6 shadow-[0_24px_60px_-48px_rgba(81,38,199,0.5)] sm:p-8">
        <span aria-hidden className="grid size-11 place-items-center rounded-full bg-[#eee8ff] text-[#6838ef]">
          <Lock weight="bold" className="size-5" />
        </span>
        <div className="grid gap-1.5">
          <p className="text-xs font-semibold tracking-[0.14em] text-[#5126c7] uppercase">{access.name}</p>
          <h1 id="locked-agent" className="font-heading text-2xl tracking-tight text-strong">
            {access.state === "upgrade" ? "Expand your AI team" : `${access.name} isn't on a plan right now`}
          </h1>
          <p className="text-[15px] text-muted-foreground">
            {access.state === "upgrade"
              ? `Add agents for sales, dispatch, customer follow-up and more with a full-platform plan.${target ? ` ${access.name} is included with ${target.name}.` : ""}`
              : "Your Recruiter keeps working as usual."}
          </p>
          {access.state === "upgrade" && role !== "owner" ? <p className="text-sm text-muted-foreground">Only the company Owner can change the plan.</p> : null}
        </div>
        <div className="flex flex-wrap gap-3">
          {access.state === "upgrade" && role === "owner" ? (
            <Button variant="default" size="lg" render={<Link href="/app/settings/billing" />}>
              Explore plans
            </Button>
          ) : null}
          <Button variant="outline" size="lg" render={<Link href="/app/agents/recruiter" />}>
            Back to Recruiter
          </Button>
        </div>
        <button type="button" onClick={onView} className="justify-self-start text-sm font-medium text-[#5126c7] underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-[#6838ef]">
          View records from before (read only)
        </button>
      </section>
    </main>
  );
}
