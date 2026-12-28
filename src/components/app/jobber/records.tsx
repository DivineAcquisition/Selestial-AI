"use client";

/**
 * The records kept from Jobber, and what's waiting for a person: clients that may already be in Selestial,
 * and Jobber team members to match to cleaners. Jobber owns the records: they're shown, not edited here.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { messageOf } from "@/components/app/form";
import { CheckCircle2, RefreshCw as Repeat, UserCheckIcon, Users } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

type RecordKind = "client" | "property" | "request" | "quote" | "job" | "visit" | "invoice" | "user";
const KIND_TABS: { id: RecordKind; label: string }[] = [
  { id: "visit", label: "Visits" },
  { id: "job", label: "Jobs" },
  { id: "client", label: "Clients" },
  { id: "property", label: "Properties" },
  { id: "quote", label: "Quotes" },
  { id: "request", label: "Requests" },
  { id: "invoice", label: "Invoices" },
  { id: "user", label: "Team members" },
];

/** Jobber's status words, made readable. */
const words = (status: string | null) => (status ? status.toLowerCase().replace(/[_-]+/g, " ").replace(/^\w/, (c) => c.toUpperCase()) : null);

function formatWhen(at: number, allDay: boolean, timezone: string) {
  const day = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", month: "short", day: "numeric" }).format(new Date(at));
  return allDay ? `${day}, any time` : `${day}, ${new Intl.DateTimeFormat("en-US", { timeZone: timezone, hour: "numeric", minute: "2-digit" }).format(new Date(at))}`;
}

