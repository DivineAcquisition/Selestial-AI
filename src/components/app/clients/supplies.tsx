"use client";

/** What is kept at a site or in the storeroom, its equipment, and the work orders that keep it going. Nothing here buys anything. */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useState } from "react";

import { EmptyState } from "@/components/app/agentic";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { PageHeader } from "@/components/app/shell";
import { ArrowLeft } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { CLIENTS_PATH } from "@/lib/app/clients";
import { calendarDate } from "@/lib/app/finance";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { countWords } from "../../../../convex/lib/commercial/units";
import { Card, day, money } from "./bits";
import { WorkOrders } from "./work-orders";

type Overview = Extract<NonNullable<FunctionReturnType<typeof api.commercialSupplies.overview>>, { allowed: true }>;
type Place = Extract<NonNullable<FunctionReturnType<typeof api.commercialSupplies.forPlace>>, { allowed: true }>;
type Row = Place["rows"][number];
type PlaceId = Id<"properties"> | null;

/** One key for one press: made when a form opens, so sending it twice records it once. */
export const pressKey = () => `press-${crypto.randomUUID()}`;
const number = (value: string) => (value.trim() === "" ? NaN : Number(value));
const FROM = [
  { value: "company", label: "Your company" },
  { value: "client", label: "The client" },
] as const;

const ACTIONS = { receive: { title: "Record a delivery", button: "Record the delivery", label: "How many arrived" }, use: { title: "Record a use", button: "Record the use", label: "How many were used" }, count: { title: "Count what is there", button: "Save the count", label: "How many are there now" }, move: { title: "Move some elsewhere", button: "Move them", label: "How many to move" } } as const;
type Action = keyof typeof ACTIONS;

function Record({ row, action, place, places, onDone }: { row: Row; action: Action; place: PlaceId; places: Overview["places"]; onDone: () => void }) {
  const { companyId } = useCompany();
  const record = useMutation(api.commercialSupplies.record);
  const transfer = useMutation(api.commercialSupplies.transfer);
  const { busy, error, run } = useRun();
  const [quantity, setQuantity] = useState("");
  const [note, setNote] = useState("");
  const [to, setTo] = useState("");
  const [key] = useState(pressKey);
  const words = ACTIONS[action];
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          if (action === "move") await transfer({ companyId, stockId: row.id, to: to === "storeroom" ? null : (to as Id<"properties">), quantity: number(quantity), note, key });
          else await record({ companyId, stockId: row.id, kind: action, quantity: number(quantity), note, key });
          onDone();
        });
      }}
    >
      <Field label={`${words.label} (${row.unit})`} hint={`${row.onHand} on record now.`}>
        <TextInput inputMode="decimal" value={quantity} onChange={(event) => setQuantity(event.target.value)} required />
      </Field>
      {action === "move" ? (
        <Field label="Where to">
          <Select value={to} onValueChange={(next) => setTo(next ?? "")} options={places.filter((row) => row.propertyId !== place).map((row) => ({ value: row.propertyId ?? "storeroom", label: row.client ? `${row.name}, ${row.client}` : row.name }))} />
        </Field>
      ) : null}
      <Field label="Note (optional)">
        <TextInput value={note} onChange={(event) => setNote(event.target.value)} maxLength={200} />
      </Field>
      <FormError message={error} />
      <Button type="submit" variant="primary" loading={busy} disabled={!quantity || (action === "move" && !to)} className="w-full sm:w-fit">
        {words.button}
      </Button>
    </form>
  );
}

