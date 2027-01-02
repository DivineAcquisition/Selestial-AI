"use client";

/**
 * Connecting Jobber, in six short steps (docs/integrations/jobber/phase-3.md): connect, confirm the business,
 * choose what comes over, choose the AI team's role, review, start. Owners never see OAuth, scopes or
 * webhooks: only what Selestial reads, who owns what, and what agents will and won't do.
 *
 * Only what is built is offered. Agents read and point things out. Following up on a quote, through Selestial's
 * own messaging, is off until the Owner turns it on in Agent permissions. Changes in Jobber are shown as not
 * available yet until each is verified (docs/integrations/jobber/phase-4.md), never as a switch that does nothing.
 */
import { useMutation } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { AgentAvatar } from "@/components/app/agent";
import { useCompany } from "@/components/app/company";
import { messageOf } from "@/components/app/form";
import { IntegrationMark } from "@/components/app/integration-mark";
import { ArrowLeft, ArrowRight, Building2, Check, ExternalLink, Lock, ShieldCheck } from "@/components/icons";
import { Button } from "@/components/ui/button";
import type { AgentId } from "@/lib/app/navigation";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { JobberStatus } from "./workspace";

export type Kind = "request" | "quote" | "job" | "invoice" | "user";
export type JobberAgent = "sales" | "dispatch" | "retention" | "care";

export const KIND_CHOICES: { id: Kind; label: string; detail: string }[] = [
  { id: "job", label: "Jobs and visits", detail: "Every visit of each job, recurring ones included, so the Calendar and Dispatch know who is where." },
  { id: "quote", label: "Quotes", detail: "Open and recent quotes, so Sales can see what's waiting on a client." },
  { id: "request", label: "Requests", detail: "New requests from clients, so none sit unanswered." },
  { id: "user", label: "Team members", detail: "Names and contact details, to match each one to a cleaner. Nothing is created without you." },
  { id: "invoice", label: "Invoices", detail: "Read only, for context. Never a Selestial invoice, charge or revenue." },
];

export const AGENT_CHOICES: { id: JobberAgent; avatar: AgentId; name: string; uses: string; needs: Kind[] }[] = [
  { id: "sales", avatar: "sales", name: "Sales", uses: "Spots quotes and requests that may need a follow-up.", needs: ["quote", "request"] },
  { id: "dispatch", avatar: "dispatch", name: "Dispatch", uses: "Spots upcoming visits with no one assigned, and keeps cleaners from being booked twice.", needs: ["job"] },
  { id: "retention", avatar: "retention", name: "Retention", uses: "Spots clients with nothing booked after their last visit, by how often they usually book.", needs: ["job"] },
  { id: "care", avatar: "customer-care", name: "Care", uses: "Links a client's concern to the visit it may be about.", needs: ["job"] },
];

const STEPS = ["Connect Jobber", "Confirm your business", "Choose what to bring over", "Your AI team's role", "Review your setup", "Start syncing"] as const;

const card = "rounded-3xl white-box p-5 sm:p-6";
const choice = "flex w-full items-start gap-3 rounded-xl border p-3.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500";

function Steps({ at }: { at: number }) {
  return (
    <ol className="mb-5 flex flex-wrap gap-x-4 gap-y-2" aria-label="Setup steps">
      {STEPS.map((label, index) => (
        <li key={label} className={cn("flex items-center gap-2 text-xs font-medium", index === at ? "text-strong" : index < at ? "text-brand-500 dark:text-brand-300" : "text-muted-foreground")} aria-current={index === at ? "step" : undefined}>
          <span className={cn("grid size-5 place-items-center rounded-full text-2xs", index < at ? "bg-brand-500 text-white" : index === at ? "bg-secondary text-secondary-foreground ring-1 ring-brand-500/40" : "bg-muted text-muted-foreground")}>{index < at ? <Check className="size-3" aria-hidden /> : index + 1}</span>
          <span className={cn(index !== at && "hidden sm:inline")}>{label}</span>
        </li>
      ))}
    </ol>
  );
}

function Checkbox({ on }: { on: boolean }) {
  return <span className={cn("mt-0.5 grid size-5 shrink-0 place-items-center rounded-md border", on ? "border-brand-500 bg-brand-500 text-white" : "border-border bg-background")}>{on ? <Check className="size-3.5" aria-hidden /> : null}</span>;
}