export function RecordsPanel() {
  const { companyId, timezone } = useCompany();
  const [kind, setKind] = useState<RecordKind>("visit");
  const data = useQuery(api.jobberReview.records, { companyId, kind });
  const tabs = KIND_TABS.filter((t) => !data || data.kinds.includes(t.id));

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Record type">
        {tabs.map((t) => (
          <button key={t.id} type="button" aria-pressed={kind === t.id} onClick={() => setKind(t.id)} className={cn("rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors", kind === t.id ? "border-brand-500 bg-brand-500 text-white" : "border-border bg-card text-strong hover:bg-muted")}>
            {t.label}
          </button>
        ))}
      </div>
      {!data ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : data.rows.length === 0 ? (
        <p className="rounded-2xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">No {KIND_TABS.find((t) => t.id === kind)!.label.toLowerCase()} came over from Jobber.</p>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-border bg-card">
          <table className="w-full text-sm">
            <thead className="bg-[#f8f9fc] text-left text-xs text-muted-foreground dark:bg-muted/30">
              <tr>
                <th className="px-4 py-2.5 font-medium">{kind === "client" || kind === "user" ? "Name" : "Record"}</th>
                {kind !== "client" && kind !== "user" ? <th className="hidden px-4 py-2.5 font-medium sm:table-cell">Client</th> : null}
                <th className="px-4 py-2.5 font-medium">{kind === "visit" ? "When" : "Status in Jobber"}</th>
                {kind === "invoice" || kind === "quote" ? <th className="hidden px-4 py-2.5 text-right font-medium md:table-cell">{kind === "invoice" ? "Balance" : "Total"}</th> : null}
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {data.rows.map((row) => (
                <tr key={row.id} className={cn(row.removed && "text-muted-foreground line-through")}>
                  <td className="px-4 py-2.5">
                    <span className="font-medium text-strong">{row.label}</span>
                    <span className="ml-2 inline-flex flex-wrap gap-1 align-middle">
                      {row.recurring ? (
                        <Badge variant="info" size="sm">
                          <Repeat className="size-3" aria-hidden />
                          Recurring
                        </Badge>
                      ) : null}
                      {row.held ? <Badge variant="warning" size="sm">Waiting for you</Badge> : null}
                      {row.removed ? <Badge variant="outline" size="sm">{row.removed === "deleted" ? "Deleted in Jobber" : "No longer readable"}</Badge> : null}
                      {row.snapshot ? <Badge variant="outline" size="sm">Snapshot</Badge> : null}
                      {kind === "visit" && !row.removed && row.assigned === 0 && !row.unscheduled ? <Badge variant="warning" size="sm">No one assigned</Badge> : null}
                    </span>
                  </td>
                  {kind !== "client" && kind !== "user" ? (
                    <td className="hidden px-4 py-2.5 sm:table-cell">
                      {row.customerId && row.client ? (
                        <Link href={`/app/clients/${row.customerId}`} className="text-brand-500 dark:text-brand-300 underline-offset-4 hover:underline">
                          {row.client}
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                  ) : null}
                  <td className="px-4 py-2.5 text-muted-foreground">{kind === "visit" ? (row.unscheduled ? "Not scheduled" : row.startsAt ? formatWhen(row.startsAt, row.allDay, timezone) : "—") : (words(row.status) ?? "—")}</td>
                  {kind === "invoice" || kind === "quote" ? <td className="hidden px-4 py-2.5 text-right tabular-nums md:table-cell">{(kind === "invoice" ? row.balance : row.amount) ?? "—"}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="border-t border-border px-4 py-2.5 text-xs text-muted-foreground">
            {data.limited ? `Showing the first ${data.rows.length}${data.total ? ` of ${data.total.toLocaleString()}` : ""}. ` : data.total ? `${data.total.toLocaleString()} in all. ` : ""}
            Kept in Jobber: change them there.{kind === "invoice" || kind === "quote" ? " Amounts are as Jobber shows them, in your Jobber currency." : ""}
          </p>
        </div>
      )}
    </div>
  );
}

export function ReviewPanel() {
  const { companyId } = useCompany();
  const data = useQuery(api.jobberReview.review, { companyId });
  const resolve = useMutation(api.jobberSync.resolveClient);
  const link = useMutation(api.jobberSync.linkTeamMember);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function act(key: string, run: () => Promise<unknown>) {
    setBusy(key);
    setError(null);
    try {
      await run();
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(null);
    }
  }

  if (!data) return <Skeleton className="h-64 rounded-2xl" />;
  const team = data.team.filter((member) => !member.linked);
  const linked = data.team.filter((member) => member.linked);

  return (
    <div className="grid gap-4">
      <section className="rounded-2xl border border-border bg-card p-5">
        <h3 className="flex items-center gap-2 font-heading text-base text-strong">
          <Users className="size-4 text-brand-500 dark:text-brand-300" aria-hidden />
          Clients that may already be in Selestial
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">Nothing is merged on a guess. Until you decide, these clients&rsquo; Jobber work isn&rsquo;t linked to anyone.</p>
        {data.clients.length === 0 ? (
          <p className="mt-4 flex items-center gap-2 text-sm text-strong">
            <CheckCircle2 className="size-4 text-success" aria-hidden />
            None waiting.
          </p>
        ) : (
          <ul className="mt-4 grid gap-2">
            {data.clients.map((client) => (
              <li key={client.recordId} className="grid gap-3 rounded-xl border border-border p-3.5 sm:grid-cols-[1fr_auto] sm:items-center">
                <div className="min-w-0 text-sm">
                  <p className="font-medium text-strong">
                    {client.name} <span className="font-normal text-muted-foreground">in Jobber</span>
                  </p>
                  <p className="text-xs text-muted-foreground">{[client.email, client.phone, client.address].filter(Boolean).join(" · ") || "No contact details"}</p>
                  <p className="mt-1 text-xs text-strong">
                    May be{" "}
                    <Link href={`/app/clients/${client.match.customerId}`} className="font-medium text-brand-500 dark:text-brand-300 underline-offset-4 hover:underline">
                      {client.match.name ?? "a Selestial client"}
                    </Link>{" "}
                    ({client.match.reason})
                  </p>
                </div>
                {data.canResolve ? (
                  <div className="flex gap-2">
                    <Button variant="primary" size="xs" loading={busy === `${client.recordId}:same`} disabled={busy !== null} onClick={() => void act(`${client.recordId}:same`, () => resolve({ companyId, recordId: client.recordId as Id<"jobberRecords">, decision: "same" }))}>
                      Same client
                    </Button>
                    <Button variant="outline" size="xs" loading={busy === `${client.recordId}:new`} disabled={busy !== null} onClick={() => void act(`${client.recordId}:new`, () => resolve({ companyId, recordId: client.recordId as Id<"jobberRecords">, decision: "new" }))}>
                      A new client
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-2xl border border-border bg-card p-5">
        <h3 className="flex items-center gap-2 font-heading text-base text-strong">
          <UserCheckIcon className="size-4 text-brand-500 dark:text-brand-300" aria-hidden />
          Jobber team members
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">Link a team member to their cleaner so Dispatch counts their Jobber visits. A Jobber user isn&rsquo;t always a cleaner; leave office staff unlinked.</p>
        {team.length === 0 && linked.length === 0 ? <p className="mt-4 text-sm text-muted-foreground">No team members came over from Jobber.</p> : null}
        <ul className="mt-4 grid gap-2">
          {team.map((member) => (
            <li key={member.recordId} className="grid gap-2 rounded-xl border border-border p-3.5 sm:grid-cols-[1fr_auto] sm:items-center">
              <div className="text-sm">
                <p className="font-medium text-strong">{member.name}</p>
                <p className="text-xs text-muted-foreground">{member.suggested ? `Looks like ${member.suggested.name ?? "a cleaner"} (same email or phone)` : "No matching cleaner found"}</p>
              </div>
              {data.canLink ? (
                <div className="flex flex-wrap items-center gap-2">
                  {member.suggested ? (
                    <Button variant="primary" size="xs" loading={busy === member.recordId} disabled={busy !== null} onClick={() => void act(member.recordId, () => link({ companyId, recordId: member.recordId as Id<"jobberRecords">, cleanerId: member.suggested!.id as Id<"cleaners"> }))}>
                      Confirm
                    </Button>
                  ) : null}
                  <LinkPicker
                    id={`link-${member.recordId}`}
                    label={`Link ${member.name} to a cleaner`}
                    placeholder={member.suggested ? "Someone else…" : "Choose a cleaner…"}
                    cleaners={data.cleaners}
                    busy={busy === member.recordId}
                    disabled={busy !== null}
                    onLink={(cleanerId) => void act(member.recordId, () => link({ companyId, recordId: member.recordId as Id<"jobberRecords">, cleanerId: cleanerId as Id<"cleaners"> }))}
                  />
                </div>
              ) : null}
            </li>
          ))}
          {linked.map((member) => (
            <li key={member.recordId} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-[#f8f9fc] p-3.5 text-sm dark:bg-muted/30">
              <span>
                <span className="font-medium text-strong">{member.name}</span> <span className="text-muted-foreground">is {member.linked!.name ?? "a cleaner"}</span>
              </span>
              {data.canLink ? (
                <Button variant="ghost" size="xs" disabled={busy !== null} onClick={() => void act(member.recordId, () => link({ companyId, recordId: member.recordId as Id<"jobberRecords">, cleanerId: null }))}>
                  Unlink
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      </section>
      {error ? (
        <p role="alert" className="text-sm text-destructive-foreground">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Choosing a cleaner does nothing on its own: the link is made when "Link" is pressed. */
function LinkPicker({ id, label, placeholder, cleaners, busy, disabled, onLink }: { id: string; label: string; placeholder: string; cleaners: readonly { id: string; name: string }[]; busy: boolean; disabled: boolean; onLink: (cleanerId: string) => void }) {
  const [chosen, setChosen] = useState("");
  return (
    <>
      <Select id={id} aria-label={label} density="compact" className="min-w-40" placeholder={placeholder} value={chosen} onValueChange={(next) => setChosen(next ?? "")} options={cleaners.map((c) => ({ value: c.id, label: c.name }))} disabled={disabled} />
      <Button variant="outline" size="xs" loading={busy} disabled={disabled || !chosen} onClick={() => onLink(chosen)}>
        Link
      </Button>
    </>
  );
}
