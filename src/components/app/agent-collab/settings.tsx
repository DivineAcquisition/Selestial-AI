"use client";

/**
 * Settings › Agent permissions › Agents working together: whether agents may ask each other and wait for the answer, what one piece of
 * shared work may cost, and what the person hears about. It is only here once the company has it. Each agent's own
 * permissions and approvals stay as they are: nothing here lets an agent do more.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";

import { AgentAvatar, type AgentId } from "@/components/app/agent";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Select } from "@/components/ui/selection";
import { SwitchRow } from "@/components/ui/selection/switch";

import { api } from "../../../../convex/_generated/api";
import { CONVERSATIONS_PATH } from "./words";

const BUDGETS = [0.25, 0.5, 1, 2, 3];
const dollars = (amount: number) => `$${amount.toFixed(2)}`;

export function CollaborationSettings() {
  const { companyId, role } = useCompany();
  const settings = useQuery(api.agentCollabWork.settings, role === "office" ? "skip" : { companyId });
  const save = useMutation(api.agentCollabWork.saveSettings);
  const { busy, error, run } = useRun();
  // Switched off for this company by Selestial: nothing to choose, so nothing is shown.
  if (!settings?.rolledOut) return null;
  const locked = !settings.mayChange;
  const away = settings.agents.filter((row) => !row.ok);
  const budgets = [...new Set([...BUDGETS.filter((amount) => amount <= settings.maxBudgetDollars), settings.budgetDollars])].sort((a, b) => a - b);
  return (
    <section aria-labelledby="agents-together" className="grid gap-5 rounded-2xl border border-border bg-card p-4 sm:p-5">
      <div className="max-w-2xl">
        <h2 id="agents-together" className="text-base font-semibold text-strong">
          Agents working together
        </h2>
        <p className="text-sm text-muted-foreground">
          One agent can ask another, wait for the answer and go on with your request. Each keeps its own permissions and approvals.{" "}
          <Link href={CONVERSATIONS_PATH} className="font-medium text-brand-600 underline-offset-2 hover:underline dark:text-brand-300">
            See what they asked
          </Link>
        </p>
      </div>
      <SwitchRow
        title="Let agents ask each other"
        description="Off: nothing new is asked or passed on. Open questions are kept and go on when it is back on, and approvals already waiting are decided as before."
        checked={!settings.stopped}
        onChange={(on) => void run(async () => void (await save({ companyId, stopped: !on })))}
        disabled={busy}
        readOnly={locked}
        effect="immediate"
        consequence={settings.platformStopped ? "Selestial has paused this for every company. Your choice is kept for when it is back." : settings.stopped ? "Agents work alone. One can still hand another a task without waiting for its answer." : undefined}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="grid content-start gap-1.5">
          <p id="collab-budget" className="text-sm font-medium text-strong">
            Model budget for one request
          </p>
          <Select aria-labelledby="collab-budget" value={String(settings.budgetDollars)} onValueChange={(value) => (value ? void run(async () => void (await save({ companyId, budgetDollars: Number(value) }))) : undefined)} disabled={busy || locked} options={budgets.map((amount) => ({ value: String(amount), label: dollars(amount) }))} />
          <p className="text-xs text-muted-foreground">For everything under one request: every question, retry and answer, at most {settings.runs} agent runs. Used up, the agents stop and say what is missing.</p>
        </div>
        <div className="grid content-start gap-1.5">
          <p id="collab-notify" className="text-sm font-medium text-strong">
            Tell the person who asked
          </p>
          <Select
            aria-labelledby="collab-notify"
            value={settings.notify}
            onValueChange={(value) => (value ? void run(async () => void (await save({ companyId, notify: value }))) : undefined)}
            disabled={busy || locked}
            options={[
              { value: "decisions" as const, label: "Only when they are needed" },
              { value: "updates" as const, label: "Also when it is finished" },
            ]}
          />
          <p className="text-xs text-muted-foreground">In Selestial only. Everything else stays in the conversation itself.</p>
        </div>
      </div>
      {away.length ? (
        <div className="grid gap-2">
          <p className="text-sm font-medium text-strong">Can&rsquo;t answer right now</p>
          <ul className="grid gap-1.5">
            {away.map((row) => (
              <li key={row.agent} className="flex items-start gap-2 text-sm">
                <AgentAvatar agent={row.agent as AgentId} size="xs" className="mt-0.5" />
                <span className="text-muted-foreground">
                  <span className="font-medium text-strong">{row.name}:</span> {row.why}
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">Asked anyway, the agent hears this at once and says so instead of waiting.</p>
        </div>
      ) : null}
      {locked ? <p className="text-xs text-muted-foreground">Only the company&rsquo;s Owner can change these.</p> : null}
      <FormError message={error} />
    </section>
  );
}
