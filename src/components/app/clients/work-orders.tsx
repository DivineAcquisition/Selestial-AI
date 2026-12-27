"use client";

/** Work orders: asked for by anyone in the office, approved by an Owner or Manager, and closed with what happened. */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { zonedInstant } from "@/lib/app/format";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { countWords } from "../../../../convex/lib/commercial/units";
import { Card, day } from "./bits";

type Data = Extract<NonNullable<FunctionReturnType<typeof api.commercialWorkOrders.list>>, { allowed: true }>;
type Order = Data["rows"][number];
type Overview = Extract<NonNullable<FunctionReturnType<typeof api.commercialSupplies.overview>>, { allowed: true }>;
const pressKey = () => `press-${crypto.randomUUID()}`;
const KINDS = [
  { value: "restock", label: "Restock supplies" },
  { value: "repair", label: "Repair something" },
  { value: "extra", label: "Extra service" },
  { value: "other", label: "Something else" },
] as const;
type Kind = (typeof KINDS)[number]["value"];
const TONE = { requested: "warning", approved: "info", done: "success", declined: "secondary", cancelled: "secondary" } as const;

function Ask({ propertyId, items, places, onDone }: { propertyId?: Id<"properties">; items: Overview["items"]; places: Overview["places"]; onDone: () => void }) {
  const { companyId } = useCompany();
  const create = useMutation(api.commercialWorkOrders.create);
  const { busy, error, run } = useRun();
  const [kind, setKind] = useState<Kind>("restock");
  const [title, setTitle] = useState("");
  const [details, setDetails] = useState("");
  const [at, setAt] = useState<string>(propertyId ?? "storeroom");
  const [lines, setLines] = useState<{ itemId: string; quantity: string }[]>([{ itemId: "", quantity: "" }]);
  const [already, setAlready] = useState<number | null>(null);
  const [key] = useState(pressKey);
  const set = (index: number, patch: Partial<(typeof lines)[number]>) => setLines(lines.map((line, i) => (i === index ? { ...line, ...patch } : line)));
  if (already !== null)
    return (
      <div className="grid gap-4">
        <p className="text-sm">Work order {already} already asks for that, so no second one was made.</p>
        <Button variant="primary" className="w-fit" onClick={onDone}>
          Close
        </Button>
      </div>
    );
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          const wanted = kind === "restock" ? lines.filter((line) => line.itemId).map((line) => ({ itemId: line.itemId as Id<"supplyItems">, quantity: Number(line.quantity) })) : [];
          const made = await create({ companyId, propertyId: at === "storeroom" ? null : (at as Id<"properties">), kind, title: title || (kind === "restock" ? "Restock supplies" : title), details, ...(wanted.length ? { lines: wanted } : {}), key });
          if (made.repeated) setAlready(made.number);
          else onDone();
        });
      }}
    >
      <Field label="What kind">
        <Select value={kind} onValueChange={(next) => setKind((next as Kind) ?? "restock")} options={KINDS} />
      </Field>
      {propertyId ? null : (
        <Field label="Where">
          <Select value={at} onValueChange={(next) => setAt(next ?? "storeroom")} options={places.map((row) => ({ value: row.propertyId ?? "storeroom", label: row.client ? `${row.name}, ${row.client}` : row.name }))} />
        </Field>
      )}
      {kind === "restock" ? (
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium text-strong">What to restock</legend>
          {lines.map((line, index) => (
            <div key={index} className="grid grid-cols-[minmax(0,1fr)_7.5rem] gap-2">
              <Select aria-label={`Supply ${index + 1}`} value={line.itemId} onValueChange={(next) => set(index, { itemId: next ?? "" })} options={items.filter((item) => !item.archived).map((item) => ({ value: item.id as string, label: `${item.name} (${item.unit})` }))} />
              <TextInput aria-label={`How many of supply ${index + 1}`} inputMode="decimal" placeholder="How many" value={line.quantity} onChange={(event) => set(index, { quantity: event.target.value })} />
            </div>
          ))}
          <Button size="sm" variant="ghost" className="w-fit" onClick={() => setLines([...lines, { itemId: "", quantity: "" }])}>
            Add another
          </Button>
        </fieldset>
      ) : (
        <Field label="What is needed">
          <TextInput value={title} onChange={(event) => setTitle(event.target.value)} maxLength={160} required />
        </Field>
      )}
      <Field label="Details (optional)">
        <TextArea value={details} onChange={(event) => setDetails(event.target.value)} maxLength={1000} />
      </Field>
      <FormError message={error} />
      <Button type="submit" variant="primary" loading={busy} className="w-full sm:w-fit">
        Ask for it
      </Button>
    </form>
  );
}

