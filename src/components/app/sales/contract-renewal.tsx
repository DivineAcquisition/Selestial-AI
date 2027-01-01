"use client";

/** When a contract ends, who is reminded, and what a person decided. Nothing here renews, reprices or tells the client. */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Chip } from "./kit";

type Data = NonNullable<FunctionReturnType<typeof api.commercialBilling.renewal>>;
type View = NonNullable<Data["view"]>;
const dateWords = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
export const leftWords = (days: number) => (days < 0 ? `${-days} ${days === -1 ? "day" : "days"} ago` : days === 0 ? "today" : `in ${days} ${days === 1 ? "day" : "days"}`);

function Plan({ contractId, data, view, onDone }: { contractId: Id<"serviceContracts">; data: Data; view: View; onDone: () => void }) {
  const { companyId } = useCompany();
  const save = useMutation(api.commercialBilling.planRenewal);
  const { busy, error, run } = useRun();
  const [days, setDays] = useState(view.reminderDays.join(", "));
  const [owner, setOwner] = useState<string>(view.owner?.id ?? "");
  const [note, setNote] = useState(view.note ?? "");
  return (
    <form
      className="grid gap-3 border-t border-border pt-3"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await save({ companyId, contractId, endsOn: view.endsOn, reminderDays: days.split(/[,\s]+/).filter(Boolean).map(Number), ownerId: (owner || null) as Id<"members"> | null, note });
          onDone();
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Remind us, days before the end" hint="Separate them with commas.">
          <TextInput value={days} onChange={(event) => setDays(event.target.value)} inputMode="numeric" />
        </Field>
        <Field label="Who decides">
          <Select value={owner} onValueChange={(next) => setOwner(next ?? "")} placeholder="Nobody named" emptyLabel="Nobody named" options={data.members.map((row) => ({ value: row.id as string, label: row.name }))} />
        </Field>
      </div>
      <Field label="Note for the reminder">
        <TextInput value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} />
      </Field>
      <FormError message={error} />
      <span className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" variant="primary" loading={busy}>
          Save the reminders
        </Button>
        <Button size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </span>
    </form>
  );
}

export function ContractRenewal({ contractId }: { contractId: Id<"serviceContracts"> }) {
  const { companyId } = useCompany();
  const data = useQuery(api.commercialBilling.renewal, { companyId, contractId });
  const decide = useMutation(api.commercialBilling.decideRenewal);
  const { busy, error, run } = useRun();
  const [planning, setPlanning] = useState(false);
  const [note, setNote] = useState("");
  if (data === undefined) return <Skeleton className="h-28 rounded-2xl" />;
  if (!data) return null;
  const view = data.view;
  if (!view)
    return (
      <Panel title="Renewal">
        <p className="text-sm text-muted-foreground">This contract runs month to month, so it has no end date to plan for.</p>
      </Panel>
    );
  const choose = (decision: "renew" | "change" | "end" | null) =>
    void run(async () => {
      await decide({ companyId, contractId, endsOn: view.endsOn, decision, note });
      setNote("");
    });
  return (
    <Panel title="Renewal">
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="font-medium text-strong">
            {view.renewsItself ? "Set to renew" : view.daysLeft < 0 ? "Ended" : "Ends"} {dateWords(view.endsOn)}
          </span>
          <span className="text-muted-foreground">{leftWords(view.daysLeft)}</span>
          {view.decision ? <Chip tone="success">{view.decision.words}</Chip> : view.daysLeft <= Math.max(0, ...view.reminderDays) ? <Chip tone="warning">Needs a decision</Chip> : null}
        </div>
        <p className="text-xs text-muted-foreground">
          {view.from === "agreement" ? "From the signed agreement." : "Counted from the first day of service. The agreement's own date is used once it is recorded there."} {view.renewsItself ? "The agreement says it renews automatically unless someone gives notice. " : ""}
          {view.reminderDays.length ? `Reminders ${view.reminderDays.join(", ")} days before, inside your company only.` : "No reminders."}
          {view.owner ? ` ${view.owner.name} decides.` : ""}
        </p>
        {view.note ? <p className="text-sm">{view.note}</p> : null}
        {view.decision ? (
          <p className="text-sm text-muted-foreground">
            Decided by {view.decision.by}
            {view.decision.note ? `: ${view.decision.note}` : ""}. New terms still need their own proposal or agreement.
          </p>
        ) : null}
        {data.canManage && planning ? <Plan contractId={contractId} data={data} view={view} onDone={() => setPlanning(false)} /> : null}
        {data.canManage && !planning ? (
          <>
            {!view.decision ? (
              <Field label="Note with your decision (optional)">
                <TextInput value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} />
              </Field>
            ) : null}
            <span className="flex flex-wrap gap-2">
              {view.decision ? (
                <Button size="sm" variant="outline" disabled={busy} onClick={() => choose(null)}>
                  Decide again
                </Button>
              ) : (
                <>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => choose("renew")}>
                    Renew it
                  </Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => choose("change")}>
                    Change the terms
                  </Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={() => choose("end")}>
                    Let it end
                  </Button>
                </>
              )}
              <Button size="sm" variant="ghost" onClick={() => setPlanning(true)}>
                Edit reminders
              </Button>
            </span>
            <p className="text-xs text-muted-foreground">Recording a decision changes no price, visit or agreement, and tells the client nothing.</p>
          </>
        ) : null}
        <FormError message={error} />
      </div>
    </Panel>
  );
}
