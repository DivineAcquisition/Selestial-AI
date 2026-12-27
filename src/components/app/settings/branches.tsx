"use client";

/** Settings › People: the company's branches, and which of them each person works with. Nothing at all until released. */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox, MultiSelect } from "@/components/ui/selection";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

type Setup = NonNullable<FunctionReturnType<typeof api.branches.setup>>;
type Member = Setup["members"][number];
export type Scope = { branchIds: Id<"branches">[]; propertyIds: Id<"properties">[] };

export function useBranchSetup(): Setup | null | undefined {
  const { companyId, role } = useCompany();
  return useQuery(api.branches.setup, role === "owner" ? { companyId } : "skip");
}

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

function AddBranch({ first, onDone }: { first: boolean; onDone: () => void }) {
  const { companyId } = useCompany();
  const add = useMutation(api.branches.add);
  const { busy, error, run } = useRun();
  const [name, setName] = useState("");
  const [main, setMain] = useState("");
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => (await add({ companyId, name, ...(first ? { mainName: main } : {}) }), onDone()));
      }}
    >
      {first ? (
        <Field label="The branch you have now" hint="Every client, site and cleaner you already have stays with it.">
          <TextInput value={main} onChange={(event) => setMain(event.target.value)} placeholder="Austin" maxLength={60} required />
        </Field>
      ) : null}
      <Field label="The new branch">
        <TextInput value={name} onChange={(event) => setName(event.target.value)} placeholder="Dallas" maxLength={60} required />
      </Field>
      <FormError message={error} />
      <Button type="submit" variant="primary" loading={busy} className="w-full sm:w-fit">
        Add the branch
      </Button>
    </form>
  );
}

function Rename({ branch, onDone }: { branch: Setup["branches"][number]; onDone: () => void }) {
  const { companyId } = useCompany();
  const rename = useMutation(api.branches.rename);
  const { busy, error, run } = useRun();
  const [name, setName] = useState(branch.name);
  return (
    <form className="grid gap-4" onSubmit={(event) => (event.preventDefault(), void run(async () => (await rename({ companyId, branchId: branch.id, name }), onDone())))}>
      <Field label="Name">
        <TextInput value={name} onChange={(event) => setName(event.target.value)} maxLength={60} required />
      </Field>
      <FormError message={error} />
      <Button type="submit" variant="primary" loading={busy} className="w-full sm:w-fit">
        Save
      </Button>
    </form>
  );
}

/** Which branches and sites someone works with. Used for a person already here, and for one being invited. */
export function ScopeFields({ setup, scope, onChange, mustChoose }: { setup: Setup; scope: Scope | null; onChange: (scope: Scope | null) => void; mustChoose?: boolean }) {
  const open = setup.branches.filter((row) => row.status === "active");
  const value = scope ?? { branchIds: [], propertyIds: [] };
  return (
    <div className="grid gap-4">
      {mustChoose ? null : (
        <label className="flex items-start gap-2 text-sm">
          <Checkbox className="mt-0.5" checked={scope === null} onCheckedChange={(on) => onChange(on ? null : { branchIds: [], propertyIds: [] })} />
          <span>
            The whole company
            <span className="block text-xs text-muted-foreground">Every branch, and everything their role allows.</span>
          </span>
        </label>
      )}
      {scope !== null || mustChoose ? (
        <>
          {open.length ? (
            <fieldset className="grid gap-2">
              <legend className="mb-1 text-sm font-medium text-strong">Only these branches</legend>
              {open.map((row) => (
                <label key={row.id} className="flex min-h-8 items-center gap-2 text-sm">
                  <Checkbox checked={value.branchIds.includes(row.id)} onCheckedChange={(on) => onChange({ ...value, branchIds: on ? [...value.branchIds, row.id] : value.branchIds.filter((id) => id !== row.id) })} /> {row.name}
                </label>
              ))}
            </fieldset>
          ) : null}
          <Field label={open.length ? "And these sites (optional)" : "Only these sites"}>
            <MultiSelect value={value.propertyIds as string[]} onValueChange={(next) => onChange({ ...value, propertyIds: next as Id<"properties">[] })} options={setup.sites.map((row) => ({ value: row.id as string, label: row.client ? `${row.name}, ${row.client}` : row.name }))} />
          </Field>
        </>
      ) : null}
    </div>
  );
}

function Access({ member, setup, onDone }: { member: Member; setup: Setup; onDone: () => void }) {
  const { companyId } = useCompany();
  const save = useMutation(api.branches.setAccess);
  const { busy, error, run } = useRun();
  const [scope, setScope] = useState<Scope | null>(member.scope ? { branchIds: member.scope.branchIds, propertyIds: member.scope.sites.map((row) => row.id) } : null);
  return (
    <div className="grid gap-4">
      <ScopeFields setup={setup} scope={scope} onChange={setScope} />
      <p className="text-xs text-muted-foreground">It takes effect at once. Company Chat, hiring, marketing and company settings cover every branch, so someone limited to some can’t use them.</p>
      <FormError message={error} />
      <Button variant="primary" loading={busy} disabled={scope !== null && !scope.branchIds.length && !scope.propertyIds.length} className="w-full sm:w-fit" onClick={() => void run(async () => (await save({ companyId, memberId: member.id, scope }), onDone()))}>
        Save
      </Button>
    </div>
  );
}

