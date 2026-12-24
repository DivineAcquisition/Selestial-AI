"use client";

/**
 * Key health (/staff/keys): whether each provider key on this backend works, from one harmless check per key
 * (convex/lib/keyHealth.ts). Verdicts and short words only: no key or provider answer is shown or stored.
 */
import { useMutation, useQuery } from "convex/react";

import { FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../convex/_generated/api";

type State = "passed" | "failed" | "warning" | "not_set" | "untestable";

const STATE: Record<State, { label: string; variant: "success" | "error" | "warning" | "outline" | "info" }> = {
  // The provider took the key. That says nothing about any company's access or a delivery: the evidence line does.
  passed: { label: "Key accepted", variant: "success" },
  failed: { label: "Broken", variant: "error" },
  warning: { label: "Couldn't confirm", variant: "warning" },
  not_set: { label: "Not set", variant: "outline" },
  untestable: { label: "Set, not proven", variant: "info" },
};

const GROUPS: { id: string; label: string }[] = [
  { id: "ai", label: "AI" },
  { id: "email_texting", label: "Email and texting" },
  { id: "money", label: "Money" },
  { id: "google", label: "Google" },
  { id: "crm", label: "CRM, scheduling and ads" },
  { id: "platform", label: "Sign-in and sealing keys" },
  { id: "webhooks", label: "Webhook signing secrets" },
];

const ORDER: State[] = ["failed", "warning", "passed", "untestable", "not_set"];

export function KeyHealthPage() {
  const data = useQuery(api.keyHealth.latest, {});
  const start = useMutation(api.keyHealth.start);
  const { busy, error, run } = useRun();
  const latest = data?.run ?? null;
  const running = latest?.status === "running";
  const counts = latest ? ORDER.map((state) => ({ state, n: latest.results.filter((row) => row.state === state).length })).filter((row) => row.n) : [];

  return (
    <>
      <PageHeader
        title="Key health"
        lead="Whether each provider key on this backend actually works. Each check makes one harmless request that only reads, or that the provider refuses before acting: nothing is sent, bought, charged or changed, and no key is shown or stored."
        actions={
          data?.allowed === false ? null : (
            <Button loading={busy || running} onClick={() => void run(() => start({}))}>
              {running ? "Checking…" : "Check all keys"}
            </Button>
          )
        }
      />
      <FormError message={error} />
      {data === undefined ? (
        <Skeleton className="h-48" />
      ) : data.allowed === false ? (
        <Panel flush>
          <p className="p-4 text-sm text-muted-foreground sm:p-5">Key health is for admins: each check calls every outside provider with this backend&apos;s keys. Ask an admin to run it.</p>
        </Panel>
      ) : !latest ? (
        <Panel flush>
          <p className="p-4 text-sm text-muted-foreground sm:p-5">No check has run on this backend yet. Check all keys to see which work.</p>
        </Panel>
      ) : (
        <div className="grid gap-4">
          <p className="text-sm text-muted-foreground">
            {data.environment === "production" ? "Live backend" : data.environment === "non_production" ? "Test backend" : "Backend"} · {latest.status === "stopped" ? "The last check didn't finish. Run it again." : running ? "Checking now…" : `Checked ${new Date(latest.finishedAt ?? latest.startedAt).toLocaleString()}`}
            {counts.length ? " · " : ""}
            {counts.map((row) => `${row.n} ${STATE[row.state].label.toLowerCase()}`).join(", ")}
          </p>
          {GROUPS.map((group) => {
            const rows = latest.results.filter((row) => row.group === group.id).sort((a, b) => ORDER.indexOf(a.state) - ORDER.indexOf(b.state));
            if (!rows.length) return null;
            return (
              <Panel key={group.id} title={group.label}>
                <ul className="divide-y divide-border">
                  {rows.map((row) => (
                    <li key={row.key} className="grid gap-1 px-4 py-3 text-sm sm:grid-cols-[9rem_1fr] sm:gap-3 sm:px-5">
                      <div>
                        <Badge variant={STATE[row.state].variant} size="sm">
                          {STATE[row.state].label}
                        </Badge>
                      </div>
                      <div className="min-w-0">
                        <p className="font-medium text-strong">{row.label}</p>
                        <p className="text-muted-foreground">{row.detail}</p>
                        {data.evidence[row.key] ? (
                          <p className="text-strong">
                            <span className="text-muted-foreground">In use: </span>
                            {data.evidence[row.key].words}
                            {data.evidence[row.key].at !== null ? `: ${new Date(data.evidence[row.key].at!).toLocaleString()}` : ""}
                          </p>
                        ) : null}
                        <p className="mt-0.5 font-mono text-xs text-muted-foreground">{row.names.join(" · ")}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              </Panel>
            );
          })}
        </div>
      )}
    </>
  );
}
