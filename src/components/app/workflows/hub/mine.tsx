"use client";

/** Every workflow the company has, in one table: its own, and the five Selestial built. */
import { useMutation } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { EmptyState, ListSearch, NoMatches } from "@/components/app/agentic";
import { ActionMenu, type MenuAction } from "@/components/app/clients/menu";
import { useCompany } from "@/components/app/company";
import { Badge } from "@/components/ui/badge";
import { Select } from "@/components/ui/selection";
import { messageOf } from "@/lib/app/request-error";
import { choicesIn, filterRows, STATUS_FILTERS, withQuery, type HubRow, type ListFilters } from "@/lib/app/studio/hub";
import { workflowHref, WORKFLOWS_PATH } from "@/lib/app/workflows";
import { useWorkflowControls } from "@/components/app/workflows/studio/controls";

import { api } from "../../../../../convex/_generated/api";

const day = (at: number, timezone: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(at));

export function MyWorkflows({ rows, filters, setFilters, powers, here, partial }: { rows: readonly HubRow[]; filters: ListFilters; setFilters: (patch: Partial<ListFilters>) => void; powers: readonly string[]; here: string; /** Said when part of the list couldn't load. */ partial: string | null }) {
  const { companyId, timezone } = useCompany();
  const router = useRouter();
  const create = useMutation(api.workflowStudio.create);
  const controls = useWorkflowControls();
  const [error, setError] = useState<string | null>(null);
  const shown = filterRows(rows, filters);
  const { agents, triggers } = choicesIn(rows);
  const clear = () => setFilters({ q: "", agent: "", status: "", trigger: "" });

  const actionsFor = (row: HubRow): MenuAction[] => {
    if (!row.id) return [{ label: `Open in ${row.agents[0].name}’s Playbook`, href: row.href }, { label: "See what’s inside", href: `${WORKFLOWS_PATH}${withQuery("", { view: "runs" })}#built-in` }];
    const id = row.id;
    return [
      { label: "Open", href: row.href },
      { label: "See its runs", href: `${WORKFLOWS_PATH}${withQuery("", { view: "runs", workflow: id })}` },
      ...(powers.includes("draft") ? [{ label: "Make a copy", onSelect: () => void create({ companyId, copyOf: id }).then((made) => router.push(workflowHref(made.id, { from: here })), (caught: unknown) => setError(messageOf(caught))) }] : []),
      ...controls.actionsFor({ id, name: row.name, state: row.state === "playbook" ? "draft" : row.state, runs: row.runs }, powers),
    ];
  };

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-2">
        <ListSearch label="Search workflows" placeholder="Search by name, agent or what starts it" value={filters.q} onChange={(q) => setFilters({ q })} className="sm:max-w-none sm:min-w-60" />
        <div className="flex w-full min-w-0 gap-2 sm:w-auto sm:flex-[1_1_24rem] [&>*]:min-w-0 [&>*]:flex-1">
          <Select aria-label="Agent" density="compact" value={filters.agent || null} emptyLabel="Any agent" placeholder="Any agent" options={agents} onValueChange={(agent) => setFilters({ agent: agent ?? "" })} />
          <Select aria-label="Status" density="compact" value={filters.status || null} emptyLabel="Any status" placeholder="Any status" options={STATUS_FILTERS} onValueChange={(status) => setFilters({ status: status ?? "" })} />
          <Select aria-label="Starts when" density="compact" value={filters.trigger || null} emptyLabel="Any start" placeholder="Any start" options={triggers} onValueChange={(trigger) => setFilters({ trigger: trigger ?? "" })} />
        </div>
      </div>
      {partial ? <p className="rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-4 py-2 text-xs text-strong">{partial}</p> : null}
      {error ? (
        <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-2 text-xs text-destructive-foreground">
          {error}
        </p>
      ) : null}
      {controls.said ? (
        <p role="status" className="rounded-xl border border-border bg-muted/60 px-4 py-2 text-xs text-strong">
          {controls.said.words}
        </p>
      ) : null}
      {rows.length === 0 ? (
        <EmptyState title="No workflows yet" detail="Describe one above, start from scratch, or use a template." />
      ) : shown.length === 0 ? (
        <NoMatches onClear={clear} />
      ) : (
        <div className="overflow-hidden rounded-2xl white-box">
          <table className="w-full text-left text-sm" aria-label="Workflows">
            <thead className="border-b border-border bg-muted/40 text-xs text-muted-foreground max-md:sr-only">
              <tr>
                <th scope="col" className="px-4 py-2 font-medium">
                  Name
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Agent
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Status
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Inside now
                </th>
                <th scope="col" className="px-3 py-2 font-medium">
                  Last activity
                </th>
                <th scope="col" className="w-12 px-2 py-2">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {shown.map((row) => (
                <tr key={row.key} className="group border-b border-line-subtle last:border-0 hover:bg-state-hover max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-y-1 max-md:px-4 max-md:py-3">
                  <th scope="row" className="max-w-0 font-normal max-md:max-w-none md:w-[42%] md:px-4 md:py-3">
                    <Link href={row.href} className="font-medium break-words text-strong underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
                      {row.name}
                    </Link>
                    <span className="block text-xs break-words text-muted-foreground md:truncate">{row.trigger}</span>
                  </th>
                  <td className="text-xs text-muted-foreground max-md:order-3 md:px-3 md:py-3 md:text-sm">{row.agents.length ? row.agents.map((agent) => agent.name).join(" → ") : "No agent yet"}</td>
                  <td className="max-md:order-4 max-md:justify-self-end md:px-3 md:py-3">
                    <Badge variant={row.status.tone}>{row.status.label}</Badge>
                    {row.status.more ? <span className="mt-0.5 block text-xs text-muted-foreground">{row.status.more}</span> : null}
                  </td>
                  <td className="text-xs tabular-nums max-md:order-5 md:px-3 md:py-3 md:text-right md:text-sm">
                    {row.inside ? (
                      <span className="text-strong">
                        {row.inside}
                        {row.insideMore ? "+" : ""}
                        <span className="md:hidden"> inside</span>
                      </span>
                    ) : (
                      <span className="text-muted-foreground max-md:hidden">0</span>
                    )}
                    {row.needsPerson ? <span className="text-xs text-warning-foreground md:block"> {row.needsPerson} with you</span> : null}
                  </td>
                  <td className="text-xs text-muted-foreground max-md:order-6 max-md:justify-self-end md:px-3 md:py-3">{row.last ? `${row.last.what === "ran" ? "Ran" : "Edited"} ${day(row.last.at, timezone)}` : row.id ? "" : "Built by Selestial"}</td>
                  <td className="max-md:order-2 max-md:justify-self-end md:px-2 md:py-2">
                    <ActionMenu label={`More for ${row.name}`} actions={actionsFor(row)} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {controls.element}
    </div>
  );
}