function Decide({ order, members, onDone }: { order: Order; members: Data["members"]; onDone: () => void }) {
  const { companyId, timezone } = useCompany();
  const decide = useMutation(api.commercialWorkOrders.decide);
  const { busy, error, run } = useRun();
  const [who, setWho] = useState("");
  const [due, setDue] = useState("");
  const [note, setNote] = useState("");
  const send = (approve: boolean) => void run(async () => (await decide({ companyId, orderId: order.id, revision: order.revision, approve, assigneeId: (who || null) as Id<"members"> | null, dueAt: due ? zonedInstant(due, "17:00", timezone) : null, note }), onDone()));
  return (
    <div className="grid gap-4">
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Who does it (optional)">
          <Select value={who} onValueChange={(next) => setWho(next ?? "")} placeholder="Nobody named" emptyLabel="Nobody named" options={members.map((member) => ({ value: member.id as string, label: member.name }))} />
        </Field>
        <Field label="By when (optional)">
          <TextInput type="date" value={due} onChange={(event) => setDue(event.target.value)} />
        </Field>
      </div>
      <Field label="Note" hint="Needed if you decline it.">
        <TextInput value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} />
      </Field>
      <p className="text-xs text-muted-foreground">Approving is a decision to do it. It buys nothing and records no expense.</p>
      <FormError message={error} />
      <span className="flex flex-wrap gap-2">
        <Button variant="primary" loading={busy} onClick={() => send(true)}>
          Approve
        </Button>
        <Button variant="outline" disabled={busy || !note.trim()} onClick={() => send(false)}>
          Decline
        </Button>
      </span>
    </div>
  );
}

function Finish({ order, onDone }: { order: Order; onDone: () => void }) {
  const { companyId } = useCompany();
  const finish = useMutation(api.commercialWorkOrders.finish);
  const receive = useMutation(api.commercialWorkOrders.receive);
  const { busy, error, run } = useRun();
  const [outcome, setOutcome] = useState("");
  const [works, setWorks] = useState(true);
  const [key] = useState(pressKey);
  const [got, setGot] = useState<Record<string, string>>(() => Object.fromEntries(order.lines.map((line) => [line.itemId, String(Math.max(0, line.quantity - line.received) || "")])));
  if (order.kind === "restock")
    return (
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await receive({ companyId, orderId: order.id, lines: order.lines.filter((line) => Number(got[line.itemId]) > 0).map((line) => ({ itemId: line.itemId, quantity: Number(got[line.itemId]) })), key });
            onDone();
          });
        }}
      >
        {order.lines.map((line) => (
          <Field key={line.itemId} label={`${line.name} that arrived (${line.unit})`} hint={`${line.received} of ${line.quantity} so far.`}>
            <TextInput inputMode="decimal" value={got[line.itemId]} onChange={(event) => setGot({ ...got, [line.itemId]: event.target.value })} />
          </Field>
        ))}
        <FormError message={error} />
        <Button type="submit" variant="primary" loading={busy} className="w-full sm:w-fit">
          Put it on record
        </Button>
      </form>
    );
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => (await finish({ companyId, orderId: order.id, revision: order.revision, outcome, equipmentWorks: order.equipmentId ? works : undefined }), onDone()));
      }}
    >
      <Field label="What happened">
        <TextArea value={outcome} onChange={(event) => setOutcome(event.target.value)} maxLength={500} required />
      </Field>
      {order.equipmentId ? (
        <label className="flex items-center gap-2 text-sm">
          <Checkbox checked={works} onCheckedChange={setWorks} /> The equipment works again
        </label>
      ) : null}
      <FormError message={error} />
      <Button type="submit" variant="primary" loading={busy} disabled={!outcome.trim()} className="w-full sm:w-fit">
        Close the work order
      </Button>
    </form>
  );
}

