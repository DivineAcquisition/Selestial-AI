"use client";

/** A membership's visits on its plan: how many are left, booked and used, and each month on its own. */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { DIVIDE, Figure, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { Button } from "@/components/ui/button";
import { calendarDate } from "@/lib/app/finance";
import { dayWords, many } from "@/lib/app/recurring";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { Access } from "./frame";

export function Included({ planId, access }: { planId: Id<"servicePlans">; access: Access }) {
  const { companyId } = useCompany();
  const data = useQuery(api.memberships.forPlan, { companyId, planId });
  const adjust = useMutation(api.memberships.adjust);
  const { busy, error, run } = useRun();
  const [lot, setLot] = useState<{ id: Id<"membershipLots">; key: string } | null>(null);
  const [units, setUnits] = useState("1");
  const [reason, setReason] = useState("");
  if (!data) return null;
  const month = data.months[0];
  return (
    <section aria-label={data.name} className="grid gap-3 rounded-2xl bg-brand-500/[.05] p-4 dark:bg-brand-500/15">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-strong">{data.name}</h3>
          <Small>{data.nextPeriodOn ? `Next month begins ${dayWords(data.nextPeriodOn)}` : "Ended"}</Small>
        </div>
        <div className="text-right">
          <Figure className="text-[1.35rem]">{data.units.free}</Figure>
          <Small>free to use</Small>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        {many(data.units.reserved, "visit")} booked, {data.units.spent} used, {data.units.expired} ran out{data.units.adjusted ? `, ${Math.abs(data.units.adjusted)} ${data.units.adjusted > 0 ? "added" : "taken away"} by you` : ""}.
      </p>
      {data.change ? <Small>Changes to version {data.change.version} on {calendarDate(data.change.from)}.</Small> : null}
      <details className="text-sm">
        <summary className="w-fit cursor-pointer font-medium text-brand-700 dark:text-brand-300">Month by month</summary>
        <ul className={DIVIDE}>
          {data.months.map((row) => (
            <li key={row.id} className="flex flex-wrap justify-between gap-2 py-2 text-muted-foreground">
              <span>
                {dayWords(row.from)} to {dayWords(row.through)}
              </span>
              <span className="tabular-nums">
                {row.given + row.adjusted} given, {row.spent} used, {row.free} free
              </span>
            </li>
          ))}
        </ul>
      </details>
      {access.can.settings && month && access.can.memberships ? (
        <Button size="sm" variant="outline" className="justify-self-start pointer-coarse:h-11" onClick={() => setLot({ id: month.id, key: `adjust-${crypto.randomUUID()}` })}>
          Add or take away visits
        </Button>
      ) : null}
      <Modal open={lot !== null} onClose={() => setLot(null)} title="Add or take away visits" description={month ? `For ${dayWords(month.from)} to ${dayWords(month.through)}. This changes visits, not money.` : undefined}>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              await adjust({ companyId, lotId: lot!.id, units: Number(units), reason, key: lot!.key });
              setReason("");
              setLot(null);
            });
          }}
        >
          <Field label="Visits" hint="Use a minus to take away.">
            <TextInput type="number" inputMode="numeric" value={units} min={-31} max={31} step={1} onChange={(event) => setUnits(event.target.value)} required />
          </Field>
          <Field label="Why">
            <TextInput value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} required />
          </Field>
          <FormError message={error} />
          <Button type="submit" variant="primary" className="justify-self-start" loading={busy} disabled={!reason.trim() || !Number(units)}>
            Save
          </Button>
        </form>
      </Modal>
    </section>
  );
}
