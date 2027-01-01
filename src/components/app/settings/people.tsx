"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { ChoiceChips, Select } from "@/components/ui/selection";
import { Invitations } from "@/components/app/screens/misc";
import { Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../convex/_generated/api";
import { AREA_NAMES, areasFor, JOBS, jobOf, type Part, PART_WORDS, PARTS, partsOf } from "../../../../convex/lib/areas";
import { useConfirm } from "@/components/ui/fields/confirm";
import { BranchesPanel, roleOptions, useBranchSetup } from "./branches";
import { WorkflowAccess } from "./workflow-access";

const ROLE_WORDS: Record<string, string> = {
  owner: "Everything, including people, authority, rules and billing.",
  manager: "Operations and approvals. No people, authority or billing changes.",
  office: "Works customers, visits and tasks, and the tasks handed to a person.",
};
const SUPERVISOR_WORDS = "Runs the buildings they are given: shifts, crews, inspections and supplies. No prices, billing or settings.";

type Member = FunctionReturnType<typeof api.members.list>[number];
const OWN = "own";

/** Where someone works, in words: what their job holds, or each part the Owner chose. Null when nothing is left out. */
export function whereWords(areas: Member["areas"]): string | null {
  if (jobOf(areas) === "everything") return null;
  const parts = partsOf(areas);
  return parts.length === 1 ? PART_WORDS[parts[0]] : parts.map((part) => AREA_NAMES[part]).join(", ");
}

/** The job someone does here, which is where they work. "Choose yourself" opens the parts below their name. */
function useJob(member: Member) {
  const { companyId } = useCompany();
  const save = useMutation(api.members.setAreas);
  const { busy, error, run } = useRun();
  const [choosing, setChoosing] = useState(false);
  const own = choosing || jobOf(member.areas) === null;
  const keep = (parts: readonly Part[]) => run(async () => void (await save({ companyId, memberId: member.id, areas: areasFor(parts) })));
  const picker = (
    <Select
      value={own ? OWN : jobOf(member.areas)}
      onValueChange={(next) => {
        const job = JOBS.find((row) => row.id === next);
        setChoosing(!job);
        if (job) void keep(job.parts);
      }}
      options={[...JOBS.map((job) => ({ value: job.id as string, label: job.name })), { value: OWN, label: "Choose yourself" }]}
      className="w-auto min-w-36 py-1.5"
      disabled={busy}
      aria-label={`Job for ${member.name}`}
    />
  );
  const parts = own ? (
    <ChoiceChips density="compact" aria-label={`Where ${member.name} works`} disabled={busy} options={PARTS.map((part) => ({ value: part, label: AREA_NAMES[part] }))} value={partsOf(member.areas)} onValueChange={(next) => next.length && void keep(next)} />
  ) : null;
  return { picker, parts, error };
}

function PersonRow({ member, owner, setup, busy, onRole, onRemove }: { member: Member; owner: boolean; setup: ReturnType<typeof useBranchSetup>; busy: boolean; onRole: (role: "manager" | "office" | "supervisor") => void; onRemove: () => void }) {
  const job = useJob(member);
  const changes = owner && member.role !== "owner";
  // A Supervisor's work is the buildings they are given, so there is no job to pick.
  const picks = changes && member.role !== "supervisor";
  const where = member.role === "owner" || member.role === "supervisor" ? null : whereWords(member.areas);
  return (
    <li className="grid gap-2.5 py-2.5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="min-w-0">
          <span className="font-medium text-strong">{member.name}</span>
          <span className="block text-xs text-muted-foreground">
            {member.email}
            {member.status === "invited" ? " · invited, not joined yet" : ""}
          </span>
          {where && !(picks && job.parts) ? <span className="block text-xs text-muted-foreground">{where}</span> : null}
        </span>
        <span className="flex flex-wrap items-center gap-2">
          {picks ? job.picker : null}
          {changes ? (
            <>
              <Select value={member.role} onValueChange={(next) => onRole((next ?? "") as "manager" | "office" | "supervisor")} options={roleOptions(setup, member.role)} className="w-auto min-w-28 py-1.5" disabled={busy} aria-label={`Role for ${member.name}`} />
              <Button size="sm" variant="ghost" disabled={busy} onClick={onRemove}>
                Remove access
              </Button>
            </>
          ) : (
            <Badge variant="outline" size="sm" className="capitalize">
              {member.role}
            </Badge>
          )}
        </span>
      </div>
      {picks ? job.parts : null}
      {picks ? <FormError message={job.error} /> : null}
    </li>
  );
}

export function PeopleAccess() {
  const { companyId, role } = useCompany();
  const members = useQuery(api.members.list, { companyId });
  const setRole = useMutation(api.members.setRole);
  const remove = useMutation(api.members.remove);
  const { busy, error, run } = useRun();
  const { ask, element: confirmDialog } = useConfirm();
  const owner = role === "owner";
  const setup = useBranchSetup();
  return (
    <div className="grid gap-5">
      {confirmDialog}
      <Panel title="People">
        {members ? (
          <ul className="divide-y divide-border">
            {members.map((member) => (
              <PersonRow key={member.id} member={member} owner={owner} setup={setup} busy={busy} onRole={(role) => void run(() => setRole({ companyId, memberId: member.id, role }))} onRemove={() => void ask({
                title: `Remove ${member.name}'s access?`,
                body: "They lose access to this company at once. Records they made stay.",
                details: [
                  { label: "Email", value: member.email },
                  { label: "Role", value: member.role },
                ],
                confirmLabel: "Remove access",
                cancelLabel: "Keep access",
                tone: "danger",
                action: () => remove({ companyId, memberId: member.id }),
              })} />
            ))}
          </ul>
        ) : (
          <Skeleton className="h-16" />
        )}
        <div className="mt-2">
          <FormError message={error} />
        </div>
        {!owner ? <p className="mt-3 text-xs text-muted-foreground">Only the Owner invites people, changes roles and removes access.</p> : <div className="mt-3 grid gap-1 text-xs text-muted-foreground">
            <p>A job takes effect at once, and their menu leaves out the rest. Without day-to-day work they can look at clients and visits, but not change them.</p>
            <p>Everything leaves out Revenue. A Bookkeeper has it: they prepare invoices and record payments and expenses. Sending, refunds and cleaner pay stay with the Owner, who cannot be removed or demoted here.</p>
          </div>}
        {owner ? <Invitations /> : null}
      </Panel>
      <BranchesPanel />
      <WorkflowAccess />
      <Panel title="What each role can do">
        <dl className="grid gap-3 text-sm sm:grid-cols-3">
          {Object.entries({ ...ROLE_WORDS, ...(setup?.open ? { supervisor: SUPERVISOR_WORDS } : {}) }).map(([name, words]) => (
            <div key={name}>
              <dt className="font-medium capitalize text-strong">{name}</dt>
              <dd className="text-xs leading-relaxed text-muted-foreground">{words}</dd>
            </div>
          ))}
        </dl>
      </Panel>
    </div>
  );
}
