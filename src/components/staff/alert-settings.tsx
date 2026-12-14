"use client";

/**
 * Staff › Operations › Overview, bottom: who staff alerts reach and when (convex/alertSettings.ts, section 33). Every
 * staff member sees the settings and who receives alerts; a staff admin changes them. Critical incidents always
 * alert and are never held by the cooldown, whatever is set here.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { FormError, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CheckboxRow, SegmentedControl, SwitchRow } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

type View = FunctionReturnType<typeof api.alertSettings.view>;
type Severity = View["minSeverity"];

const SEVERITY_OPTIONS: readonly { id: Severity; label: string }[] = [
  { id: "critical", label: "Critical only" },
  { id: "high", label: "High and up" },
  { id: "medium", label: "Medium and up" },
];
const SEVERITY_WORDS: Record<Severity, string> = { critical: "critical incidents only", high: "high and critical incidents", medium: "medium, high and critical incidents" };

function Editor({ view, onDone }: { view: View; onDone: () => void }) {
  const update = useMutation(api.alertSettings.update);
  const { busy, error, run } = useRun();
  const [minSeverity, setMinSeverity] = useState<Severity>(view.minSeverity);
  const [textCritical, setTextCritical] = useState(view.textCritical);
  const [cooldown, setCooldown] = useState(String(view.cooldownMinutes));
  const [everyone, setEveryone] = useState(!view.chosen);
  const [chosen, setChosen] = useState<Set<Id<"staff">>>(new Set(view.staff.filter((row) => row.receiving).map((row) => row.id)));
  const toggle = (id: Id<"staff">, on: boolean) => setChosen((now) => {
    const next = new Set(now);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  });
  return (
    <form
      className="grid gap-4 px-4 py-3 text-sm sm:px-5"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await update({ minSeverity, textCritical, cooldownMinutes: Number(cooldown), recipients: everyone ? null : [...chosen] });
          onDone();
        });
      }}
    >
      <FormError message={error} />
      <SegmentedControl label="Incidents needing staff that alert" value={minSeverity} options={SEVERITY_OPTIONS} onChange={setMinSeverity} />
      <label className="grid gap-1">
        <span className="font-medium text-strong">Cooldown, minutes</span>
        <span className="text-muted-foreground">An incident that comes back within this long of its last alert doesn’t alert again. 0 to 1440.</span>
        <Input type="number" inputMode="numeric" min={0} max={1440} step={1} value={cooldown} onChange={(event) => setCooldown(event.target.value)} className="max-w-32" />
      </label>
      <SwitchRow title="Text critical incidents" description="To each recipient’s confirmed alert phone, from Selestial’s notice sender. Never billed to a company." checked={textCritical} onChange={setTextCritical} />
      <div className="grid gap-2">
        <CheckboxRow title="Every admin and support member" description="Anyone added later receives alerts too." checked={everyone} onCheckedChange={setEveryone} />
        {everyone ? null : (
          <div className="grid gap-1 pl-6">
            {view.staff.map((row) => (
              <CheckboxRow key={row.id} title={row.name} description={`${row.role}${row.phoneConfirmed ? " · alert phone confirmed" : ""}`} checked={chosen.has(row.id)} onCheckedChange={(on) => toggle(row.id, on)} density="compact" />
            ))}
          </div>
        )}
      </div>
      <div className="flex gap-2">
        <Button type="submit" size="sm" loading={busy} disabled={!everyone && chosen.size === 0}>
          Save
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={onDone} disabled={busy}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function AlertSettingsPanel() {
  const view = useQuery(api.alertSettings.view, {});
  const [editing, setEditing] = useState(false);
  if (view === undefined) return <Skeleton className="h-40" />;
  const receiving = view.staff.filter((row) => row.receiving);
  return (
    <Panel
      title="Staff alerts"
      action={view.canEdit && !editing ? (
        <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
          Change
        </Button>
      ) : null}
    >
      {editing ? (
        <Editor view={view} onDone={() => setEditing(false)} />
      ) : (
        <dl className="grid gap-2 px-4 py-3 text-sm sm:px-5">
          <div className="grid gap-0.5">
            <dt className="text-muted-foreground">Alerts for</dt>
            <dd className="text-strong">{SEVERITY_WORDS[view.minSeverity]} that need staff, recovery that ran out, and companies asking for help. Critical always alerts.</dd>
          </div>
          <div className="grid gap-0.5">
            <dt className="text-muted-foreground">Reaching</dt>
            <dd className="flex flex-wrap gap-1.5">
              {receiving.length ? receiving.map((row) => <Badge key={row.id} variant="outline" size="sm">{row.name}</Badge>) : <span className="text-warning-foreground">Nobody: no active admin or support member.</span>}
              {view.chosen ? null : <span className="text-xs text-muted-foreground">(every admin and support member)</span>}
            </dd>
          </div>
          <div className="grid gap-0.5">
            <dt className="text-muted-foreground">Texts</dt>
            <dd className="text-strong">{view.textCritical ? "Critical incidents are also texted to confirmed alert phones." : "Off: email only."}</dd>
          </div>
          <div className="grid gap-0.5">
            <dt className="text-muted-foreground">Cooldown</dt>
            <dd className="text-strong">{view.cooldownMinutes ? `${view.cooldownMinutes} minutes before an incident that came back alerts again` : "None: every new open period alerts"}</dd>
          </div>
          {view.updatedAt ? <p className="text-xs text-muted-foreground">Last changed by {view.updatedBy} on {new Date(view.updatedAt).toLocaleString()}.</p> : <p className="text-xs text-muted-foreground">Defaults: nobody has changed these yet.</p>}
          <p className="text-xs text-muted-foreground">Independent of this backend, the uptime workflow probes the site every five minutes and opens a GitHub issue when it fails.</p>
        </dl>
      )}
    </Panel>
  );
}
