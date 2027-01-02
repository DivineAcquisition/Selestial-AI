"use client";

/** Recurring's switches. Each says what stops and what goes on, asks why, and is kept with who pressed it. */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { Box, DIVIDE, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { moment } from "@/lib/app/finance";

import { api } from "../../../../convex/_generated/api";
import { RecurringPage } from "./frame";

export function RecurringSettings() {
  return (
    <RecurringPage tab={null} title="What may run for your repeating clients">
      {() => <Body />}
    </RecurringPage>
  );
}

function Body() {
  const { companyId, timezone } = useCompany();
  const data = useQuery(api.recurringControls.list, { companyId });
  const set = useMutation(api.recurringControls.set);
  const { busy, error, run } = useRun();
  const [picked, setPicked] = useState<{ control: NonNullable<typeof data>["rows"][number]["control"]; name: string; on: boolean; then: string } | null>(null);
  const [reason, setReason] = useState("");
  if (!data) return <Skeleton className="h-96 rounded-3xl" />;
  return (
    <Box label="Switches">
      {data.canChange ? null : <Small className="pb-3">Only the Owner can change these.</Small>}
      <ul className={DIVIDE}>
        {data.rows.map((row) => (
          <li key={row.control} className="flex items-start gap-4 py-3.5 first:pt-0 last:pb-0">
            <div className="min-w-0 flex-1">
              <p id={`switch-${row.control}`} className="text-sm font-semibold text-strong">
                {row.name}
              </p>
              <Small>{row.on ? row.whenOn : row.whenOff}</Small>
              {row.changed ? (
                <Small>
                  {row.on ? "Switched on" : "Switched off"} by {row.changed.by}, {moment(row.changed.at, timezone, true)}: {row.changed.reason}
                </Small>
              ) : null}
            </div>
            <Switch labelledBy={`switch-${row.control}`} checked={row.on} disabled={!data.canChange} onChange={(next: boolean) => setPicked({ control: row.control, name: row.name, on: next, then: next ? row.whenOn : row.whenOff })} />
          </li>
        ))}
      </ul>
      <Modal open={picked !== null} onClose={() => setPicked(null)} title={picked ? `Switch ${picked.on ? "on" : "off"}: ${picked.name}` : ""} description={picked?.then}>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await set({ companyId, control: picked!.control, on: picked!.on, reason });
              setReason("");
              setPicked(null);
            });
          }}
        >
          <Field label="Why">
            <TextInput value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} required />
          </Field>
          <FormError message={error} />
          <div className="flex gap-2">
            <Button type="submit" variant={picked?.on ? "primary" : "destructive"} loading={busy} disabled={!reason.trim()}>
              Switch {picked?.on ? "on" : "off"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => setPicked(null)}>
              Cancel
            </Button>
          </div>
        </form>
      </Modal>
    </Box>
  );
}
