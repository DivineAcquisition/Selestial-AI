"use client";

/**
 * Looking at one branch, or all of them. Every screen under it asks for that branch only, because the choice is added to
 * every call in one place (src/lib/app/branch-view.ts). A company with one branch never sees any of this.
 */
import { ConvexProvider, useConvex, useMutation, useQuery } from "convex/react";
import { Fragment, useMemo, useState, useSyncExternalStore } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { ChoiceChips, Select } from "@/components/ui/selection";
import { branchClient, chooseBranch, onBranchChange, readBranch } from "@/lib/app/branch-view";
import { useFrameRead } from "@/lib/app/frame-read";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

const useChosen = (companyId: string) => useSyncExternalStore(onBranchChange, () => readBranch(companyId), () => null);

/** Wraps the workspace. Choosing another branch opens every screen again, so nothing of the last one stays on it. */
export function BranchView({ companyId, children }: { companyId: string; children: React.ReactNode }) {
  const client = useConvex();
  const chosen = useChosen(companyId);
  const list = useFrameRead(api.branches.list, chosen ? { companyId: companyId as Id<"companies"> } : "skip");
  // A branch that was closed, or is no longer theirs, falls back to everything.
  const branch = chosen && (list === undefined || list.branches.some((row) => row.id === chosen)) ? chosen : null;
  const bound = useMemo(() => (branch ? branchClient(client, branch) : client), [client, branch]);
  return (
    <ConvexProvider client={bound}>
      <Fragment key={branch ?? "all"}>{children}</Fragment>
    </ConvexProvider>
  );
}

/** Under the company's name in the sidebar. */
export function BranchSwitch() {
  const { companyId } = useCompany();
  const data = useFrameRead(api.branches.list, { companyId });
  const chosen = useChosen(companyId);
  if (!data || (data.branches.length < 2 && !data.limited)) return null;
  const names = [...data.branches.map((row) => row.name), ...data.sites.map((row) => row.name)];
  if (data.branches.length < 2)
    return (
      <p className="border-b border-border px-[1.125rem] py-2 text-xs text-muted-foreground">
        Your access: <span className="font-medium text-strong">{names.length > 2 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : names.join(", ") || "nothing yet"}</span>
      </p>
    );
  return (
    <div className="border-b border-border px-3 py-2">
      <Select
        aria-label="Branch"
        density="compact"
        value={chosen ?? "all"}
        onValueChange={(next) => chooseBranch(companyId, !next || next === "all" ? null : next)}
        options={[{ value: "all", label: data.limited ? "All your branches" : "All branches" }, ...data.branches.map((row) => ({ value: row.id as string, label: row.name }))]}
      />
    </div>
  );
}

type Record_ = { kind: "client"; id: string } | { kind: "site"; id: string } | { kind: "cleaner"; id: string };

/** The branch line on a client, a site or a cleaner. Nothing while the company has one branch. */
export function BranchLine({ record }: { record: Record_ }) {
  const { companyId } = useCompany();
  const data = useQuery(api.branches.of, { companyId, record: record as never });
  const place = useMutation(api.branches.place);
  const placeCleaner = useMutation(api.branches.placeCleaner);
  const { busy, error, run } = useRun();
  const [changing, setChanging] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  if (!data?.words) return null;
  const save = () =>
    void run(async () => {
      const ids = chosen as Id<"branches">[];
      if (record.kind === "cleaner") await placeCleaner({ companyId, cleanerId: record.id as Id<"cleaners">, branchIds: ids });
      else await place({ companyId, branchId: ids[0]!, ...(record.kind === "client" ? { customerIds: [record.id as Id<"customers">] } : { propertyIds: [record.id as Id<"properties">] }) });
      setChanging(false);
    });
  return (
    <div className="text-sm">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="text-muted-foreground">Branch</span>
        <span className="font-medium text-strong">{data.words}</span>
        {data.canPlace && !changing ? (
          <Button
            size="xs"
            variant="ghost"
            aria-label="Change the branch"
            onClick={() => {
              setChosen(data.chosen);
              setChanging(true);
            }}
          >
            Change
          </Button>
        ) : null}
      </p>
      {changing ? (
        <div className="mt-2 grid gap-2">
          <ChoiceChips
            aria-label={record.kind === "cleaner" ? "Branches they work for" : "Branch"}
            options={data.choices.map((row) => ({ value: row.id as string, label: row.name }))}
            value={chosen}
            onValueChange={(next) => setChosen(record.kind === "cleaner" ? [...next] : next.filter((id) => !chosen.includes(id)).slice(0, 1).concat(next.length ? [] : chosen).slice(0, 1))}
          />
          <p className="text-xs text-muted-foreground">{record.kind === "cleaner" ? "Choose every branch they work for." : "Its visits, invoices and history go with it."}</p>
          <FormError message={error} />
          <span className="flex gap-2">
            <Button size="sm" variant="primary" loading={busy} disabled={!chosen.length} onClick={save}>
              Save
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setChanging(false)}>
              Cancel
            </Button>
          </span>
        </div>
      ) : null}
    </div>
  );
}
