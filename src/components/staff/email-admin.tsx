"use client";

/**
 * Staff › Business email: every company's managed sender, its delivery health and restrictions, custom domains
 * waiting for a decision, and received email that couldn't be processed. Operational facts only: no message
 * content is shown here. Every change asks for a reason and is recorded with the staff member who made it
 * (convex/emailAdmin.ts, convex/emailDomains.ts, convex/emailInbound.ts).
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState, formatWhen } from "@/components/staff/ui";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

type CompanyRow = (typeof api.emailAdmin.companies)["_returnType"][number];
type DomainRow = (typeof api.emailDomains.forStaff)["_returnType"][number];

const percent = (rate: number) => `${(rate * 100).toFixed(rate > 0 && rate < 0.01 ? 2 : 1)}%`;
const VERDICT: Record<CompanyRow["health"]["verdict"], { label: string; tone: "success" | "warning" | "error" | "outline" }> = {
  good: { label: "Healthy", tone: "success" },
  watch: { label: "Watch", tone: "warning" },
  paused: { label: "Restricted", tone: "error" },
  quiet: { label: "No sends yet", tone: "outline" },
};

function CompanyCard({ row }: { row: CompanyRow }) {
  const setRestriction = useMutation(api.emailAdmin.setRestriction);
  const setDailyLimit = useMutation(api.emailAdmin.setDailyLimit);
  const { busy, error, run } = useRun();
  const [reason, setReason] = useState("");
  const [limitReason, setLimitReason] = useState("");
  const [limit, setLimit] = useState(String(row.dailyLimit));
  const verdict = VERDICT[row.health.verdict];
  const suspended = Boolean(row.restriction);
  return (
    <li className="grid gap-3 rounded-xl border border-border px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-strong">{row.company}</span>
        <Badge size="sm" variant={verdict.tone}>
          {verdict.label}
        </Badge>
        {row.testReplied ? <Badge size="sm" variant="info">Replies verified by Owner</Badge> : null}
      </div>
      <p className="break-all text-xs text-muted-foreground">{row.addresses.join(" · ") || "No active address"}</p>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-5">
        <div>
          <dt className="text-muted-foreground">Sent today</dt>
          <dd className="text-strong">
            {row.sentToday} / {row.dailyLimit}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Sent (window)</dt>
          <dd className="text-strong">{row.health.sent}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Bounced</dt>
          <dd className="text-strong">
            {row.health.bounced} ({percent(row.health.bounceRate)})
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Complaints</dt>
          <dd className="text-strong">{row.health.complained}</dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Replies go to</dt>
          <dd className="text-strong">{row.replies === "business" ? "Their own address" : "Selestial Inbox"}</dd>
        </div>
      </dl>
      {row.restriction ? (
        <p className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-xs text-strong">
          {row.restriction.kind === "health_paused" ? "Paused automatically" : "Suspended by staff"} {formatWhen(row.restriction.at)}
          {row.restriction.by ? ` by ${row.restriction.by}` : ""}: {row.restriction.reason}
        </p>
      ) : null}
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await setRestriction({ companyId: row.companyId as Id<"companies">, suspended: !suspended, reason });
            setReason("");
          });
        }}
      >
        <Field label={suspended ? "Why sending can resume" : "Reason to suspend sending"} className="min-w-64 flex-1">
          <TextInput value={reason} onChange={(event) => setReason(event.target.value)} required minLength={10} maxLength={300} />
        </Field>
        <Button type="submit" size="sm" variant={suspended ? "secondary" : "destructive"} loading={busy}>
          {suspended ? "Resume sending" : "Suspend sending"}
        </Button>
      </form>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await setDailyLimit({ companyId: row.companyId as Id<"companies">, limit: Number(limit), reason: limitReason });
            setLimitReason("");
          });
        }}
      >
        <Field label="Daily limit" className="w-28">
          <TextInput type="number" min={0} value={limit} onChange={(event) => setLimit(event.target.value)} />
        </Field>
        <Field label="Reason for the new limit" className="min-w-64 flex-1">
          <TextInput value={limitReason} onChange={(event) => setLimitReason(event.target.value)} required minLength={10} maxLength={300} />
        </Field>
        <Button type="submit" size="sm" variant="outline" loading={busy} disabled={Number(limit) === row.dailyLimit || limitReason.trim().length < 10}>
          Set limit
        </Button>
      </form>
      <FormError message={error} />
    </li>
  );
}

function DomainCard({ row }: { row: DomainRow }) {
  const decide = useMutation(api.emailDomains.decide);
  const { busy, error, run } = useRun();
  const [reason, setReason] = useState("");
  return (
    <li className="grid gap-2 rounded-xl border border-border px-4 py-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium text-strong">{row.domain}</span>
        <Badge size="sm" variant={row.status === "verified" ? "success" : row.status === "requested" ? "info" : row.status === "needs_attention" || row.status === "failed" ? "error" : "outline"}>
          {row.status.replace("_", " ")}
        </Badge>
        <span className="text-xs text-muted-foreground">
          {row.company} · requested {formatWhen(row.requestedAt)}
          {row.address ? ` · ${row.address}` : ""}
          {row.decidedBy ? ` · decided by ${row.decidedBy}` : ""}
        </span>
      </div>
      {row.problem ? <p className="text-xs text-strong">{row.problem}</p> : null}
      {row.status === "requested" ? (
        <div className="flex flex-wrap items-end gap-2">
          <Field label="Reason (required to decline; the Owner sees it)" className="min-w-64 flex-1">
            <TextInput value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} />
          </Field>
          <Button size="sm" variant="primary" loading={busy} onClick={() => void run(() => decide({ domainId: row.id, approve: true, reason: reason || undefined }))}>
            Approve
          </Button>
          <Button size="sm" variant="outline" loading={busy} onClick={() => void run(() => decide({ domainId: row.id, approve: false, reason }))}>
            Decline
          </Button>
        </div>
      ) : null}
      <FormError message={error} />
    </li>
  );
}

function InboundProblems() {
  const problems = useQuery(api.emailAdmin.inboundProblems, {});
  const retry = useMutation(api.emailInbound.retry);
  const { busy, error, run } = useRun();
  if (problems === undefined) return <Skeleton className="h-32 rounded-2xl" />;
  const rows = [...problems.failed, ...problems.unmatched];
  return (
    <Panel title={`Received email problems · ${rows.length}`}>
      <FormError message={error} />
      {rows.length === 0 ? (
        <EmptyState title="Nothing stuck" body="Every received email was processed or deliberately set aside." />
      ) : (
        <ul className="grid gap-2">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs">
              <Badge size="sm" variant={row.status === "failed" ? "error" : "outline"}>
                {row.status === "failed" ? "Couldn't process" : "No matching address"}
              </Badge>
              <span className="text-muted-foreground">{formatWhen(row.receivedAt)}</span>
              <span className="break-all text-strong">to {row.to.join(", ")}</span>
              <span className="text-muted-foreground">
                {row.attempts} {row.attempts === 1 ? "try" : "tries"}
                {row.note ? ` · ${row.note}` : ""}
              </span>
              {row.canRetry ? (
                <Button size="xs" variant="outline" className="ml-auto" loading={busy} onClick={() => void run(() => retry({ inboundId: row.id }))}>
                  Try again
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

export function EmailAdminPage() {
  const companies = useQuery(api.emailAdmin.companies, {});
  const domains = useQuery(api.emailDomains.forStaff, {});
  return (
    <>
      <PageHeader
        title="Business email"
        lead="Companies' managed senders, how their mail is landing, custom domains waiting for a decision, and received email that couldn't be processed. No message content is shown; every change needs a reason and is recorded with your name."
      />
      <div className="grid gap-5">
        <Panel title={`Custom domains${domains ? ` · ${domains.filter((row) => row.status === "requested").length} waiting` : ""}`}>
          {domains === undefined ? (
            <Skeleton className="h-24" />
          ) : domains.length === 0 ? (
            <EmptyState title="No domain requests" body="Owners ask from Settings › Email & texting." />
          ) : (
            <ul className="grid gap-2">
              {domains.map((row) => (
                <DomainCard key={row.id} row={row} />
              ))}
            </ul>
          )}
        </Panel>
        <InboundProblems />
        <Panel title={`Companies${companies ? ` · ${companies.length}` : ""}`}>
          {companies === undefined ? (
            <Skeleton className="h-40" />
          ) : companies.length === 0 ? (
            <EmptyState title="No company has business email on yet" />
          ) : (
            <ul className="grid gap-3">
              {companies.map((row) => (
                <CompanyCard key={row.companyId} row={row} />
              ))}
            </ul>
          )}
        </Panel>
      </div>
    </>
  );
}
