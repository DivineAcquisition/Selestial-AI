"use client";

/**
 * How much each chosen agent may do on its own: the platform's three choices, with an example of each, over the real
 * permission for that agent's main action. These are the company's current settings; building changes none of them, and
 * every action is checked again when it would happen (consent, quiet hours, limits, pauses and stops).
 */
import { useQuery } from "convex/react";

import { AgentAvatar, type AgentId } from "@/components/app/agent";
import { useCompany } from "@/components/app/company";
import { PermissionRow, type Action } from "@/components/app/screens/agent-permissions";
import { ChevronDown, ShieldCheck } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../convex/_generated/api";
import { REGISTRY } from "../../../../convex/lib/setup/registry";
import type { OutcomeId } from "../../../../convex/lib/setup/outcomes";

const CHOICES = [
  { name: "Ask me first", example: "Sales writes the reply. You read it, then send, change or skip it." },
  { name: "Act and notify me", example: "Dispatch sends the reminder, and you get a note saying it did." },
  { name: "Act automatically", example: "Recruiter emails the application link. You can see it in Activity." },
];

export function Autonomy({ outcomes }: { outcomes: { id: OutcomeId; agent: string; agentName: string }[] }) {
  const { companyId } = useCompany();
  const permissions = useQuery(api.permissions.list, { companyId });
  const rows = outcomes.flatMap((row) => REGISTRY[row.id].permissions.map((key) => ({ ...row, action: permissions?.actions.find((item) => item.key === key) as Action | undefined })));
  return (
    <section className="grid gap-3 rounded-2xl border border-border bg-white p-4" aria-labelledby="control-heading">
      <div>
        <h2 id="control-heading" className="flex items-center gap-2 text-sm font-semibold text-strong">
          <ShieldCheck className="size-4 text-[#6838ef]" aria-hidden />
          You decide what your agents may do
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">Setup only prepares private drafts. It publishes, sends and spends nothing, and changes none of the settings below.</p>
      </div>
      <dl className="grid gap-2 text-sm sm:grid-cols-3">
        {CHOICES.map((choice) => (
          <div key={choice.name} className="rounded-xl bg-[#f7f5ff] px-3 py-2.5">
            <dt className="font-medium text-strong">{choice.name}</dt>
            <dd className="mt-0.5 text-xs text-muted-foreground">{choice.example}</dd>
          </div>
        ))}
      </dl>
      <details className="group rounded-xl border border-border">
        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl px-3 text-sm font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
          See and change each agent’s choice
          <ChevronDown className="ml-auto size-4 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
        </summary>
        <div className="border-t border-border px-3 py-1">
          {permissions === undefined ? (
            <Skeleton className="my-2 h-20" />
          ) : (
            rows.map((row) => (
              <div key={row.id} className="flex items-start gap-2 border-b border-border last:border-0">
                <span className="mt-3.5">
                  <AgentAvatar agent={row.agent as AgentId} size="xs" />
                </span>
                {row.action ? <ul className="min-w-0 flex-1">{<PermissionRow action={row.action} canEdit />}</ul> : <p className="py-3 text-sm text-muted-foreground">{row.agentName} has nothing to set here yet.</p>}
              </div>
            ))
          )}
        </div>
      </details>
    </section>
  );
}
