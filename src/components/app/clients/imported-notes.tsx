"use client";

/**
 * What the notes a company brought over seem to say about its clients: each with the exact words it came from, for someone to
 * confirm, put right or set aside. Confirming records what is true and nothing else, and each one that could be mistaken for
 * more says so. The same rows are on the client's own page (ClientNotes) and, for everyone at once, at
 * /app/clients/imported-notes.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState, type ReactNode } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { PageHeader } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { clientPath, CLIENTS_PATH } from "@/lib/app/clients";
import { plural } from "@/lib/app/client-words";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Box, DIVIDE, Named, Pills, Small } from "./look";

type Finding = FunctionReturnType<typeof api.importedFindings.forClient>["findings"][number];
const canDecide = (role: string) => role === "owner" || role === "manager";
const date = (at: number, timezone: string) => new Date(at).toLocaleDateString("en-US", { timeZone: timezone, month: "short", day: "numeric", year: "numeric" });

/** One thing a note seems to say. */
function FindingRow({ row, who }: { row: Finding; /** Whose it is, where the page shows several clients. */ who?: ReactNode }) {
  const { companyId, role, timezone } = useCompany();
  const decide = useMutation(api.importedFindings.decide);
  const { busy, error, run } = useRun();
  const [words, setWords] = useState<string | null>(null);
  const put = (state: Finding["state"], says?: string) => void run(async () => (await decide({ companyId, ids: [row.id], state, ...(says ? { says } : {}) }), setWords(null)));
  return (
    <li className="grid gap-2 py-3.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="min-w-0 text-sm text-strong">
          <span className="text-muted-foreground">{row.label}: </span>
          <span className="font-medium">{row.says}</span>
        </p>
        {row.state === "suggested" ? <Badge variant="secondary" size="sm">Not confirmed</Badge> : row.state === "confirmed" ? <Badge variant="success" size="sm">{row.corrected ? "Put right" : "Confirmed"}</Badge> : <Badge variant="secondary" size="sm">Set aside</Badge>}
      </div>
      <p className="text-sm text-muted-foreground">
        {who ? <>{who} · </> : null}&ldquo;{row.evidence}&rdquo; <span className="text-xs">({row.from}{row.writtenAt ? `, ${date(row.writtenAt, timezone)}` : ""})</span>
      </p>
      {row.care && row.state === "suggested" ? <p className="text-xs text-muted-foreground">{row.care}</p> : null}
      {canDecide(role) ? (
        words !== null ? (
          <form className="flex flex-wrap items-center gap-2" onSubmit={(event) => (event.preventDefault(), put("confirmed", words.trim()))}>
            <Input aria-label={`What is right: ${row.label}`} value={words} maxLength={200} onChange={(event) => setWords(event.target.value)} className="max-w-sm flex-1" autoFocus />
            <Button type="submit" size="sm" variant="primary" loading={busy} disabled={!words.trim()}>Save</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setWords(null)}>Cancel</Button>
          </form>
        ) : (
          <div className="flex flex-wrap gap-2">
            {row.state === "suggested" ? (
              <>
                <Button size="sm" variant="secondary" loading={busy} onClick={() => put("confirmed")}>That&apos;s right</Button>
                <Button size="sm" variant="ghost" onClick={() => setWords(row.says)}>Put it right</Button>
                <Button size="sm" variant="ghost" disabled={busy} onClick={() => put("dismissed")}>Set aside</Button>
              </>
            ) : (
              <Button size="sm" variant="ghost" loading={busy} onClick={() => put("suggested")}>Undo</Button>
            )}
          </div>
        )
      ) : null}
      <FormError message={error} />
    </li>
  );
}

const KINDS = { note: "Note", tag: "Tag", opportunity: "Opportunity", appointment: "Appointment" } as const;

