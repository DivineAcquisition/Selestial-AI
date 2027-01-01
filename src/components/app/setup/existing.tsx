"use client";

/**
 * "Review your company setup", for a company that never went through setup. It says what is on record and what the plan
 * allows right now, from the server's records, before offering anything. It never says the company is set up, never
 * offers to make again what is already there, and starting the review changes no record, permission or connection.
 */
import Link from "next/link";
import { useRouter } from "next/navigation";

import { AgentAvatar, type AgentId } from "@/components/app/agent";
import { FormError } from "@/components/app/form";
import { useBillingRefresh } from "@/components/app/billing/use-billing-refresh";
import { useCompany } from "@/components/app/company";
import { ArrowUpRight, RefreshCw } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { LANDING_PATH } from "@/lib/app/navigation";
import { BIG } from "@/components/app/white-glass";

import { OUTCOMES } from "../../../../convex/lib/setup/outcomes";
import type { Overview } from "./status-parts";

const day = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

/** The plan as billing's record has it, with the one thing to do when that isn't known or isn't enough. */
export function AccessLine({ access, compact = false }: { access: Overview["access"]; compact?: boolean }) {
  const { companyId } = useCompany();
  const { ask, checking, problem } = useBillingRefresh(companyId);
  return (
    <div className="grid gap-2 rounded-xl border border-border bg-card px-3.5 py-3 text-sm" data-access={access.state}>
      <p className="text-strong">
        <span className="font-medium">{access.words}</span>
        {access.trialEndsAt ? ` The trial ends ${day(access.trialEndsAt)}.` : ""}
        {access.verifiedAt && !compact ? <span className="text-muted-foreground"> Billing last checked {day(access.verifiedAt)}.</span> : null}
      </p>
      {access.action ? (
        <div className="flex flex-wrap gap-2">
          {access.action === "refresh" ? (
            <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" loading={checking} onClick={() => void ask({ force: true })}>
              <RefreshCw aria-hidden className="size-3.5" />
              Check my plan again
            </Button>
          ) : null}
          {access.action === "plans" || access.state === "unknown" ? (
            <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" render={<Link href="/app/settings/billing" />}>
              Compare plans
            </Button>
          ) : null}
          {access.action === "pay" ? (
            <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" render={<Link href="/app/settings/billing?tab=billing" />}>
              Settle the invoice
            </Button>
          ) : null}
          {access.action === "support" ? (
            <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" render={<Link href="/app/help" />}>
              Contact support
            </Button>
          ) : null}
        </div>
      ) : null}
      {problem ? <p role="alert" className="text-xs text-destructive-foreground">{problem}</p> : null}
    </div>
  );
}

export function ExistingCompany({ status, onBegin, busy, error }: { status: Overview | undefined; onBegin: () => void; busy: boolean; error: string | null }) {
  const router = useRouter();
  if (!status) return <Skeleton className="mx-auto my-16 h-80 max-w-2xl rounded-2xl" />;
  const locked = status.access.state !== "verified" && status.access.state !== "trial" && status.access.state !== "open";
  return (
    <main className="glass-canvas [--glass-left:0px] grid min-h-dvh content-start justify-items-center px-4 py-10 sm:py-16">
      <div className="grid w-full max-w-2xl gap-5 glass-card rounded-2xl p-5 sm:p-8">
        <header className="grid gap-1.5">
          <h1 className={`${BIG} sm:text-[2rem]`}>Review your company setup</h1>
          <p className="text-sm text-muted-foreground">{status.company.name} hasn’t been through setup. Here’s what’s on record today, and what your agents can do now.</p>
        </header>
        <AccessLine access={status.access} />
        <section className="grid gap-2" aria-labelledby="on-record">
          <h2 id="on-record" className="text-sm font-semibold text-strong">
            Already on record
          </h2>
          {status.onRecord.length ? (
            <ul className="grid gap-2">
              {status.onRecord.map((row) => (
                <li key={row.id} className="flex items-start gap-2.5 rounded-xl border border-border px-3.5 py-2.5 text-sm">
                  <AgentAvatar agent={OUTCOMES[row.id].agent as AgentId} size="xs" />
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs text-muted-foreground">{row.agentName}</span>
                    <span className="flex flex-wrap gap-x-3 gap-y-0.5">
                      {row.items.map((item) => (
                        <Link key={item.href + item.label} href={item.href} className="inline-flex min-h-9 items-center gap-1 rounded font-medium text-strong underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500 sm:min-h-0">
                          {item.label}
                          <ArrowUpRight className="size-3 text-muted-foreground" aria-hidden />
                        </Link>
                      ))}
                    </span>
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="rounded-xl bg-muted/40 px-3.5 py-3 text-sm text-muted-foreground">Nothing yet: no services, visits, customers or roles.</p>
          )}
        </section>
        <p className="text-sm text-muted-foreground">
          {locked
            ? "You can review your details and preview what each agent would prepare. Nothing is prepared until a plan is active."
            : "A review confirms your details and lets you choose what your agents prepare next."}{" "}
          Your services, jobs, clients, roles, connections, agreements and permissions stay exactly as they are.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" className="min-h-11" loading={busy} onClick={onBegin}>
            {locked ? "Review and preview" : "Review my setup"}
          </Button>
          <Button variant="outline" className="min-h-11" onClick={() => router.push(LANDING_PATH)}>
            Open workspace
          </Button>
        </div>
        <FormError message={error} />
      </div>
    </main>
  );
}
