"use client";

import { useConvex, useMutation, usePaginatedQuery, useQuery } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { download as downloadCsv } from "@/components/app/performance/export";
import { Download } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { auditCsv, type AuditLine } from "@/lib/app/audit";
import { InputNotice } from "@/lib/app/request-error";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { AUDIT_AREA_NAMES, AUDIT_AREAS, type AuditArea } from "../../../../convex/lib/audit/places";
import { endOfLocalDate, startOfLocalDate } from "../../../../convex/lib/finance/settings";

const ANY = "any";
/** One download. A busy company's year is more; the dates choose which part. */
const MOST_ROWS = 10_000;

/** The same height as the choices beside them. */
const DATE = "h-control-sm min-h-control-sm px-2.5 py-0 text-sm sm:w-36";

const when = (at: number, timezone: string) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(at));

/** Who changed what (convex/auditLog.ts), for the Owner: by person, by part of the business and by date, and as a file. */
export function AuditLog() {
  const { companyId, timezone } = useCompany();
  const convex = useConvex();
  const about = useQuery(api.auditLog.people, { companyId });
  const noted = useMutation(api.auditLog.noteDownload);
  const [person, setPerson] = useState<string>(ANY);
  const [area, setArea] = useState<string>(ANY);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const { busy, error, run } = useRun();
  const filters = {
    ...(person === ANY ? {} : { memberId: person as Id<"members"> }),
    ...(area === ANY ? {} : { area: area as AuditArea }),
    ...(from ? { from: startOfLocalDate(from, timezone) } : {}),
    ...(to ? { to: endOfLocalDate(to, timezone) + 1 } : {}),
  };
  const log = usePaginatedQuery(api.auditLog.list, { companyId, ...filters }, { initialNumItems: 25 });
  const filtered = Object.keys(filters).length > 0;

  const download = () =>
    run(async () => {
      const lines: AuditLine[] = [];
      let cursor: string | null = null;
      for (;;) {
        const page: { page: AuditLine[]; isDone: boolean; continueCursor: string } = await convex.query(api.auditLog.list, { companyId, ...filters, paginationOpts: { numItems: 200, cursor } });
        lines.push(...page.page);
        if (page.isDone) break;
        if (lines.length >= MOST_ROWS) throw new InputNotice(`That's more than ${MOST_ROWS.toLocaleString("en-US")} changes. Choose a shorter time and download each part.`);
        cursor = page.continueCursor;
      }
      if (!lines.length) throw new InputNotice("There is nothing to download for that.");
      downloadCsv(auditCsv(lines, timezone), `audit-log-${new Date().toISOString().slice(0, 10)}.csv`);
      await noted({ companyId, rows: lines.length });
    });

  return (
    <div className="grid gap-4">
      <div className="grid grid-cols-2 items-end gap-2 sm:flex sm:flex-wrap">
        <Field label="Who">
          <Select value={person} onValueChange={(next) => setPerson(next ?? ANY)} options={[{ value: ANY, label: "Anyone" }, ...(about?.people ?? []).map((row) => ({ value: row.id as string, label: row.left ? `${row.name} (left)` : row.name }))]} density="compact" className="sm:min-w-36" />
        </Field>
        <Field label="What about">
          <Select value={area} onValueChange={(next) => setArea(next ?? ANY)} options={[{ value: ANY, label: "Anything" }, ...AUDIT_AREAS.map((id) => ({ value: id as string, label: AUDIT_AREA_NAMES[id] }))]} density="compact" className="sm:min-w-40" />
        </Field>
        <Field label="From">
          <TextInput type="date" value={from} max={to || undefined} className={DATE} onChange={(event) => setFrom(event.target.value)} />
        </Field>
        <Field label="To">
          <TextInput type="date" value={to} min={from || undefined} className={DATE} onChange={(event) => setTo(event.target.value)} />
        </Field>
        <Button size="sm" variant="outline" loading={busy} onClick={() => void download()} className="justify-self-start">
          <Download aria-hidden />
          Download
        </Button>
      </div>
      <FormError message={error} />
      <Panel flush>
        {log.status === "LoadingFirstPage" ? (
          <div className="grid gap-2 p-4">
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
            <Skeleton className="h-10" />
          </div>
        ) : log.results.length === 0 ? (
          <p className="px-5 py-10 text-center text-sm text-muted-foreground">{filtered ? "No changes match that." : "No changes yet. Every change someone on your team makes will be listed here."}</p>
        ) : (
          <ul className="divide-y divide-border">
            {log.results.map((row) => (
              <li key={row.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5 px-4 py-2.5 text-sm sm:flex-nowrap sm:px-5">
                <p className="w-full min-w-0 text-muted-foreground [overflow-wrap:anywhere]">
                  <span className="font-medium text-strong">{row.who}</span> {row.what}
                  {row.via === "chat" ? (
                    <Badge variant="outline" size="sm" className="ml-1.5 align-middle">
                      In Company Chat
                    </Badge>
                  ) : null}
                </p>
                <span className="shrink-0 text-xs text-muted-foreground">{row.area}</span>
                <time dateTime={new Date(row.at).toISOString()} className="shrink-0 text-xs text-muted-foreground tabular-nums sm:w-40 sm:text-right">
                  {when(row.at, timezone)}
                </time>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <div className="flex flex-wrap items-center justify-between gap-2">
        {log.status === "CanLoadMore" || log.status === "LoadingMore" ? (
          <Button variant="secondary" size="sm" loading={log.status === "LoadingMore"} onClick={() => log.loadMore(50)}>
            Show older changes
          </Button>
        ) : (
          <span />
        )}
        {about?.since ? <p className="text-xs text-muted-foreground">Kept since {when(about.since, timezone)}. Nobody can edit or delete it, and it holds what was done, not what messages said.</p> : null}
      </div>
    </div>
  );
}
