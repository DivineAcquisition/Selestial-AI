"use client";

/**
 * Staff › Operations › Testing Center (convex/testingCenter.ts): what each advertised action and integration has going
 * for it, the sandbox checks with every stage they reached, and the messages waiting to go. A result is always words as
 * well as a colour, and a check's stages say when one doesn't apply instead of leaving it out.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { FormError, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../convex/_generated/api";

type Overview = FunctionReturnType<typeof api.testingCenter.overview>;
type Row = Overview["rows"][number];
type Check = Overview["checks"][number];
type Tone = "success" | "warning" | "error" | "info" | "outline";

const RESULT: Record<Row["result"], { label: string; tone: Tone }> = {
  verified_live: { label: "Verified live", tone: "success" },
  verified_sandbox: { label: "Verified sandbox", tone: "success" },
  automated_tests_only: { label: "Automated tests only", tone: "info" },
  configured_only: { label: "Configured only", tone: "outline" },
  no_activity: { label: "No activity", tone: "outline" },
  blocked: { label: "Blocked", tone: "warning" },
  failed: { label: "Failed", tone: "error" },
  planned: { label: "Planned", tone: "outline" },
};
const STATUS: Record<"passed" | "failed" | "blocked" | "running", { label: string; tone: Tone }> = {
  passed: { label: "Passed", tone: "success" },
  failed: { label: "Failed", tone: "error" },
  blocked: { label: "Can't run here", tone: "warning" },
  running: { label: "Running", tone: "info" },
};
const STAGE: Record<string, { label: string; tone: Tone }> = {
  passed: { label: "Yes", tone: "success" },
  failed: { label: "No", tone: "error" },
  not_applicable: { label: "Doesn't apply", tone: "outline" },
  not_reached: { label: "Not reached", tone: "outline" },
};

const time = (at: number) => new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const age = (ms: number) => (ms >= 86_400_000 ? `${Math.floor(ms / 86_400_000)} d` : ms >= 3_600_000 ? `${Math.floor(ms / 3_600_000)} h` : `${Math.max(1, Math.floor(ms / 60_000))} min`);

export function TestingCenterView() {
  const data = useQuery(api.testingCenter.overview, {});
  if (data === undefined) return <Skeleton className="h-64" />;
  return (
    <div className="grid gap-5 [&>*]:min-w-0">
      <p className="text-sm text-muted-foreground">
        {data.environment === "production" ? "Live backend" : "Test backend"}
        {data.build ? ` · build ${data.build}` : " · build not named in this backend's settings"} · {data.modelReady ? "AI model answering" : "AI model not available"}. {data.startWords}
      </p>
      <Checks data={data} />
      <Held />
      <Coverage data={data} />
    </div>
  );
}

function Checks({ data }: { data: Overview }) {
  const start = useMutation(api.testingCenter.start);
  const retry = useMutation(api.testingCenter.retry);
  const { busy, error, run } = useRun();
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Panel title="Sandbox checks" flush>
      <FormError message={error} />
      <ul className="divide-y divide-border">
        {data.checks.map((check) => {
          const again = check.last && check.last.status !== "passed" ? check.last : null;
          const expanded = open === check.key;
          return (
            <li key={check.key} className="grid gap-2 px-4 py-3 sm:px-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium text-strong">{check.label}</p>
                  <p className="text-sm text-muted-foreground">{check.proves}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant={check.last ? STATUS[check.last.status].tone : "outline"} size="sm">
                    {check.last ? STATUS[check.last.status].label : "Not run here"}
                  </Badge>
                  {check.last ? (
                    <Button variant="ghost" size="sm" aria-expanded={expanded} aria-controls={`check-${check.key}`} onClick={() => setOpen(expanded ? null : check.key)}>
                      {expanded ? "Hide evidence" : "See evidence"}
                    </Button>
                  ) : null}
                  {data.canStart ? (
                    <Button variant="outline" size="sm" loading={busy} aria-label={`${again ? "Retry" : "Run"}: ${check.label}`} onClick={() => void run(() => (again ? retry({ runId: again.id }) : start({ scenario: check.key })))}>
                      {again ? "Retry" : "Run"}
                    </Button>
                  ) : null}
                </div>
              </div>
              {expanded && check.last ? <Evidence id={`check-${check.key}`} last={check.last} /> : null}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

function Evidence({ id, last }: { id: string; last: NonNullable<Check["last"]> }) {
  return (
    <div id={id} className="grid gap-2 rounded-xl border border-border p-3 text-sm">
      <p className="text-xs text-muted-foreground">
        {time(last.startedAt)} · {last.environment.replace("_", " ")} · {last.by === "daily" ? "daily check" : "started by staff"} · {last.elapsedMs ?? 0} ms · {last.attempt ? `retry ${last.attempt}` : "first try"} · <span className="font-mono">{last.id}</span>
      </p>
      {last.reason ? <p className="text-strong">{last.reason}</p> : null}
      <ol className="grid gap-1.5">
        {last.stages.map((stage) => (
          <li key={stage.key} className="grid gap-1 sm:grid-cols-[11rem_8rem_1fr] sm:items-baseline sm:gap-3">
            <span className="text-strong">{stage.label}</span>
            <span>
              <Badge variant={STAGE[stage.state].tone} size="sm">
                {STAGE[stage.state].label}
              </Badge>
            </span>
            <span className="text-muted-foreground">{stage.detail}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

/** Messages waiting to go, by why. Read-only: each goes by itself once what holds it ends, or closes when it is too old. */
function Held() {
  const data = useQuery(api.heldMessages.overview, {});
  if (data === undefined) return <Skeleton className="h-24" />;
  return (
    <Panel title="Messages waiting to go" flush>
      {data.total === 0 ? (
        <p className="p-4 text-sm text-muted-foreground sm:p-5">None are held.</p>
      ) : (
        <ul className="divide-y divide-border">
          {data.groups.map((group) => (
            <li key={`${group.kind}:${group.channel}`} className="grid gap-1 px-4 py-3 text-sm sm:px-5">
              <p className="font-medium text-strong">
                {group.count} {group.channel === "sms" ? (group.count === 1 ? "text" : "texts") : group.count === 1 ? "email" : "emails"} · {group.label}
              </p>
              <p className="text-muted-foreground">
                Oldest {age(data.now - group.oldestAt)} · {group.companies} {group.companies === 1 ? "company" : "companies"} · Ends it: {group.who}. {group.fix}
              </p>
              {group.tooOld ? <p className="text-warning-foreground">{group.tooOld} {group.tooOld === 1 ? "is" : "are"} too old to still be true and will close unsent, never go late.</p> : null}
            </li>
          ))}
        </ul>
      )}
      {data.capped ? <p className="px-4 pb-3 text-xs text-muted-foreground sm:px-5">Only the first 1,000 are counted.</p> : null}
    </Panel>
  );
}

