"use client";

/**
 * Staff › Growth › Data rights: one person's Growth and Partner data, found by their email address or phone number,
 * downloaded as one JSON file or erased at their request (convex/growthDataRights.ts, docs/growth/00-architecture.md
 * "Data rights"). Opt-outs are kept, so the person is never contacted again; a partner's money records are kept for
 * accounting. Showing a control is a courtesy: the server checks Growth export, Destructive actions, Partners access
 * and a recent second factor again.
 */
import { useConvex, useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { AlertTriangle, Download, Search, Trash2 } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/fields/confirm";
import { EmptyState, ListSkeleton, formatWhen } from "@/components/staff/ui";

import { api } from "../../../../convex/_generated/api";

type Found = Extract<NonNullable<ReturnType<typeof useQuery<typeof api.growthDataRights.find>>>, { status: "found" }>;
type Request = Found["history"][number];
type Rows = Record<string, Record<string, unknown>[]>;

const STATE_WORDS: Record<Request["state"], { label: string; variant: "success" | "info" | "warning" }> = {
  completed: { label: "Done", variant: "success" },
  running: { label: "Running", variant: "info" },
  stalled: { label: "Stopped: run it again to resume", variant: "warning" },
};

const ERASE_RESULT = {
  started: "Erasure started. Their records are blanked now; their history follows in the background (progress below).",
  resumed: "Erasure resumed. It picks up where it stopped, and anything found since is added.",
  already_erased: "Already erased. Nothing in Growth or Partners still has this address, so nothing changed.",
  calls_erased: "The messages, replies and research around their booked sales calls were deleted. Nothing else in Growth or Partners has this address.",
  nothing_found: "Nothing in Growth or Partners has this address, so there was nothing to erase and nothing was kept.",
} as const;

/** Keeps the first copy of each row: a row reached through two indexes is written once. */
function addRows(into: Rows, from: Rows) {
  for (const [table, rows] of Object.entries(from)) {
    const seen = new Set((into[table] ?? []).map((row) => String(row._id)));
    into[table] = [...(into[table] ?? []), ...rows.filter((row) => !seen.has(String(row._id)))];
  }
}

function download(name: string, value: unknown) {
  const blob = new Blob([JSON.stringify(value, null, 2)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

function RequestRow({ row }: { row: Request }) {
  const state = STATE_WORDS[row.state];
  return (
    <li className="grid gap-1 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={row.kind === "erasure" ? "error" : "outline"}>{row.kind === "erasure" ? "Erasure" : "Export"}</Badge>
        <span className="font-medium text-strong">{row.hint}</span>
        <Badge size="sm" variant={state.variant}>
          {state.label}
        </Badge>
      </div>
      <p className="text-sm text-muted-foreground">
        {row.staffName}, {formatWhen(row.createdAt)}. Found {row.found.prospects} prospect{row.found.prospects === 1 ? "" : "s"}, {row.found.contacts} contact{row.found.contacts === 1 ? "" : "s"} and {row.found.partners} partner record{row.found.partners === 1 ? "" : "s"}
        {row.kind === "erasure" ? `; ${row.changed} row${row.changed === 1 ? "" : "s"} erased or blanked so far` : ""}.
        {row.progress ? ` Step ${row.progress.done + 1} of ${row.progress.total}${row.progress.current ? ` (${row.progress.current})` : ""}.` : ""}
      </p>
      {row.reason ? <p className="text-sm text-muted-foreground">Why: {row.reason}</p> : null}
    </li>
  );
}

function Holdings({ data }: { data: Found }) {
  const none = data.prospects.length + data.contacts.length + data.partners.length + data.hiddenPartners === 0;
  return (
    <Panel title={`What Selestial holds for ${data.key.value}`}>
      {none ? (
        data.history.some((row) => row.kind === "erasure" && row.state === "stalled") ? (
          <EmptyState title="An erasure for this address stopped partway." body="The records it searches by are already blanked, so nothing shows here. Resume it below to finish erasing their history." />
        ) : (
          <EmptyState title="Nothing in Growth or Partners has this address or number." body={data.suppressions.length ? "It is on the suppression list below, so it is never messaged." : undefined} />
        )
      ) : (
        <div className="grid gap-4 text-sm">
          {data.prospects.length ? (
            <section className="grid gap-1.5">
              <h3 className="font-semibold text-strong">Prospect records</h3>
              <ul className="grid gap-1">
                {data.prospects.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-2">
                    <span className="text-strong">{p.name}</span>
                    <span className="text-muted-foreground">{p.stage.replace(/_/g, " ")}</span>
                    {p.merged ? (
                      <Badge size="sm" variant="outline">
                        Merged into another record
                      </Badge>
                    ) : null}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {data.contacts.length ? (
            <section className="grid gap-1.5">
              <h3 className="font-semibold text-strong">A contact on someone else&apos;s record</h3>
              <ul className="grid gap-1">
                {data.contacts.map((c) => (
                  <li key={c.id}>
                    <span className="text-strong">{c.name ?? "Unnamed contact"}</span>
                    <span className="text-muted-foreground">
                      {c.role ? `, ${c.role}` : ""} on {c.on}. Only their own messages and their name leave that record.
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {data.partners.length || data.hiddenPartners ? (
            <section className="grid gap-1.5">
              <h3 className="font-semibold text-strong">Partner record</h3>
              {data.hiddenPartners ? <p className="text-muted-foreground">This person is also a partner. Seeing, exporting or erasing it needs Partners access.</p> : null}
              <ul className="grid gap-1">
                {data.partners.map((p) => (
                  <li key={p.id} className="flex flex-wrap items-center gap-2">
                    <span className="text-strong">{p.name}</span>
                    <Badge size="sm" variant="outline">
                      {p.status.replace(/_/g, " ")}
                    </Badge>
                    <span className="text-muted-foreground">code {p.code}</span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      )}
      {data.suppressions.length ? (
        <section className="mt-4 grid gap-1.5 text-sm">
          <h3 className="font-semibold text-strong">Suppression list</h3>
          <ul className="grid gap-1">
            {data.suppressions.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center gap-2">
                <Badge size="sm" variant="error">
                  {s.channel === "sms" ? "Text" : "Email"}
                </Badge>
                <span className="text-strong">{s.address}</span>
                <span className="text-muted-foreground">
                  {s.reason}, {formatWhen(s.at)}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </Panel>
  );
}

function ExportPanel({ data, typed }: { data: Found; typed: string }) {
  const convex = useConvex();
  const begin = useMutation(api.growthDataRights.startExport);
  const { run, busy, error } = useRun();
  const [progress, setProgress] = useState<string | null>(null);
  const empty = data.prospects.length + data.contacts.length + data.partners.length + data.hiddenPartners + data.suppressions.length === 0;
  const save = () =>
    run(async () => {
      const { requestId, pages } = await begin({ key: typed });
      const tables: Rows = {};
      let omitted: unknown = null;
      let notCovered: unknown = null;
      let next: { unit: number; cursor: string | null } | null = { unit: 0, cursor: null };
      let read = 0;
      while (next) {
        setProgress(`Reading part ${Math.min(next.unit + 1, pages)} of ${pages}`);
        const page: { tables: Rows; next: { unit: number; cursor: string | null } | null; omitted: unknown; notCovered: unknown } = await convex.query(api.growthDataRights.exportPage, { requestId, key: typed, ...next });
        addRows(tables, page.tables);
        if (page.omitted) omitted = page.omitted;
        if (page.notCovered) notCovered = page.notCovered;
        next = page.next;
        read += 1;
      }
      const exportedAt = new Date().toISOString();
      download(`selestial-growth-partner-data-${data.key.kind}-${exportedAt.slice(0, 10)}.json`, { format: "selestial.growth-partner-data.v1", exportedAt, foundBy: { kind: data.key.kind, value: data.key.value }, leftOut: omitted, notCovered, tables });
      setProgress(`Downloaded: ${read} part${read === 1 ? "" : "s"}.`);
    });
  return (
    <Panel title="Export">
      <div className="grid gap-3 text-sm">
        <p className="text-muted-foreground">One JSON file with every row about this person: their prospect and merged records, messages, notes, tasks, consent, journeys, imports, suppressions and, for a partner, the profile, links, clicks, referrals, commissions and payouts. Secrets and internal keys are left out, and the file says which and why.</p>
        {!data.can.exportPartners ? <p className="text-muted-foreground">Their partner record needs Partners access to export.</p> : null}
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" disabled={busy || empty || !data.can.exportPartners} onClick={() => void save()}>
            <Download className="size-4" aria-hidden /> Download JSON
          </Button>
          {progress ? <span className="text-muted-foreground">{progress}</span> : null}
        </div>
        <FormError message={error} />
      </div>
    </Panel>
  );
}

function ErasePanel({ data, typed }: { data: Found; typed: string }) {
  const erase = useMutation(api.growthDataRights.erase);
  const { ask, element } = useConfirm();
  const { run, busy, error, setError } = useRun();
  const [reason, setReason] = useState("");
  const [confirm, setConfirm] = useState("");
  const [result, setResult] = useState<string | null>(null);
  // A stopped erasure blanked the addresses this lookup searches by, so it may find nothing left: it can still be resumed.
  const resumable = data.history.some((row) => row.kind === "erasure" && row.state === "stalled");
  const nothing = data.prospects.length + data.contacts.length + data.partners.length + data.hiddenPartners === 0 && !resumable;
  const start = async () => {
    setResult(null);
    if (confirm.trim() !== "ERASE") return setError("Type ERASE to confirm.");
    if (reason.trim().length < 10) return setError("Say why: the request this answers and how the person was verified.");
    setError(null);
    const yes = await ask({
      title: `Erase ${data.key.value}?`,
      body: "Their names, addresses, messages, notes and the words about them are erased from Growth and Partners. This can't be undone. Their addresses stay on the suppression list so they are never messaged again, and a partner's commissions and payouts stay for accounting.",
      details: [
        { label: "Prospect records", value: data.prospects.length },
        { label: "Contacts elsewhere", value: data.contacts.length },
        { label: "Partner records", value: data.partners.length + data.hiddenPartners },
      ],
      confirmLabel: "Erase their data",
      cancelLabel: "Keep their data",
      tone: "danger",
    });
    if (!yes) return;
    await run(async () => {
      const done = await erase({ key: typed, confirm: confirm.trim(), reason: reason.trim() });
      setResult(ERASE_RESULT[done.status]);
      setConfirm("");
    });
  };
  return (
    <Panel title="Erase">
      <div className="grid gap-3 text-sm">
        <p className="text-muted-foreground">Kept on purpose: the addresses on the suppression list (only the address, so they are never contacted again), a partner&apos;s commissions, adjustments and payouts, and the shape of each record (stage and dates) so reports still add up.</p>
        {data.blocked ? (
          <p role="alert" className="flex gap-2 rounded-lg border border-warning/40 bg-warning/8 px-3 py-2 text-strong">
            <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />
            {data.blocked}
          </p>
        ) : null}
        {!data.can.erase ? <p className="text-muted-foreground">Erasing needs the Destructive actions capability{data.partners.length || data.hiddenPartners ? ", and Partners review access for their partner record" : ""}.</p> : null}
        <Field label="Why" hint="The request this answers and how the person was verified. Don't repeat their address.">
          <TextArea value={reason} onChange={(e) => setReason(e.target.value)} disabled={busy || nothing} maxLength={500} />
        </Field>
        <Field label="Type ERASE to confirm">
          <TextInput value={confirm} onChange={(e) => setConfirm(e.target.value)} disabled={busy || nothing} autoComplete="off" />
        </Field>
        <div>
          <Button variant="destructive-outline" disabled={busy || nothing || !data.can.erase || Boolean(data.blocked)} onClick={() => void start()}>
            <Trash2 className="size-4" aria-hidden /> {resumable ? "Resume erasure…" : "Erase…"}
          </Button>
        </div>
        <FormError message={error} />
        {result ? (
          <p role="status" className="text-strong">
            {result}
          </p>
        ) : null}
      </div>
      {element}
    </Panel>
  );
}

function Lookup({ typed }: { typed: string }) {
  const data = useQuery(api.growthDataRights.find, { key: typed });
  if (data === undefined) return <ListSkeleton rows={3} />;
  if (data.status === "invalid") return <FormError message={data.message} />;
  return (
    <div className="grid gap-5">
      <Holdings data={data} />
      <div className="grid gap-5 lg:grid-cols-2">
        <ExportPanel data={data} typed={typed} />
        <ErasePanel data={data} typed={typed} />
      </div>
      {data.history.length ? (
        <Panel title="Earlier requests for this person">
          <ul className="divide-y divide-border">
            {data.history.map((row) => (
              <RequestRow key={row.id} row={row} />
            ))}
          </ul>
        </Panel>
      ) : null}
      <Panel title="Not covered here">
        <ul className="grid list-disc gap-1 pl-5 text-sm text-muted-foreground">
          {data.notCovered.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}

function Recent() {
  const rows = useQuery(api.growthDataRights.requests, {});
  if (rows === undefined) return <ListSkeleton rows={2} />;
  if (!rows.length) return <EmptyState title="No requests yet." body="Exports and erasures appear here, with the address masked." />;
  return (
    <ul className="divide-y divide-border">
      {rows.map((row) => (
        <RequestRow key={row.id} row={row} />
      ))}
    </ul>
  );
}

export function GrowthDataRights() {
  const [text, setText] = useState("");
  const [typed, setTyped] = useState<string | null>(null);
  return (
    <div className="grid gap-5">
      <PageHeader title="Data rights" lead="Export or erase one person's Growth and Partner data, found by their email address or phone number. Opt-outs are kept, so they're never contacted again." />
      <Panel>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            setTyped(text.trim() || null);
          }}
        >
          <Field label="Email address or phone number" className="min-w-0 flex-1 basis-64">
            <TextInput value={text} onChange={(e) => setText(e.target.value)} placeholder="name@example.com or (512) 555-0141" autoComplete="off" />
          </Field>
          <Button type="submit" variant="outline">
            <Search className="size-4" aria-hidden /> Find
          </Button>
        </form>
      </Panel>
      {typed ? <Lookup key={typed} typed={typed} /> : null}
      <Panel title="Recent requests">
        <Recent />
      </Panel>
    </div>
  );
}