/** Chooses what is kept here and when it counts as low. A supply not on the list yet can be added on the way. */
function Keep({ place, row, items, onDone }: { place: PlaceId; row: Row | null; items: Overview["items"]; onDone: () => void }) {
  const { companyId } = useCompany();
  const track = useMutation(api.commercialSupplies.track);
  const saveItem = useMutation(api.commercialSupplies.saveItem);
  const { busy, error, run } = useRun();
  const [itemId, setItemId] = useState<string>(row?.itemId ?? "");
  const [name, setName] = useState("");
  const [unit, setUnit] = useState("");
  const [by, setBy] = useState<"company" | "client">(row?.suppliedBy ?? "company");
  const [low, setLow] = useState(row?.reorderAt?.toString() ?? "");
  const [full, setFull] = useState(row?.reorderTo?.toString() ?? "");
  const adding = itemId === "new";
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          const item = adding ? await saveItem({ companyId, name, unit }) : (itemId as Id<"supplyItems">);
          await track({ companyId, propertyId: place, itemId: item, suppliedBy: by, reorderAt: low.trim() ? number(low) : null, reorderTo: full.trim() ? number(full) : null });
          onDone();
        });
      }}
    >
      {row ? null : (
        <Field label="Supply">
          <Select value={itemId} onValueChange={(next) => setItemId(next ?? "")} options={[...items.filter((item) => !item.archived).map((item) => ({ value: item.id as string, label: `${item.name} (${item.unit})` })), { value: "new", label: "Add a new supply" }]} />
        </Field>
      )}
      {adding ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name">
            <TextInput value={name} onChange={(event) => setName(event.target.value)} placeholder="Trash liners" maxLength={80} required />
          </Field>
          <Field label="Counted in">
            <TextInput value={unit} onChange={(event) => setUnit(event.target.value)} placeholder="case" maxLength={30} required />
          </Field>
        </div>
      ) : null}
      {place ? (
        <Field label="Who supplies it here">
          <Select value={by} onValueChange={(next) => setBy((next as "company" | "client") ?? "company")} options={FROM} />
        </Field>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Low at (optional)" hint="You get one task when it falls to this.">
          <TextInput inputMode="decimal" value={low} onChange={(event) => setLow(event.target.value)} />
        </Field>
        <Field label="Restock up to (optional)">
          <TextInput inputMode="decimal" value={full} onChange={(event) => setFull(event.target.value)} />
        </Field>
      </div>
      <FormError message={error} />
      <Button type="submit" variant="primary" loading={busy} disabled={!itemId} className="w-full sm:w-fit">
        Save
      </Button>
    </form>
  );
}

const STATUS = [
  { value: "working", label: "Working" },
  { value: "needs_repair", label: "Needs repair" },
  { value: "out_of_service", label: "Out of service" },
  { value: "retired", label: "Retired" },
] as const;
type Status = (typeof STATUS)[number]["value"];

function EquipmentForm({ place, places, item, onDone }: { place: PlaceId; places: Overview["places"]; item: Place["equipment"][number] | null; onDone: () => void }) {
  const { companyId } = useCompany();
  const save = useMutation(api.commercialSupplies.saveEquipment);
  const { busy, error, run } = useRun();
  const [name, setName] = useState(item?.name ?? "");
  const [identifier, setIdentifier] = useState(item?.identifier ?? "");
  const [by, setBy] = useState<"company" | "client">(item?.suppliedBy ?? "company");
  const [status, setStatus] = useState<Status>(item?.status ?? "working");
  const [at, setAt] = useState<string>(place ?? "storeroom");
  const [note, setNote] = useState("");
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await save({ companyId, ...(item ? { equipmentId: item.id, revision: item.revision } : {}), propertyId: at === "storeroom" ? null : (at as Id<"properties">), name, identifier, suppliedBy: by, status, note });
          onDone();
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name">
          <TextInput value={name} onChange={(event) => setName(event.target.value)} placeholder="Floor scrubber" maxLength={100} required />
        </Field>
        <Field label="Serial number (optional)">
          <TextInput value={identifier} onChange={(event) => setIdentifier(event.target.value)} maxLength={80} />
        </Field>
        <Field label="Condition">
          <Select value={status} onValueChange={(next) => setStatus((next as Status) ?? "working")} options={STATUS} />
        </Field>
        <Field label="Whose it is">
          <Select value={by} onValueChange={(next) => setBy((next as "company" | "client") ?? "company")} options={FROM} />
        </Field>
      </div>
      <Field label="Where it is">
        <Select value={at} onValueChange={(next) => setAt(next ?? "storeroom")} options={places.map((row) => ({ value: row.propertyId ?? "storeroom", label: row.client ? `${row.name}, ${row.client}` : row.name }))} />
      </Field>
      <Field label="Note (optional)">
        <TextInput value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} />
      </Field>
      <FormError message={error} />
      <Button type="submit" variant="primary" loading={busy} className="w-full sm:w-fit">
        Save
      </Button>
    </form>
  );
}

