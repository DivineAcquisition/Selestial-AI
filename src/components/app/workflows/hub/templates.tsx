"use client";

/** Starting points for a cleaning company. Using one makes a draft: nothing runs until it is tested and published. */
import { useMutation } from "convex/react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { ListSearch, NoMatches } from "@/components/app/agentic";
import { useCompany } from "@/components/app/company";
import { Button } from "@/components/ui/button";
import { messageOf } from "@/lib/app/request-error";
import { workflowHref } from "@/lib/app/workflows";

import { api } from "../../../../../convex/_generated/api";
import { AGENT_LABELS, triggerOf } from "../../../../../convex/lib/workflows/custom/catalog";
import { agentsOf } from "../../../../../convex/lib/workflows/custom/describe";
import { TEMPLATE_GROUPS, TEMPLATES, type Template } from "../../../../../convex/lib/workflows/custom/templates";

export function Templates({ q, setQ, canDraft, here }: { q: string; setQ: (q: string) => void; canDraft: boolean; here: string }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const create = useMutation(api.workflowStudio.create);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const found = TEMPLATES.filter((row) => words.every((word) => `${row.name} ${row.description} ${row.group}`.toLowerCase().includes(word)));
  const ready = found.filter((row): row is Extract<Template, { status: "ready" }> => row.status === "ready");
  const later = found.filter((row): row is Extract<Template, { status: "future" }> => row.status === "future");
  const start = (template: string) => {
    setBusy(template);
    setError(null);
    create({ companyId, template }).then(
      (made) => router.push(workflowHref(made.id, { from: here })),
      (caught: unknown) => {
        setBusy(null);
        setError(messageOf(caught));
      },
    );
  };
  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">Each one makes a draft of your own to change, test and publish.</p>
        <ListSearch label="Search templates" placeholder="Search templates" value={q} onChange={setQ} />
      </div>
      {error ? (
        <p role="alert" className="rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-2 text-xs text-destructive-foreground">
          {error}
        </p>
      ) : null}
      {found.length ? null : <NoMatches onClear={() => setQ("")} />}
      {TEMPLATE_GROUPS.map((group) => {
        const rows = ready.filter((row) => row.group === group);
        return rows.length ? (
          <section key={group} aria-label={group} className="grid gap-2">
            <h2 className="text-sm font-semibold text-strong">{group}</h2>
            <ul className="grid gap-3 @2xl/main:grid-cols-2 @5xl/main:grid-cols-3">
              {rows.map((row) => (
                <li key={row.key} className="grid content-between gap-3 rounded-2xl border border-border bg-card p-4">
                  <div className="grid gap-1">
                    <h3 className="text-sm font-semibold text-strong">{row.name}</h3>
                    <p className="text-sm text-muted-foreground">{row.description}</p>
                  </div>
                  <div className="flex items-end justify-between gap-3">
                    <p className="text-xs text-muted-foreground">
                      {triggerOf(row.definition.trigger.key)?.label}
                      <br />
                      {agentsOf(row.definition).map((key) => AGENT_LABELS[key] ?? key).join(" → ") || "Your team"} · {row.definition.steps.filter((step) => step.kind !== "end").length} steps
                    </p>
                    {canDraft ? (
                      <Button size="sm" variant="outline" loading={busy === row.key} disabled={busy !== null} onClick={() => start(row.key)} aria-label={`Use the template “${row.name}”`}>
                        Use it
                      </Button>
                    ) : null}
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null;
      })}
      {later.length ? (
        <section aria-label="Not ready yet" className="grid gap-2">
          <h2 className="text-sm font-semibold text-strong">Not ready yet</h2>
          <p className="text-xs text-muted-foreground">These need something Selestial can’t do in a workflow today, so they can’t be started.</p>
          <ul className="grid gap-2 @3xl/main:grid-cols-2">
            {later.map((row) => (
              <li key={row.key} className="grid gap-0.5 rounded-xl border border-dashed border-border px-4 py-3 text-sm">
                <h3 className="font-medium text-strong">{row.name}</h3>
                <p className="text-xs text-muted-foreground">
                  {row.description} {row.needs}
                </p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