/** Steps 1 to 6. Before connecting, only step 1 is shown; Jobber's sign-in brings the Owner back to step 2. */
export function SetupFlow({ status }: { status: JobberStatus }) {
  const { companyId } = useCompany();
  const connect = useMutation(api.connectors.startJobber);
  const start = useMutation(api.jobberSync.start);
  const [step, setStep] = useState(status.connected ? 1 : 0);
  const [kinds, setKinds] = useState<Kind[]>(status.setup?.kinds ?? ["job", "quote", "request", "user", "invoice"]);
  const [agents, setAgents] = useState<JobberAgent[]>(status.setup?.agents ?? ["sales", "dispatch", "retention", "care"]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function act(run: () => Promise<unknown>) {
    setBusy(true);
    setError(null);
    try {
      await run();
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  const toggleKind = (id: Kind) => setKinds((list) => (list.includes(id) ? list.filter((k) => k !== id) : [...list, id]));
  const toggleAgent = (id: JobberAgent) => setAgents((list) => (list.includes(id) ? list.filter((a) => a !== id) : [...list, id]));
  const at = status.connected ? Math.max(step, 1) : 0;

  const nav = (next: string, ok = true) => (
    <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
      {at > 1 ? (
        <Button variant="ghost" size="sm" onClick={() => setStep(at - 1)}>
          <ArrowLeft className="size-3.5" aria-hidden />
          Back
        </Button>
      ) : (
        <span />
      )}
      <Button variant="primary" size="sm" disabled={!ok} onClick={() => setStep(at + 1)}>
        {next}
        <ArrowRight className="size-3.5" aria-hidden />
      </Button>
    </div>
  );

  return (
    <div>
      <Steps at={at} />
      {at === 0 ? (
        <section className={cn(card, "relative overflow-hidden bg-[radial-gradient(120%_140%_at_0%_0%,var(--brand-soft),transparent_55%),var(--card)]")}>
          <div className="flex items-center gap-3">
            <IntegrationMark id="jobber" size="md" />
            <div>
              <p className="text-xs font-semibold text-brand-300">Jobber</p>
              <h2 className="font-heading text-xl tracking-tight text-strong sm:text-2xl">Connect Jobber. Give your AI team the context to get to work.</h2>
            </div>
          </div>
          <p className="mt-3 max-w-2xl text-sm leading-relaxed text-muted-foreground">Keep running your business in Jobber. Selestial reads your clients, properties and work, so your agents know what&rsquo;s booked, what&rsquo;s waiting and who&rsquo;s going. Nothing moves out of Jobber.</p>
          <ul className="mt-4 grid gap-2 text-sm sm:grid-cols-3">
            {[
              ["Reads, doesn't change", "Selestial doesn't change anything in Jobber."],
              ["Nobody is contacted", "Connecting sends no texts or emails to anyone."],
              ["Disconnect any time", "You choose whether the records stay or go."],
            ].map(([title, body]) => (
              <li key={title} className="rounded-xl border border-border/80 bg-background/70 p-3">
                <p className="flex items-center gap-1.5 font-medium text-strong">
                  <ShieldCheck className="size-4 text-brand-500 dark:text-brand-300" aria-hidden />
                  {title}
                </p>
                <p className="mt-0.5 text-xs text-muted-foreground">{body}</p>
              </li>
            ))}
          </ul>
          {!status.canManage ? (
            <p className="mt-5 flex items-center gap-1.5 text-sm text-muted-foreground">
              <Lock className="size-3.5" aria-hidden />
              Only the Owner can connect Jobber.
            </p>
          ) : !status.available ? (
            <p className="mt-5 text-sm text-muted-foreground">Connecting Jobber isn&rsquo;t switched on for your account yet. A Jobber export works in Setup in the meantime.</p>
          ) : !status.invited ? (
            <div className="mt-5 rounded-xl border border-border bg-[#f8f9fc] p-4 text-sm dark:bg-muted/30">
              <p className="font-medium text-strong">Live Jobber sync is invite-only for now</p>
              <p className="mt-1 text-muted-foreground">It&rsquo;s open to a small number of businesses. You can still bring your clients and properties over from a Jobber export, and your AI team works from them the same way.</p>
              <Link href="/app/setup?step=records" className="mt-3 inline-flex h-8 items-center gap-1.5 rounded-lg bg-brand-500 px-3 text-xs font-semibold text-white shadow-sm hover:bg-[#5126c7] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500">
                Import a Jobber export
                <ArrowRight className="size-3.5" aria-hidden />
              </Link>
            </div>
          ) : (
            <div className="mt-5 flex flex-wrap items-center gap-3">
              <Button
                variant="primary"
                loading={busy}
                onClick={() =>
                  void act(async () => {
                    const { url } = await connect({ companyId, returnTo: window.location.origin, page: "jobber" });
                    window.location.assign(url);
                  })
                }
              >
                <ExternalLink className="size-4" aria-hidden />
                Connect Jobber
              </Button>
              <span className="text-xs text-muted-foreground">You&rsquo;ll sign in to Jobber and come straight back.</span>
            </div>
          )}
        </section>
      ) : null}

      {at === 1 ? (
        <section className={card}>
          <h2 className="font-heading text-lg tracking-tight text-strong">Is this your business?</h2>
          <p className="mt-1 text-sm text-muted-foreground">Jobber confirmed which account you signed in to.</p>
          <div className="mt-4 flex items-center gap-3 rounded-xl border border-brand-500/30 bg-brand-soft/60 p-4">
            <span className="grid size-10 place-items-center rounded-xl bg-card text-brand-500 dark:text-brand-300 shadow-sm">
              <Building2 className="size-5" aria-hidden />
            </span>
            <div>
              <p className="font-medium text-strong">{status.account ?? "Your Jobber account"}</p>
              <p className="text-xs text-muted-foreground">Connected to this Selestial company only.</p>
            </div>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">Not the right business? Disconnect below, then sign in to Jobber with the right account.</p>
          {nav("Yes, this is my business")}
        </section>
      ) : null}

      {at === 2 ? (
        <section className={card}>
          <h2 className="font-heading text-lg tracking-tight text-strong">What should come over?</h2>
          <p className="mt-1 text-sm text-muted-foreground">The last 12 months and everything upcoming. Clients and their properties always come, because everything else belongs to them.</p>
          <div className="mt-4 grid gap-2">
            <div className={cn(choice, "cursor-default border-brand-500/30 bg-surface-canvas")}>
              <Checkbox on />
              <span>
                <span className="block text-sm font-medium text-strong">Clients and properties</span>
                <span className="block text-xs text-muted-foreground">Become Selestial clients. Anyone who might already be here is held for you to decide, never merged on a guess.</span>
              </span>
            </div>
            {KIND_CHOICES.map((item) => (
              <button key={item.id} type="button" role="checkbox" aria-checked={kinds.includes(item.id)} onClick={() => toggleKind(item.id)} className={cn(choice, kinds.includes(item.id) ? "border-brand-500/40 bg-brand-soft/40" : "border-border hover:bg-muted/50")}>
                <Checkbox on={kinds.includes(item.id)} />
                <span>
                  <span className="block text-sm font-medium text-strong">{item.label}</span>
                  <span className="block text-xs text-muted-foreground">{item.detail}</span>
                </span>
              </button>
            ))}
          </div>
          <p className="mt-3 text-xs text-muted-foreground">You can add more later. Contact details from Jobber are never treated as permission to text or email anyone.</p>
          {nav("Next")}
        </section>
      ) : null}

      {at === 3 ? (
        <section className={card}>
          <h2 className="font-heading text-lg tracking-tight text-strong">What should your AI team do with it?</h2>
          <p className="mt-1 text-sm text-muted-foreground">Agents read your Jobber records and point out what needs you. They don&rsquo;t contact anyone or change Jobber.</p>
          <div className="mt-4 grid gap-2 sm:grid-cols-2">
            {AGENT_CHOICES.map((agent) => {
              const missing = agent.needs.every((k) => !kinds.includes(k));
              const on = agents.includes(agent.id) && !missing;
              return (
                <button key={agent.id} type="button" role="checkbox" aria-checked={on} disabled={missing} onClick={() => toggleAgent(agent.id)} className={cn(choice, on ? "border-brand-500/40 bg-brand-soft/40" : "border-border hover:bg-muted/50", missing && "cursor-not-allowed opacity-60")}>
                  <Checkbox on={on} />
                  <AgentAvatar agent={agent.avatar} size="sm" />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-strong">{agent.name}</span>
                    <span className="block text-xs text-muted-foreground">{missing ? `Needs ${agent.needs.map((k) => KIND_CHOICES.find((c) => c.id === k)!.label.toLowerCase()).join(" or ")} to come over.` : agent.uses}</span>
                  </span>
                </button>
              );
            })}
          </div>
          <div className="mt-4 rounded-xl border border-border bg-[#f8f9fc] p-4 text-sm dark:bg-muted/30">
            <p className="font-medium text-strong">How much they may do</p>
            <ul className="mt-2 grid gap-1.5 text-xs">
              <li className="flex items-center gap-2 text-strong">
                <Check className="size-3.5 text-brand-500 dark:text-brand-300" aria-hidden />
                Read your records and point out what needs you
              </li>
              <li className="flex items-center gap-2 text-strong">
                <Check className="size-3.5 text-brand-500 dark:text-brand-300" aria-hidden />
                Follow up on new open quotes by Selestial text or email: off until you turn it on
              </li>
              <li className="flex items-center gap-2 text-muted-foreground">
                <Lock className="size-3.5" aria-hidden />
                Make changes in Jobber, like assigning or moving a visit: not available yet
              </li>
            </ul>
            <p className="mt-2 text-xs text-muted-foreground">You choose in Agent permissions whether each one asks you first or goes ahead and tells you. Quotes that are already old when you connect are never followed up by an agent. Changes in Jobber come once each one is confirmed to work safely.</p>
          </div>
          {nav("Next")}
        </section>
      ) : null}

      {at === 4 ? (
        <section className={card}>
          <h2 className="font-heading text-lg tracking-tight text-strong">Review your setup</h2>
          <dl className="mt-4 grid gap-3 text-sm sm:grid-cols-2">
            {[
              ["Coming over", ["Clients and properties", ...KIND_CHOICES.filter((c) => kinds.includes(c.id)).map((c) => c.label)].join(", ")],
              ["Your AI team", AGENT_CHOICES.filter((a) => agents.includes(a.id) && a.needs.some((k) => kinds.includes(k))).map((a) => a.name).join(", ") || "No agents. Records still come over."],
              ["Who owns what", "Jobber keeps owning your existing jobs, visits, quotes and invoices. Change them in Jobber; Selestial picks up the change within minutes."],
              ["Messages", "Nothing is sent. Agents point things out; you decide what happens next."],
              ["History", "The last 12 months and everything upcoming. Old work gives agents context. It doesn't start a pile of follow-ups."],
              ["Your calendar", "Jobber visits appear in Selestial's Calendar, and Dispatch won't book a linked cleaner where Jobber already has them."],
            ].map(([title, body]) => (
              <div key={title} className="rounded-xl border border-border p-3.5">
                <dt className="text-xs font-semibold text-brand-300">{title}</dt>
                <dd className="mt-1 text-strong">{body}</dd>
              </div>
            ))}
          </dl>
          {nav("Looks right")}
        </section>
      ) : null}

      {at === 5 ? (
        <section className={cn(card, "text-center")}>
          <h2 className="font-heading text-xl tracking-tight text-strong">Ready to bring Jobber in</h2>
          <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">This runs in the background. Large accounts can take a while; you can leave this page.</p>
          {!status.planReady ? (
            <p className="mx-auto mt-4 max-w-md rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 p-3 text-sm text-strong">
              Keeping Jobber in sync is part of Operate. <a href="/app/settings/billing" className="font-medium text-brand-500 dark:text-brand-300 underline-offset-4 hover:underline">Choose Operate in Plan &amp; Usage</a> to start.
            </p>
          ) : null}
          <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
            <Button variant="ghost" size="sm" onClick={() => setStep(4)}>
              <ArrowLeft className="size-3.5" aria-hidden />
              Back
            </Button>
            <Button variant="primary" loading={busy} disabled={!status.canManage || !status.planReady} onClick={() => void act(() => start({ companyId, kinds, agents: agents.filter((a) => AGENT_CHOICES.find((c) => c.id === a)!.needs.some((k) => kinds.includes(k))) }))}>
              Start syncing
              <ArrowRight className="size-4" aria-hidden />
            </Button>
          </div>
          {!status.canManage ? <p className="mt-3 text-xs text-muted-foreground">Only the Owner can start syncing.</p> : null}
        </section>
      ) : null}

      {error ? (
        <p role="alert" className="mt-3 text-sm text-destructive-foreground">
          {error}
        </p>
      ) : null}
    </div>
  );
}