/** The Owner says which purchase in Finance a delivery was, so its cost is known to be counted. */
function Purchase({ moveId, onDone }: { moveId: Id<"supplyMoves">; onDone: () => void }) {
  const { companyId } = useCompany();
  const rows = useQuery(api.commercialSupplies.purchasesFor, { companyId, moveId });
  const match = useMutation(api.commercialSupplies.matchPurchase);
  const { busy, error, run } = useRun();
  if (!rows) return <Skeleton className="h-24 rounded-xl" />;
  if (!rows.length) return <p className="text-sm text-muted-foreground">No recorded expense fits yet. Record the purchase in Finance: filed against this site for a delivery here, or as overhead for the storeroom. Then match it here.</p>;
  return (
    <div className="grid gap-2">
      <ul className="grid gap-2">
        {rows.map((row) => (
          <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border p-3 text-sm">
            <span className="min-w-0">
              <span className="font-medium text-strong">{row.vendor}</span>
              <span className="text-muted-foreground">
                {row.spentOn ? ` · ${calendarDate(row.spentOn)}` : ""}
                {row.amountCents !== null ? ` · ${money(row.amountCents)}` : ""}
              </span>
            </span>
            <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(async () => (await match({ companyId, moveId, expenseId: row.id }), onDone()))}>
              This one
            </Button>
          </li>
        ))}
      </ul>
      <FormError message={error} />
    </div>
  );
}

type Dialog = { kind: "record"; row: Row; action: Action } | { kind: "keep"; row: Row | null } | { kind: "equipment"; item: Place["equipment"][number] | null } | { kind: "purchase"; moveId: Id<"supplyMoves"> } | null;