export function scopeWords(member: Member, setup: Setup): string {
  if (!member.scope) return "The whole company";
  const names = [...member.scope.branchIds.map((id) => setup.branches.find((row) => row.id === id)?.name ?? "A closed branch"), ...member.scope.sites.map((row) => row.name)];
  return names.length > 3 ? `${names.slice(0, 3).join(", ")} and ${names.length - 3} more` : names.join(", ") || "Nothing yet";
}

export function BranchesPanel() {
  const { companyId } = useCompany();
  const setup = useBranchSetup();
  const close = useMutation(api.branches.close);
  const { busy, error, run } = useRun();
  const [dialog, setDialog] = useState<{ kind: "add" } | { kind: "rename"; branch: Setup["branches"][number] } | { kind: "access"; member: Member } | null>(null);
  // Not released, and nothing was ever set up: there is nothing to say.
  if (!setup || (!setup.open && !setup.branches.length && !setup.members.some((row) => row.scope))) return null;
  const done = () => setDialog(null);
  const several = setup.branches.filter((row) => row.status === "active").length > 1;
  return (
    <Panel
      title="Branches"
      action={
        setup.open ? (
          <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "add" })}>
            Add a branch
          </Button>
        ) : undefined
      }
    >
      <div className="grid gap-5">
        {setup.branches.length ? (
          <ul className="divide-y divide-border">
            {setup.branches.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm first:pt-0">
                <span className="min-w-0">
                  <span className="font-medium text-strong">{row.name}</span>{" "}
                  {row.main ? (
                    <Badge size="sm" variant="outline">
                      Main
                    </Badge>
                  ) : row.status === "closed" ? (
                    <Badge size="sm" variant="secondary">
                      Closed
                    </Badge>
                  ) : null}
                  <span className="block text-xs text-muted-foreground">
                    {plural(row.clients, "client")}, {plural(row.sites, "site")}, {plural(row.cleaners, "cleaner")}
                  </span>
                </span>
                {row.status === "active" ? (
                  <span className="flex gap-1.5">
                    <Button size="sm" variant="ghost" aria-label={`Rename ${row.name}`} onClick={() => setDialog({ kind: "rename", branch: row })}>
                      Rename
                    </Button>
                    {row.main ? null : (
                      <Button size="sm" variant="ghost" aria-label={`Close ${row.name}`} disabled={busy} onClick={() => void run(async () => void (await close({ companyId, branchId: row.id })))}>
                        Close
                      </Button>
                    )}
                  </span>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Your company works as one branch. Add another when you run a second location: you can then look at one at a time, and limit people to some.</p>
        )}
        <FormError message={error} />
        {setup.members.length && (several || setup.open) ? (
          <div>
            <h3 className="mb-1 text-sm font-medium text-strong">Who works with what</h3>
            <ul className="divide-y divide-border">
              {setup.members.map((member) => (
                <li key={member.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                  <span className="min-w-0">
                    <span className="font-medium text-strong">{member.name}</span> <span className="text-muted-foreground capitalize">{member.role}</span>
                    <span className="block text-xs text-muted-foreground">{scopeWords(member, setup)}</span>
                  </span>
                  <Button size="sm" variant="outline" aria-label={`Change what ${member.name} works with`} onClick={() => setDialog({ kind: "access", member })}>
                    Change
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
      <Modal open={dialog !== null} onClose={done} title={dialog?.kind === "add" ? "Add a branch" : dialog?.kind === "rename" ? `Rename ${dialog.branch.name}` : dialog ? `What ${dialog.member.name} works with` : ""}>
        {dialog?.kind === "add" ? <AddBranch first={!setup.branches.length} onDone={done} /> : null}
        {dialog?.kind === "rename" ? <Rename branch={dialog.branch} onDone={done} /> : null}
        {dialog?.kind === "access" ? <Access member={dialog.member} setup={setup} onDone={done} /> : null}
      </Modal>
    </Panel>
  );
}

/** The role choices for a person: Supervisor is one of them once branches are released, or when they already are one. */
export function roleOptions(setup: Setup | null | undefined, current?: string): { value: string; label: string }[] {
  return [
    { value: "office", label: "Office" },
    ...(setup?.open || current === "supervisor" ? [{ value: "supervisor", label: "Supervisor" }] : []),
    { value: "manager", label: "Manager" },
  ];
}

/** For the invitation form: what the person will work with, from the day they join. */
export function InviteScope({ setup, role, scope, onChange }: { setup: Setup | null | undefined; role: string; scope: Scope | null; onChange: (scope: Scope | null) => void }) {
  if (!setup?.open || (role !== "supervisor" && setup.branches.length < 2)) return null;
  return (
    <div className="rounded-xl border border-border p-3">
      <ScopeFields setup={setup} scope={scope} onChange={onChange} />
    </div>
  );
}
