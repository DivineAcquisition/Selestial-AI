"use client";

/**
 * Who can do what with workflows (convex/lib/workflows/powers.ts). Each person starts with what their role could
 * always do; the Owner changes one person at a time, and can always put them back.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { POWER_WORDS, WORKFLOW_POWERS, type WorkflowPower } from "../../../../convex/lib/workflows/powers";

type Person = { id: Id<"members">; name: string; role: string; workflowPowers: readonly WorkflowPower[]; workflowPowersSet: boolean };

/** What a person has now, in one line. */
export function powerSummary(powers: readonly WorkflowPower[]): string {
  if (!powers.length) return "No access to Workflows";
  if (powers.length === WORKFLOW_POWERS.length) return "Everything";
  return powers.map((power) => POWER_WORDS[power].label).join(", ");
}

/** Anything beyond looking needs looking, and taking looking away takes the rest. */
export function togglePower(powers: readonly WorkflowPower[], power: WorkflowPower, on: boolean): WorkflowPower[] {
  if (!on && power === "view") return [];
  const next = new Set<WorkflowPower>(on ? [...powers, "view", power] : powers.filter((one) => one !== power));
  return WORKFLOW_POWERS.filter((one) => next.has(one));
}

function PersonRow({ person, owner }: { person: Person; owner: boolean }) {
  const { companyId } = useCompany();
  const save = useMutation(api.members.setWorkflowPowers);
  const { busy, error, run } = useRun();
  const [draft, setDraft] = useState<WorkflowPower[] | null>(null);
  const isOwner = person.role === "owner";
  const close = () => setDraft(null);
  return (
    <li className="grid gap-3 py-3 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="flex flex-wrap items-center gap-2 font-medium text-strong">
            {person.name}
            <Badge variant="outline" size="sm" className="capitalize">
              {person.role}
            </Badge>
          </span>
          <span className="block text-xs text-muted-foreground">
            {isOwner ? "Everything, always" : powerSummary(person.workflowPowers)}
            {person.workflowPowersSet ? " · set by the Owner" : ""}
          </span>
        </span>
        {owner && !isOwner && draft === null ? (
          <Button size="sm" variant="outline" onClick={() => setDraft([...person.workflowPowers])}>
            Change
          </Button>
        ) : null}
      </div>
      {draft ? (
        <fieldset className="grid gap-3 rounded-xl border border-border bg-muted/30 p-3" disabled={busy}>
          <legend className="sr-only">What {person.name} can do with workflows</legend>
          {WORKFLOW_POWERS.map((power) => (
            <label key={power} className="flex items-start gap-2.5">
              <Checkbox checked={draft.includes(power)} onCheckedChange={(on) => setDraft(togglePower(draft, power, on === true))} aria-label={POWER_WORDS[power].label} className="mt-0.5" />
              <span>
                <span className="block font-medium text-strong">{POWER_WORDS[power].label}</span>
                <span className="block text-xs text-muted-foreground">{POWER_WORDS[power].detail}</span>
              </span>
            </label>
          ))}
          <FormError message={error} />
          <div className="flex flex-wrap gap-2">
            <Button size="sm" loading={busy} onClick={() => void run(async () => (await save({ companyId, memberId: person.id, powers: draft }), close()))}>
              Save
            </Button>
            <Button size="sm" variant="ghost" onClick={close}>
              Cancel
            </Button>
            {person.workflowPowersSet ? (
              <Button size="sm" variant="ghost" onClick={() => void run(async () => (await save({ companyId, memberId: person.id, powers: null }), close()))}>
                Use the {person.role} defaults
              </Button>
            ) : null}
          </div>
        </fieldset>
      ) : null}
    </li>
  );
}

export function WorkflowAccess() {
  const { companyId, role } = useCompany();
  const members = useQuery(api.members.list, { companyId });
  return (
    <Panel title="Workflow permissions">
      <p className="text-xs leading-relaxed text-muted-foreground">Who can build, publish and stop workflows. A workflow never does more than its agent is allowed to, whoever publishes it.</p>
      {members ? (
        <ul className="mt-2 divide-y divide-border">
          {members.map((member) => (
            <PersonRow key={member.id} person={member} owner={role === "owner"} />
          ))}
        </ul>
      ) : (
        <Skeleton className="mt-3 h-16" />
      )}
      {role !== "owner" ? <p className="mt-2 text-xs text-muted-foreground">Only the Owner changes these.</p> : null}
    </Panel>
  );
}