const FILTERS: { key: "all" | "attention" | "proven" | "planned"; label: string; keep: (row: Row) => boolean }[] = [
  { key: "attention", label: "Not proven here", keep: (row) => !["verified_live", "verified_sandbox", "planned"].includes(row.result) },
  { key: "proven", label: "Proven here", keep: (row) => row.result === "verified_live" || row.result === "verified_sandbox" },
  { key: "planned", label: "Planned", keep: (row) => row.result === "planned" },
  { key: "all", label: "All", keep: () => true },
];

function Coverage({ data }: { data: Overview }) {
  const [filter, setFilter] = useState<(typeof FILTERS)[number]["key"]>("attention");
  const [owner, setOwner] = useState("");
  const keep = FILTERS.find((item) => item.key === filter)!.keep;
  const owners = [...new Set(data.rows.map((row) => row.owner))];
  const rows = data.rows.filter((row) => keep(row) && (!owner || row.owner === owner));
  return (
    <Panel title="Everything Selestial advertises" flush>
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3 sm:px-5">
        <div role="group" aria-label="Show" className="flex flex-wrap gap-1">
          {FILTERS.map((item) => (
            <Button key={item.key} variant={item.key === filter ? "secondary" : "ghost"} size="sm" aria-pressed={item.key === filter} onClick={() => setFilter(item.key)}>
              {item.label} ({data.rows.filter(item.keep).length})
            </Button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          Agent
          <select value={owner} onChange={(event) => setOwner(event.target.value)} className="h-9 rounded-lg border border-border bg-card px-2 text-sm text-strong">
            <option value="">All</option>
            {owners.map((key) => (
              <option key={key} value={key}>
                {key === "company" ? "Integrations" : key.replace("-", " ")}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="px-4 pt-3 text-xs text-muted-foreground sm:px-5">
        From agents&apos; own logs over {data.windowDays} days{data.complete ? "" : " (the most recent runs only)"}. &quot;Verified&quot; means the action was carried out here; whether a message arrived is its own delivery report, under{" "}
        <Link href="/staff/operations/communications" className="text-brand-600 underline-offset-2 hover:underline">
          Communications
        </Link>
        .
      </p>
      <ul className="divide-y divide-border">
        {rows.map((row) => (
          <li key={row.key} className="grid gap-1 px-4 py-3 text-sm sm:grid-cols-[11rem_1fr] sm:gap-4 sm:px-5">
            <div>
              <Badge variant={RESULT[row.result].tone} size="sm">
                {RESULT[row.result].label}
              </Badge>
              <p className="mt-1 text-xs text-muted-foreground">{row.executedAt ? `Last done ${time(row.executedAt)}` : row.failedAt ? `Last failed ${time(row.failedAt)}` : "No use recorded"}</p>
            </div>
            <div className="min-w-0">
              <p className="font-medium text-strong">{row.label}</p>
              {row.next ? <p className="text-muted-foreground">{row.next}</p> : null}
              <details className="mt-1 text-xs text-muted-foreground">
                <summary className="min-h-6 cursor-pointer">How it is started and proven</summary>
                <dl className="mt-1 grid gap-1 [&_dt]:inline [&_dt]:font-medium [&_dt]:text-strong [&_dd]:inline">
                  <div><dt>Starts: </dt><dd>{row.trigger}</dd></div>
                  <div><dt>Needs: </dt><dd>{row.eligibility}</dd></div>
                  <div><dt>Proof: </dt><dd>{row.success}</dd></div>
                  <div><dt>If it fails: </dt><dd>{row.failure}</dd></div>
                  <div><dt>Tests: </dt><dd className="font-mono break-all">{row.tests.length ? row.tests.join(", ") : "none name it"}</dd></div>
                </dl>
              </details>
            </div>
          </li>
        ))}
        {rows.length === 0 ? <li className="p-4 text-sm text-muted-foreground sm:p-5">Nothing here.</li> : null}
      </ul>
    </Panel>
  );
}