/** On a client's page: what the notes say, and what HighLevel holds about them. Nothing when there is neither. */
export function ClientNotes({ customerId }: { customerId: string }) {
  const { companyId, timezone } = useCompany();
  const data = useQuery(api.importedFindings.forClient, { companyId, customerId: customerId as Id<"customers"> });
  const [more, setMore] = useState(false);
  if (!data) return null;
  const open = data.findings.filter((row) => row.state === "suggested");
  const shown = more ? data.findings : [...open, ...data.findings.filter((row) => row.state === "confirmed")].slice(0, 5);
  const crm = data.highLevel?.records ?? [];
  return (
    <>
      {data.findings.length ? (
        <Named title="What your old notes say">
          <Small>{open.length ? `${plural(open.length, "thing")} to check. Your agents know they aren't confirmed.` : "You've been through these. Your agents use what you confirmed."}</Small>
          <ul className={DIVIDE}>{shown.map((row) => <FindingRow key={row.id} row={row} />)}</ul>
          {data.findings.length > shown.length || more ? <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => setMore((on) => !on)}>{more ? "Show fewer" : `Show all ${data.findings.length}`}</Button> : null}
        </Named>
      ) : null}
      {crm.length ? (
        <Named title="In HighLevel">
          <Small>To look at only. An appointment there isn&apos;t a visit here, and a tag isn&apos;t permission to message them.{data.highLevel?.gap ? ` ${data.highLevel.gap}` : ""}</Small>
          <ul className={`${DIVIDE} text-sm`}>
            {crm.slice(0, 12).map((row) => (
              <li key={row.id} className="grid gap-0.5 py-2">
                <span className="break-words text-strong">{row.text}</span>
                <span className="text-xs text-muted-foreground">{[KINDS[row.kind], row.place, row.status, row.startsAt ? `for ${date(row.startsAt, timezone)}` : row.at ? date(row.at, timezone) : null].filter(Boolean).join(" · ")}</span>
              </li>
            ))}
          </ul>
        </Named>
      ) : null}
    </>
  );
}

/** Several at once, except the two kinds that are each looked at by themselves (convex/importedFindings.ts). */
const ALONE = ["do_not_contact", "commitment"];

export function ImportedNotesScreen() {
  const { companyId, role } = useCompany();
  const allowed = canDecide(role);
  const [kind, setKind] = useState<Finding["kind"] | "all">("all");
  const data = useQuery(api.importedFindings.review, allowed ? { companyId, ...(kind === "all" ? {} : { kind }) } : "skip");
  const decide = useMutation(api.importedFindings.decide);
  const { busy, error, run } = useRun();
  const several = data && kind !== "all" && !ALONE.includes(kind) && data.rows.length > 1;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <PageHeader title="What your notes say" lead="Selestial read the notes you brought over. Check what it found: your agents use what you confirm, and know the rest isn't certain." />
      {!allowed ? (
        <Box><Small>An Owner or Manager checks these. You can see each client&apos;s on their own page.</Small></Box>
      ) : data === undefined ? (
        <Skeleton className="h-64 rounded-3xl" />
      ) : !data.total ? (
        <Box>
          <Small>
            Nothing to check. When you bring in clients with notes, or HighLevel has notes about them, what they seem to say waits here.{" "}
            <Link className="font-medium text-brand-700 hover:underline dark:text-brand-300" href={CLIENTS_PATH}>Back to clients</Link>
          </Small>
        </Box>
      ) : (
        <>
          <Pills label="Which kind" at={kind} onPick={setKind} items={[{ id: "all" as const, label: "All", count: data.more ? `${data.total}+` : data.total }, ...data.counts.map((row) => ({ id: row.kind, label: row.label, count: row.count }))]} />
          <Box className="grid gap-2">
            <Small>Confirming never books a visit, starts a service, gives a credit or sends a message.</Small>
            {several ? (
              <Button size="sm" variant="secondary" className="justify-self-start" loading={busy} onClick={() => void run(() => decide({ companyId, ids: data.rows.map((row) => row.id), state: "confirmed" }))}>
                Confirm these {data.rows.length}
              </Button>
            ) : null}
            <FormError message={error} />
            <ul className={DIVIDE}>
              {data.rows.map((row) => (
                <FindingRow key={row.id} row={row} who={<Link href={clientPath(row.customerId)} className="font-medium text-strong hover:underline">{row.customerName}</Link>} />
              ))}
            </ul>
            {data.total > data.rows.length && kind === "all" ? <Small>The first {data.rows.length} are here. More come as you go.</Small> : null}
          </Box>
        </>
      )}
    </div>
  );
}
