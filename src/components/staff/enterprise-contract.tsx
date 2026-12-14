"use client";

/**
 * Staff › Finance › a company › Enterprise contract (convex/enterprise.ts). Staff admins write the terms, offer them (which
 * makes the company's own plan in Autumn) and end them. Nothing here charges anyone: the company's Owner sees the exact
 * charge and confirms it in Plan & Usage. Other staff see the contracts read only.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

type Data = NonNullable<ReturnType<typeof useQuery<typeof api.enterprise.forCompany>>>;
type Contract = Data["contracts"][number];
type Limits = Contract["limits"];

const LIMIT_LABELS: { key: keyof Limits; label: string }[] = [
  { key: "office_users", label: "Office users" },
  { key: "active_cleaners", label: "Active cleaners" },
  { key: "locations", label: "Locations" },
  { key: "objectives", label: "Running objectives" },
];
const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
const day = (at: number | null) => (at ? new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "—");
const dateValue = (at: number | null | undefined) => (at ? new Date(at).toISOString().slice(0, 10) : "");
const fromDate = (value: string) => (value ? Date.parse(`${value}T00:00:00Z`) : NaN);
const TONE: Record<Contract["state"], "success" | "warning" | "outline"> = { active: "success", offered: "warning", creating: "warning", draft: "outline", ended: "outline" };

export function EnterpriseContract({ companyId }: { companyId: Id<"companies"> }) {
  const data = useQuery(api.enterprise.forCompany, { companyId });
  if (data === undefined) return <Skeleton className="h-40 rounded-2xl" />;
  const draft = data.contracts.find((row) => row.state === "draft") ?? null;
  const inProgress = data.contracts.find((row) => row.state === "creating" || row.state === "offered" || row.state === "active") ?? null;
  return (
    <Panel title="Enterprise contract">
      <div className="grid gap-4 text-sm">
        <p className="text-muted-foreground">All released agents. Limits per contract, never below Expand&apos;s. The company&apos;s own Autumn plan at the negotiated price; its Owner accepts and pays in Plan &amp; Usage. When a contract ends, the company has no plan.</p>
        {data.contracts.filter((row) => row.state !== "draft").map((row) => (
          <ContractRow key={row.id} contract={row} />
        ))}
        {!inProgress || inProgress.state === "active" ? <DraftForm companyId={companyId} draft={draft} floor={data.floor} connected={data.connected} /> : null}
      </div>
    </Panel>
  );
}

function ContractRow({ contract }: { contract: Contract }) {
  const end = useMutation(api.enterprise.end);
  const { busy, error, run } = useRun();
  const [reason, setReason] = useState("");
  return (
    <section className="grid gap-2 rounded-xl border border-border p-3" aria-label={`Enterprise contract, ${contract.state}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-medium text-strong">
          {usd(contract.monthlyCents)} a month · {contract.includedCredits.toLocaleString("en-US")} credits
        </p>
        <Badge variant={TONE[contract.state]}>{contract.state}</Badge>
      </div>
      <p className="text-muted-foreground">
        {LIMIT_LABELS.map(({ key, label }) => `${label} ${contract.limits[key]}`).join(" · ")}
      </p>
      <p className="text-muted-foreground">
        From {day(contract.startsAt)}
        {contract.endsAt ? ` to ${day(contract.endsAt)}` : ", no end date"}
        {contract.autumnPlanId ? ` · Autumn plan ${contract.autumnPlanId}` : ""}
        {contract.endedAt ? ` · ended ${day(contract.endedAt)} (${contract.endReason?.replace(/_/g, " ")})` : ""}
      </p>
      {contract.problem ? <p className="text-warning-foreground">{contract.problem}</p> : null}
      {contract.state === "offered" || contract.state === "active" ? (
        <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end">
          <Field label="Reason to end it" hint="Kept with the contract. Ending an active contract cancels it in Autumn at once.">
            <TextInput value={reason} onChange={(event) => setReason(event.target.value)} />
          </Field>
          <Button variant="destructive-outline" loading={busy} disabled={reason.trim().length < 10} onClick={() => void run(() => end({ contractId: contract.id as Id<"enterpriseContracts">, reason }))}>
            End contract
          </Button>
        </div>
      ) : null}
      <FormError message={error} />
    </section>
  );
}

function DraftForm({ companyId, draft, floor, connected }: { companyId: Id<"companies">; draft: Contract | null; floor: Limits; connected: boolean }) {
  const save = useMutation(api.enterprise.saveDraft);
  const offer = useMutation(api.enterprise.offer);
  const discard = useMutation(api.enterprise.discardDraft);
  const { busy, error, run } = useRun();
  const [price, setPrice] = useState(draft ? String(draft.monthlyCents / 100) : "");
  const [credits, setCredits] = useState(draft ? String(draft.includedCredits) : "");
  const [limits, setLimits] = useState<Record<keyof Limits, string>>(() => Object.fromEntries(LIMIT_LABELS.map(({ key }) => [key, String(draft?.limits[key] ?? floor[key])])) as Record<keyof Limits, string>);
  const [startsAt, setStartsAt] = useState(() => dateValue(draft?.startsAt ?? Date.now()));
  const [endsAt, setEndsAt] = useState(dateValue(draft?.endsAt));
  const [note, setNote] = useState(draft?.note ?? "");

  const terms = () => ({
    monthlyCents: Math.round(Number(price) * 100),
    includedCredits: Number(credits),
    limits: Object.fromEntries(LIMIT_LABELS.map(({ key }) => [key, Number(limits[key])])) as Limits,
    startsAt: fromDate(startsAt),
    ...(endsAt ? { endsAt: fromDate(endsAt) } : {}),
    ...(note.trim() ? { note } : {}),
  });

  return (
    <form
      className="grid gap-3 rounded-xl border border-dashed border-border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        void run(() => save({ companyId, ...(draft ? { contractId: draft.id as Id<"enterpriseContracts"> } : {}), ...terms() }));
      }}
    >
      <p className="font-medium text-strong">{draft ? "Draft contract" : "New contract"}</p>
      {draft?.problem ? <p className="text-warning-foreground">{draft.problem}</p> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Monthly price (USD)" required>
          <TextInput inputMode="decimal" value={price} onChange={(event) => setPrice(event.target.value)} />
        </Field>
        <Field label="AI credits each month" required>
          <TextInput inputMode="numeric" value={credits} onChange={(event) => setCredits(event.target.value)} />
        </Field>
        {LIMIT_LABELS.map(({ key, label }) => (
          <Field key={key} label={label} hint={`At least ${floor[key]} (Expand).`} required>
            <TextInput inputMode="numeric" value={limits[key]} onChange={(event) => setLimits({ ...limits, [key]: event.target.value })} />
          </Field>
        ))}
        <Field label="Starts" required>
          <TextInput type="date" value={startsAt} onChange={(event) => setStartsAt(event.target.value)} />
        </Field>
        <Field label="Ends" hint="Leave empty for no end date.">
          <TextInput type="date" value={endsAt} onChange={(event) => setEndsAt(event.target.value)} />
        </Field>
      </div>
      <Field label="Note" hint="For staff: what was agreed, and where the signed contract is.">
        <TextArea value={note} onChange={(event) => setNote(event.target.value)} rows={2} />
      </Field>
      <FormError message={error} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="outline" loading={busy}>
          {draft ? "Save draft" : "Write draft"}
        </Button>
        {draft ? (
          <>
            <Button type="button" variant="primary" loading={busy} disabled={!connected} onClick={() => void run(() => offer({ contractId: draft.id as Id<"enterpriseContracts"> }))}>
              Make the plan in Autumn and offer it
            </Button>
            <Button type="button" variant="ghost" onClick={() => void run(() => discard({ contractId: draft.id as Id<"enterpriseContracts"> }))}>
              Discard draft
            </Button>
          </>
        ) : null}
      </div>
      {!connected ? <p className="text-xs text-muted-foreground">Billing isn&apos;t connected here, so a draft can&apos;t be offered.</p> : null}
    </form>
  );
}