/** One place: its supplies, its equipment and the latest changes. */
export function PlaceSupplies({ propertyId, overview }: { propertyId: PlaceId; overview: Overview }) {
  const { companyId, timezone } = useCompany();
  const data = useQuery(api.commercialSupplies.forPlace, { companyId, propertyId });
  const [dialog, setDialog] = useState<Dialog>(null);
  if (data === undefined) return <Skeleton className="h-48 rounded-2xl" />;
  if (!data?.allowed) return null;
  const close = () => setDialog(null);
  // A site that keeps nothing yet still needs to be a place to move things to.
  const places = overview.places.some((row) => row.propertyId === propertyId) ? overview.places : [...overview.places, { propertyId, customerId: null, name: data.name, client: null, tracked: 0, low: 0 }];
  return (
    <>
      <Card
        title={propertyId ? "Supplies" : "In the storeroom"}
        action={
          data.canManage ? (
            <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "keep", row: null })}>
              Add a supply
            </Button>
          ) : null
        }
      >
        {data.rows.length ? (
          <ul className="grid gap-3">
            {data.rows.map((row) => (
              <li key={row.id} className="grid gap-2 rounded-xl border border-border p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-strong">{row.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {row.suppliedBy === "client" ? "Supplied by the client" : row.supplier ? `From ${row.supplier}` : "Supplied by your company"}
                      {row.reorderAt !== null ? ` · low at ${row.reorderAt}` : ""}
                    </p>
                  </div>
                  <p className="flex items-center gap-2 text-sm">
                    {row.low ? (
                      <Badge variant="warning" size="sm">
                        {row.restock ? (row.restock.state === "approved" ? "Restock approved" : "Restock asked for") : "Low"}
                      </Badge>
                    ) : null}
                    <span className="tabular-nums text-strong">
                      {countWords(row.onHand, row.unit)}
                    </span>
                  </p>
                </div>
                <span className="grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap">
                  {(["receive", "use", "count"] as const).map((action) => (
                    <Button key={action} size="sm" variant="outline" aria-label={`${ACTIONS[action].title}: ${row.name}`} onClick={() => setDialog({ kind: "record", row, action })}>
                      {action === "receive" ? "Delivery" : action === "use" ? "Used" : "Count"}
                    </Button>
                  ))}
                  {row.suppliedBy === "company" && places.length > 1 ? (
                    <Button size="sm" variant="outline" aria-label={`${ACTIONS.move.title}: ${row.name}`} onClick={() => setDialog({ kind: "record", row, action: "move" })}>
                      Move
                    </Button>
                  ) : null}
                  {data.canManage ? (
                    <Button size="sm" variant="ghost" aria-label={`Settings for ${row.name}`} onClick={() => setDialog({ kind: "keep", row })}>
                      Settings
                    </Button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing is kept here yet.</p>
        )}
        {data.moves.length ? (
          <details className="mt-3">
            <summary className="cursor-pointer text-sm font-medium text-strong">Latest changes</summary>
            <ul className="mt-2 grid gap-2 text-sm">
              {data.moves.map((move) => (
                <li key={move.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-2 first:border-t-0 first:pt-0">
                  <span className="min-w-0">
                    {move.what}: {countWords(Math.abs(move.quantity), move.unit)} of {move.item}
                    <span className="block text-xs text-muted-foreground">
                      {day(move.at, timezone)}, {move.by}
                      {move.note ? `: ${move.note}` : ""}
                    </span>
                  </span>
                  {"purchase" in move && move.purchase === "unmatched" ? (
                    <Button size="sm" variant="ghost" onClick={() => setDialog({ kind: "purchase", moveId: move.id })}>
                      Match the purchase
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </Card>
      <Card
        title="Equipment"
        action={
          data.canManage ? (
            <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "equipment", item: null })}>
              Add equipment
            </Button>
          ) : null
        }
      >
        {data.equipment.length ? (
          <ul className="grid gap-3 text-sm">
            {data.equipment.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-2">
                <span className="min-w-0">
                  <span className="font-medium text-strong">{item.name}</span>
                  <span className="block text-xs text-muted-foreground">{[item.identifier, item.suppliedBy === "client" ? "The client's" : null, item.last?.text].filter(Boolean).join(" · ")}</span>
                </span>
                <span className="flex items-center gap-2">
                  <Badge size="sm" variant={item.status === "working" ? "success" : item.status === "retired" ? "secondary" : "warning"}>
                    {item.statusWords}
                  </Badge>
                  {data.canManage ? (
                    <Button size="sm" variant="ghost" aria-label={`Edit ${item.name}`} onClick={() => setDialog({ kind: "equipment", item })}>
                      Edit
                    </Button>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No equipment is recorded here.</p>
        )}
      </Card>
      <Modal open={dialog !== null} onClose={close} title={dialog?.kind === "record" ? `${ACTIONS[dialog.action].title}: ${dialog.row.name}` : dialog?.kind === "keep" ? (dialog.row ? dialog.row.name : "Add a supply") : dialog?.kind === "purchase" ? "Which purchase was it?" : dialog?.item ? dialog.item.name : "Add equipment"} description={dialog?.kind === "record" ? "This changes the count only. The purchase itself is recorded once, in Finance." : undefined}>
        {dialog?.kind === "record" ? <Record row={dialog.row} action={dialog.action} place={propertyId} places={places} onDone={close} /> : null}
        {dialog?.kind === "keep" ? <Keep place={propertyId} row={dialog.row} items={overview.items} onDone={close} /> : null}
        {dialog?.kind === "equipment" ? <EquipmentForm place={propertyId} places={places} item={dialog.item} onDone={close} /> : null}
        {dialog?.kind === "purchase" ? <Purchase moveId={dialog.moveId} onDone={close} /> : null}
      </Modal>
    </>
  );
}

/** On a site's own page: its supplies, equipment and work orders. Nothing at all until the feature is released. */
export function SiteSupplies({ propertyId }: { propertyId: Id<"properties"> }) {
  const { companyId } = useCompany();
  const overview = useQuery(api.commercialSupplies.overview, { companyId });
  if (!overview?.allowed) return null;
  return (
    <>
      <PlaceSupplies propertyId={propertyId} overview={overview} />
      <WorkOrders propertyId={propertyId} items={overview.items} />
    </>
  );
}

function Costs({ items }: { items: Overview["items"] }) {
  const { companyId } = useCompany();
  const setCost = useMutation(api.commercialSupplies.setCost);
  const { busy, error, run } = useRun();
  const [editing, setEditing] = useState<{ id: Id<"supplyItems">; value: string } | null>(null);
  const live = items.filter((item) => !item.archived);
  if (!live.length) return null;
  return (
    <Card title="What each costs">
      <p className="mb-3 text-xs text-muted-foreground">Only the Owner sees this. It charges a site for what the storeroom sends it. A new cost applies from now on.</p>
      <ul className="grid gap-2 text-sm">
        {live.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center justify-between gap-2">
            <span className="min-w-0 text-strong">{item.name}</span>
            {editing?.id === item.id ? (
              <form
                className="flex items-center gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void run(async () => {
                    await setCost({ companyId, itemId: item.id, unitCostCents: editing.value.trim() ? Math.round(number(editing.value) * 100) : null });
                    setEditing(null);
                  });
                }}
              >
                <TextInput aria-label={`Cost of one ${item.unit} of ${item.name}, in dollars`} inputMode="decimal" className="w-28" value={editing.value} onChange={(event) => setEditing({ ...editing, value: event.target.value })} />
                <Button type="submit" size="sm" variant="primary" loading={busy}>
                  Save
                </Button>
              </form>
            ) : (
              <Button size="sm" variant="ghost" aria-label={`Change the cost of ${item.name}`} onClick={() => setEditing({ id: item.id, value: item.unitCostCents != null ? (item.unitCostCents / 100).toFixed(2) : "" })}>
                {item.unitCostCents != null ? `${money(item.unitCostCents)} a ${item.unit}` : "Not known"}
              </Button>
            )}
          </li>
        ))}
      </ul>
      <FormError message={error} />
    </Card>
  );
}

export function SuppliesScreen({ back = true }: { /** Off where there is no Clients page to go back to. */ back?: boolean } = {}) {
  const { companyId } = useCompany();
  const data = useQuery(api.commercialSupplies.overview, { companyId });
  return (
    <>
      {back ? (
      <Link href={CLIENTS_PATH} className="mb-3 inline-flex w-fit items-center gap-1.5 text-sm font-medium text-muted-foreground hover:text-strong">
        <ArrowLeft aria-hidden className="size-4" /> Clients
      </Link>
      ) : null}
      <PageHeader title="Supplies and work orders" lead="What is kept at each commercial site and in the storeroom, what is low, and what has been asked for. Selestial orders and pays for nothing." />
      {data === undefined ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : !data.allowed ? (
        <EmptyState art="home" title="Supplies and work orders" detail={data.why} />
      ) : (
        <div className="grid gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <div className="grid min-w-0 content-start gap-5">
            <WorkOrders items={data.items} places={data.places} />
            <PlaceSupplies propertyId={null} overview={data} />
          </div>
          <div className="grid min-w-0 content-start gap-5">
            <Card title="Sites">
              {data.places.length > 1 ? (
                <ul className="grid gap-1 text-sm">
                  {data.places
                    .filter((row) => row.propertyId !== null)
                    .map((row) => (
                      <li key={row.propertyId}>
                        <Link href={`${CLIENTS_PATH}/${row.customerId}/properties/${row.propertyId}?part=access`} className="flex items-center justify-between gap-2 rounded-lg px-2 py-2 hover:bg-overlay/[0.03]">
                          <span className="min-w-0">
                            <span className="block font-medium text-strong">{row.name}</span>
                            <span className="block text-xs text-muted-foreground">{row.client}</span>
                          </span>
                          {row.low ? (
                            <Badge variant="warning" size="sm">
                              {row.low} low
                            </Badge>
                          ) : (
                            <span className="text-xs text-muted-foreground">
                              {row.tracked} {row.tracked === 1 ? "supply" : "supplies"}
                            </span>
                          )}
                        </Link>
                      </li>
                    ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No site keeps supplies yet. Open a commercial site under Clients to add them.</p>
              )}
            </Card>
            {data.owner ? <Costs items={data.items} /> : null}
          </div>
        </div>
      )}
    </>
  );
}
