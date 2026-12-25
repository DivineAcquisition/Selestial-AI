"use client";

/**
 * HQ › Sales › Settings › Bookings: iClosed and GoHighLevel connection health, sync problems and webhook
 * deliveries that couldn't be verified (convex/acquisitionWorkspace.ts issues).
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";

import { FormError, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ListSkeleton, formatWhen } from "@/components/staff/ui";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { CALENDAR_NAMES } from "../../../../convex/lib/prospects/pipeline";

export function BookingHealth() {
  const data = useQuery(api.acquisitionWorkspace.issues, {});
  const retryAll = useMutation(api.acquisitionWorkspace.retryProblemSyncs);
  const { run, busy, error } = useRun();
  if (!data) return <ListSkeleton />;
  const config = [
    { ok: data.configured.iclosedKey, words: "ICLOSED_API_KEY (server-side, Convex)" },
    { ok: data.configured.iclosedWebhookSecret, words: "ICLOSED_WEBHOOK_SECRET (the key in iClosed's webhook address)" },
    ...(data.highLevel ? [{ ok: data.configured.ghl, words: "GHL_PRIVATE_INTEGRATION_TOKEN and GHL_LOCATION_ID" }] : []),
  ];
  const health = (name: string, h: { lastOkAt?: number; lastErrorAt?: number; lastError?: string; lastWebhookAt?: number }) => {
    const failing = h.lastErrorAt !== undefined && (h.lastOkAt === undefined || h.lastErrorAt > h.lastOkAt);
    return (
      <div className={cn("rounded-xl border p-4", failing ? "border-warning/45" : "border-border")}>
        <p className="text-sm font-semibold text-strong">{name}</p>
        <p className="mt-1 text-xs text-muted-foreground">
          {h.lastOkAt ? `Last success ${formatWhen(h.lastOkAt)}` : "No successful call yet"}
          {h.lastWebhookAt ? ` · last webhook ${formatWhen(h.lastWebhookAt)}` : ""}
        </p>
        {failing ? <p className="mt-2 text-sm text-warning-foreground">{h.lastError}</p> : null}
      </div>
    );
  };
  return (
    <div className="grid gap-5">
      <Panel title="Connection health">
        <div className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5">
          {health("Cal.com", data.health.cal ?? {})}
          {health("iClosed", data.health.iclosed)}
          {data.highLevel ? health("GoHighLevel", data.health.ghl) : null}
        </div>
        <ul className="grid gap-1.5 border-t border-border px-4 py-4 text-sm sm:px-5">
          {config.map((item) => (
            <li key={item.words} className="flex items-center gap-2">
              <Badge size="sm" variant={item.ok ? "success" : "warning"}>{item.ok ? "Set" : "Missing"}</Badge>
              <span className="text-muted-foreground">{item.words}</span>
            </li>
          ))}
        </ul>
        {data.ghlMissing && data.ghlMissing.length ? (
          <div className="border-t border-border px-4 py-4 text-sm sm:px-5">
            <p className="font-medium text-strong">GoHighLevel setup still missing</p>
            <ul className="mt-1 list-disc pl-5 text-muted-foreground">
              {data.ghlMissing.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ) : null}
      </Panel>
      {data.highLevel ? (
        <Panel
          title="Sync problems"
          action={
            data.jobs.length ? (
              <Button size="xs" variant="outline" disabled={busy} onClick={() => void run(() => retryAll({}))}>
                Retry all
              </Button>
            ) : null
          }
        >
          {error ? (
            <div className="px-4 pt-4 sm:px-5">
              <FormError message={error} />
            </div>
          ) : null}
          {data.jobs.length === 0 ? (
            <p className="p-5 text-sm text-muted-foreground">No GoHighLevel sync needs attention.</p>
          ) : (
            <ul className="divide-y divide-border">
              {data.jobs.map((job) => (
                <li key={job.id} className="grid gap-1 px-4 py-3 text-sm sm:px-5">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant={job.state === "failed" ? "error" : "warning"}>{job.state === "failed" ? "Failed" : "Needs attention"}</Badge>
                    <span className="font-medium text-strong">{job.prospect?.company ?? job.prospect?.name ?? job.prospect?.email ?? "Prospect"}</span>
                    <span className="text-xs text-muted-foreground">{job.attempts} tries · {formatWhen(job.updatedAt)}</span>
                  </div>
                  <p className="text-muted-foreground">{job.error}</p>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      ) : null}
      <Panel title="Bookings waiting for a person">
        {data.inbox.length === 0 ? (
          <p className="p-5 text-sm text-muted-foreground">None. iClosed deliveries that couldn’t be verified are retried every 15 minutes; a Cal.com booking listed here needs someone to look.</p>
        ) : (
          <ul className="divide-y divide-border">
            {data.inbox.map((row) => (
              <li key={row.id} className="px-4 py-3 text-sm sm:px-5">
                <span className="font-medium text-strong">{CALENDAR_NAMES[row.provider]} · {row.kind}</span> <span className="text-xs text-muted-foreground">{formatWhen(row.at)}</span>
                <p className="text-muted-foreground">{row.detail}</p>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      {data.suggested.length ? (
        <Panel title="Possible account matches to confirm">
          <ul className="divide-y divide-border">
            {data.suggested.map((row) => (
              <li key={row.prospect.id} className="px-4 py-3 text-sm sm:px-5">
                {row.prospect.email} may be the paying account <span className="font-medium text-strong">{row.companyName}</span>.{" "}
                <Link href={`/sales/contacts/${row.prospect.id}`} className="underline underline-offset-4">
                  Open the contact to confirm
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </div>
  );
}