function Cancel({ order, onDone }: { order: Order; onDone: () => void }) {
  const { companyId } = useCompany();
  const cancel = useMutation(api.commercialWorkOrders.cancel);
  const { busy, error, run } = useRun();
  const [reason, setReason] = useState("");
  return (
    <form className="grid gap-4" onSubmit={(event) => (event.preventDefault(), void run(async () => (await cancel({ companyId, orderId: order.id, revision: order.revision, reason }), onDone())))}>
      <Field label="Why">
        <TextInput value={reason} onChange={(event) => setReason(event.target.value)} maxLength={300} required />
      </Field>
      <FormError message={error} />
      <Button type="submit" variant="destructive" loading={busy} disabled={!reason.trim()} className="w-full sm:w-fit">
        Cancel the work order
      </Button>
    </form>
  );
}

type Dialog = { kind: "ask" } | { kind: "decide" | "finish" | "cancel"; order: Order } | null;

export function WorkOrders({ propertyId, items, places = [] }: { propertyId?: Id<"properties">; items: Overview["items"]; places?: Overview["places"] }) {
  const { companyId, timezone } = useCompany();
  const data = useQuery(api.commercialWorkOrders.list, { companyId, ...(propertyId ? { propertyId } : {}) });
  const [dialog, setDialog] = useState<Dialog>(null);
  if (data === undefined) return <Skeleton className="h-40 rounded-2xl" />;
  if (!data?.allowed) return null;
  const close = () => setDialog(null);
  return (
    <Card
      title="Work orders"
      action={
        <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "ask" })}>
          Ask for something
        </Button>
      }
    >
      {data.rows.length ? (
        <ul className="grid gap-3">
          {data.rows.map((order) => (
            <li key={order.id} className="grid gap-2 rounded-xl border border-border p-3 text-sm">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-medium text-strong">
                    {order.number}. {order.title}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {[propertyId ? null : order.place, order.kindWords, `asked by ${order.askedBy}`, order.assignee ? `for ${order.assignee.name}` : null, order.dueAt ? `by ${day(order.dueAt, timezone)}` : null, order.fromClient ? "from the client" : null].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <Badge size="sm" variant={TONE[order.state]}>
                  {order.stateWords}
                </Badge>
              </div>
              {order.lines.length ? (
                <ul className="text-muted-foreground">
                  {order.lines.map((line) => (
                    <li key={line.itemId}>
                      {countWords(line.quantity, line.unit)} of {line.name}
                      {line.received ? `, ${line.received} received` : ""}
                    </li>
                  ))}
                </ul>
              ) : null}
              {order.details ? <p>{order.details}</p> : null}
              {order.outcome ? <p className="text-muted-foreground">{order.outcome}</p> : order.state === "declined" && order.decision?.note ? <p className="text-muted-foreground">Declined: {order.decision.note}</p> : null}
              {order.state === "requested" || order.state === "approved" ? (
                <span className="flex flex-wrap gap-2">
                  {order.state === "requested" && data.canManage && !(data.notOwn && order.askedById === data.me) ? (
                    <Button size="sm" variant="primary" aria-label={`Decide on work order ${order.number}`} onClick={() => setDialog({ kind: "decide", order })}>
                      Decide
                    </Button>
                  ) : null}
                  {order.state === "approved" ? (
                    <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "finish", order })}>
                      {order.kind === "restock" ? "It arrived" : "It's done"}
                    </Button>
                  ) : null}
                  {data.canManage || order.state === "requested" ? (
                    <Button size="sm" variant="ghost" aria-label={`Cancel work order ${order.number}`} onClick={() => setDialog({ kind: "cancel", order })}>
                      Cancel
                    </Button>
                  ) : null}
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">Nothing has been asked for{propertyId ? " here" : ""}.</p>
      )}
      <Modal open={dialog !== null} onClose={close} title={dialog?.kind === "ask" ? "Ask for something" : dialog ? `Work order ${dialog.order.number}: ${dialog.order.title}` : ""} description={dialog?.kind === "ask" ? "An Owner or Manager decides. Selestial orders nothing." : undefined}>
        {dialog?.kind === "ask" ? <Ask propertyId={propertyId} items={items} places={places} onDone={close} /> : null}
        {dialog?.kind === "decide" ? <Decide order={dialog.order} members={data.members} onDone={close} /> : null}
        {dialog?.kind === "finish" ? <Finish order={dialog.order} onDone={close} /> : null}
        {dialog?.kind === "cancel" ? <Cancel order={dialog.order} onDone={close} /> : null}
      </Modal>
    </Card>
  );
}
