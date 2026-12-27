"use client";

/** The month's report to the client: exactly the email that would go, a note to add, and a person to send it to. */
import { useMutation } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/fields/confirm";
import { Select } from "@/components/ui/selection";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { addMonth, monthWords } from "../../../../convex/lib/commercial/fees";
import { MonthPicker } from "./contract-money";

/** This month where the company is. UTC is already in the next one on a month's last evening. */
const thisMonth = (timezone: string) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit" }).format(new Date()).slice(0, 7);

export function ClientReport({ contractId }: { contractId: Id<"serviceContracts"> }) {
  const { companyId, timezone } = useCompany();
  const [now] = useState(() => thisMonth(timezone));
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(now);
  const data = useStableQuery(api.commercialReports.preview, open ? { companyId, contractId, month } : "skip");
  const saveNote = useMutation(api.commercialReports.saveNote);
  const send = useMutation(api.commercialReports.send);
  const { busy, error, run } = useRun();
  const { ask, element } = useConfirm();
  const [note, setNote] = useState<string | null>(null);
  const [to, setTo] = useState<string>("");
  const [said, setSaid] = useState<string | null>(null);
  const ready = data?.allowed ? data : null;
  const person = ready?.people.find((row) => row.to === (to || ready.people[0]?.to));
  const words = note ?? ready?.note ?? "";
  const unsaved = ready !== null && words.trim() !== (ready.note ?? "");
  return (
    <Panel
      title="Report to the client"
      action={
        open ? (
          <MonthPicker
            month={month}
            first={addMonth(now, -12)}
            last={now}
            onChange={(next) => {
              setMonth(next);
              setNote(null);
              setSaid(null);
            }}
          />
        ) : (
          <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
            Prepare a report
          </Button>
        )
      }
    >
      {element}
      {!open ? (
        <p className="text-sm text-muted-foreground">Visits, work done and what inspections found, for the client. Costs, pay and staff names are never in it. Nothing goes until you send it.</p>
      ) : data === undefined ? (
        <p className="text-sm text-muted-foreground">Putting {monthWords(month)} together…</p>
      ) : !ready ? (
        <p className="text-sm text-muted-foreground">{data.allowed ? "" : data.why}</p>
      ) : (
        <div className="grid gap-4">
          <div aria-busy={ready.month !== month} className="rounded-xl border border-border bg-muted/30 p-3 sm:p-4">
            <p className="text-sm font-medium text-strong">{ready.email.subject}</p>
            <p className="mt-2 text-sm break-words whitespace-pre-line text-foreground">{ready.email.body}</p>
          </div>
          <Field label="Your note to the client (optional)" hint="Shows at the top, above the figures.">
            <TextArea rows={3} value={words} onChange={(event) => setNote(event.target.value)} maxLength={2000} />
          </Field>
          {unsaved ? (
            <span>
              <Button
                size="sm"
                variant="outline"
                loading={busy}
                onClick={() =>
                  void run(async () => {
                    await saveNote({ companyId, contractId, month: ready.month, revision: ready.revision, note: words });
                    setNote(null);
                  })
                }
              >
                Save the note and update the preview
              </Button>
            </span>
          ) : null}
          {ready.people.length ? (
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Send to" className="min-w-64 flex-1">
                <Select value={person?.to ?? ""} onValueChange={(next) => setTo(next ?? "")} options={ready.people.map((row) => ({ value: row.to, label: `${row.name} (${row.to})${row.manager ? ", facility manager" : ""}` }))} />
              </Field>
              <Button
                variant="primary"
                disabled={busy || unsaved || !person || person.problem !== null}
                onClick={() =>
                  void ask({
                    title: `Send ${monthWords(ready.month)}'s report?`,
                    body: `${person!.name} gets this email at ${person!.to}.${ready.over ? "" : " The month isn't over, so it covers the visits up to today."}`,
                    confirmLabel: "Send the report",
                    cancelLabel: "Not yet",
                    action: async () => {
                      const result = await send({ companyId, contractId, month: ready.month, contactId: person!.contactId, to: person!.to, bindsTo: person!.bindsTo });
                      setSaid(result.repeated ? "This report was just sent, so it wasn't sent twice." : result.words);
                    },
                  })
                }
              >
                Send the report
              </Button>
            </div>
          ) : (
            <p className="text-sm text-warning-foreground">Nobody at this client has an email address on file. Add one to a contact first.</p>
          )}
          {person?.problem ? <p className="text-sm text-warning-foreground">{person.problem}</p> : null}
          {unsaved ? <p className="text-xs text-muted-foreground">Save your note before sending, so the preview is exactly what goes.</p> : null}
          <FormError message={error} />
          {said ? (
            <p role="status" className="text-sm text-success-foreground">
              {said}
            </p>
          ) : null}
          {ready.sent.length ? (
            <ul className="grid gap-1 text-xs text-muted-foreground">
              {ready.sent.map((row) => (
                <li key={row.at}>
                  {row.delivery.words} to {row.name} by {row.by} on {new Date(row.at).toLocaleDateString("en-US", { month: "short", day: "numeric" })}
                  {row.changed ? ". The month has changed since" : ""}.
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      )}
    </Panel>
  );
}
