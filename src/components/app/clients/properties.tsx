"use client";

/**
 * Where a client is cleaned: which page a place opens, the form that adds or edits one, and moving one to a new address. A home or
 * a rental is drawn by ./home.tsx, an office or commercial site by ../buildings. What the client sees, what the crew is told and what stays in
 * the office are kept apart; access instructions show only to Owners and Managers. A move shows what it affects first.
 */
import { useMutation, useQuery } from "convex/react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { BuildingPage } from "@/components/app/buildings/building";
import { LockedBuilding } from "@/components/app/buildings/locked";
import { useFacility } from "@/components/app/buildings/site";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { NewVisitForm } from "@/components/app/screens/forms";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { clientPath, PROPERTY_KIND_LABELS } from "@/lib/app/clients";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { addressInput, AddressInputs, emptyAddress, type AddressValue } from "./add-client";
import { StaffingLine } from "./bits";
import { PlacePage, Places } from "./home";
import type { MenuAction } from "./menu";
import type { PropertyRow } from "./parts";
import type { Profile } from "./profile";
import { Checkbox, Select } from "@/components/ui/selection";
import { useConfirm } from "@/components/ui/fields/confirm";
import { AssistedTextArea, NumberField, organizeIntoSteps, type WritingAction } from "@/components/ui/fields";

const STEPS: WritingAction[] = [{ id: "steps", label: "Organize into steps", kind: "template", run: organizeIntoSteps }];

export type Detail = NonNullable<ReturnType<typeof useQuery<typeof api.clientProperties.detail>>>;
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

export function PropertiesTab({ profile, propertyId }: { profile: Profile; propertyId: string | null }) {
  const params = useSearchParams();
  const [adding, setAdding] = useState(params.get("add") === "1");
  const close = () => setAdding(false);
  const property = propertyId ? profile.properties.find((row) => row.id === propertyId) : null;
  // A building has pages of its own (../buildings): it names its client itself, and its own way back.
  if (property && (property.kind === "office" || property.kind === "commercial")) return <PropertyDetail profile={profile} propertyId={property.id} />;
  const add = (
    <Modal open={adding} onClose={close} title="Add a place" description="Its address and what it is like. An Owner or Manager can add how to get in.">
      <PropertyForm profile={profile} property={null} onDone={close} />
    </Modal>
  );
  if (propertyId)
    return (
      <>
        <PlacePage profile={profile} propertyId={propertyId} onAdd={() => setAdding(true)} />
        {add}
      </>
    );
  return (
    <>
      <Places profile={profile} onAdd={() => setAdding(true)} />
      {add}
    </>
  );
}

/** An office or commercial site: its page as a building (../buildings), with the forms that change the place itself. */
function PropertyDetail({ profile, propertyId }: { profile: Profile; propertyId: string }) {
  const { companyId } = useCompany();
  const detail = useQuery(api.clientProperties.detail, { companyId, propertyId: propertyId as Id<"properties"> });
  const [dialog, setDialog] = useState<"edit" | "address" | "book" | null>(null);
  const archive = useMutation(api.clientProperties.archive);
  const { ask, element: confirmDialog } = useConfirm();
  const router = useRouter();
  const facility = useFacility(propertyId as Id<"properties">, true);
  if (detail === undefined || facility === undefined)
    return (
      <div className="grid gap-5" aria-busy="true" aria-label="Loading the building">
        <Skeleton className="h-12 w-72 rounded-2xl" />
        <Skeleton className="h-80 rounded-3xl" />
      </div>
    );
  const p = detail.property;
  const active = p.status === "active";
  const menu: MenuAction[] = [
    { label: "Edit details", onSelect: () => setDialog("edit") },
    { label: "Change the address", onSelect: () => setDialog("address") },
    { label: `Open ${profile.name}`, href: clientPath(profile.id) },
    ...(detail.canManage && active
      ? [
          {
            label: "Put it away",
            danger: true,
            onSelect: () =>
              void ask({
                title: `Put ${p.name} away?`,
                body: "It is no longer offered for new visits. Its history is kept.",
                confirmLabel: "Put it away",
                cancelLabel: "Keep it active",
                action: async () => {
                  await archive({ companyId, propertyId: p.id, expectedRevision: p.revision });
                  router.push(clientPath(profile.id, "properties"));
                },
              }),
          },
        ]
      : []),
  ];
  const onBook = active ? () => setDialog("book") : undefined;
  const onEdit = () => setDialog("edit");
  return (
    <>
      {confirmDialog}
      {facility?.allowed ? (
        <BuildingPage site={{ view: facility, place: { customerId: profile.id, propertyId: p.id }, mayDecide: facility.canManage, client: { profile, detail, onEdit, onBook }, menu }} />
      ) : (
        <LockedBuilding profile={profile} detail={detail} why={facility?.why ?? null} menu={menu} note={null} onEdit={onEdit} onBook={onBook} />
      )}
      <Modal open={dialog === "edit"} onClose={() => setDialog(null)} title={`Edit ${p.name}`} description="What the client sees, what the crew is told, and what stays in the office are kept apart.">
        <PropertyForm profile={profile} property={p} onDone={() => setDialog(null)} />
      </Modal>
      <Modal open={dialog === "address"} onClose={() => setDialog(null)} title="Change the address" description="Booked visits go to the new address. See what is affected before you save.">
        <AddressChange detail={detail} onDone={() => setDialog(null)} />
      </Modal>
      <Modal open={dialog === "book"} onClose={() => setDialog(null)} title="Book a visit" description="Priced from Services, with this property’s own price if it has one.">
        <NewVisitForm initial={{ customerId: profile.id, propertyId: p.id }} onDone={() => setDialog(null)} />
      </Modal>
    </>
  );
}

const num = (value: string) => (value.trim() === "" ? undefined : Number(value));

/** Adds a property, or edits everything about one but its address. */
export function PropertyForm({ profile, property, onDone }: { profile: Profile; property: PropertyRow | null; onDone: () => void }) {
  const { companyId } = useCompany();
  const save = useMutation(api.clientProperties.save);
  const { busy, error, run } = useRun();
  const d = (property?.details ?? {}) as Record<string, unknown>;
  const s = (value: unknown) => (value === undefined || value === null ? "" : String(value));
  const [kind, setKind] = useState(property?.kind ?? "home");
  const [address, setAddress] = useState<AddressValue>(emptyAddress());
  const [form, setForm] = useState({
    label: property?.label ?? "",
    bedrooms: s(d.bedrooms),
    bathrooms: s(d.bathrooms),
    halfBaths: s(d.halfBaths),
    squareFeet: s(d.squareFeet),
    floors: s(d.floors),
    pets: s(d.pets),
    beds: s(d.beds),
    maxGuests: s(d.maxGuests),
    laundry: s(d.laundry),
    supplies: s(d.supplies),
    checkoutTime: s(d.checkoutTime),
    checkinTime: s(d.checkinTime),
    occupants: s(d.occupants),
    windowFrom: s((d.serviceWindow as { from?: string } | undefined)?.from),
    windowTo: s((d.serviceWindow as { to?: string } | undefined)?.to),
    tasks: Array.isArray(d.taskSchedule) ? (d.taskSchedule as { task: string; frequency: string }[]).map((r) => `${r.task} | ${r.frequency}`).join("\n") : "",
    parking: property?.parking ?? "",
    crewNotes: property?.crewNotes ?? "",
    clientNotes: property?.clientNotes ?? "",
    officeNotes: property?.officeNotes ?? "",
    accessInstructions: property?.accessInstructions ?? "",
  });
  const [days, setDays] = useState<number[]>(Array.isArray(d.serviceDays) ? (d.serviceDays as number[]) : []);
  const setValue = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setValue(key, event.target.value);
  const str = kind === "short_term_rental";
  const site = kind === "office" || kind === "commercial";
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          const details = str
            ? { beds: num(form.beds), maxGuests: num(form.maxGuests), laundry: (form.laundry || undefined) as "on_site" | undefined, supplies: form.supplies || undefined, checkoutTime: form.checkoutTime || undefined, checkinTime: form.checkinTime || undefined }
            : site
              ? { squareFeet: num(form.squareFeet), floors: num(form.floors), occupants: num(form.occupants), serviceDays: days, ...(form.windowFrom && form.windowTo ? { serviceWindow: { from: form.windowFrom, to: form.windowTo } } : {}), taskSchedule: form.tasks.split("\n").filter((l) => l.trim()).map((line) => ({ task: line.split("|")[0].trim(), frequency: (line.split("|")[1] ?? "Every visit").trim() })) }
              : { bedrooms: num(form.bedrooms), bathrooms: num(form.bathrooms), halfBaths: num(form.halfBaths), squareFeet: num(form.squareFeet), floors: num(form.floors), pets: form.pets || undefined };
          await save({
            companyId,
            customerId: profile.id,
            ...(property ? { propertyId: property.id, expectedRevision: property.revision } : { address: addressInput(address) }),
            kind: kind as "home",
            label: form.label,
            details,
            parking: form.parking,
            crewNotes: form.crewNotes,
            clientNotes: form.clientNotes,
            ...(profile.canManage ? { officeNotes: form.officeNotes, accessInstructions: form.accessInstructions } : {}),
          });
          onDone();
        });
      }}
    >
      {!property ? <AddressInputs value={address} onChange={setAddress} required /> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Kind of property">
          <Select value={kind} onValueChange={(next) => setKind((next ?? "") as typeof kind)} options={["home", "short_term_rental", "office", "commercial", "property_manager"].map((k) => ({ value: k, label: PROPERTY_KIND_LABELS[k] }))} />
        </Field>
        <Field label="Nickname (optional)">
          <TextInput value={form.label} onChange={set("label")} maxLength={120} placeholder="Lake house, HQ, Unit 4" />
        </Field>
      </div>
      <fieldset className="grid gap-3 rounded-xl border border-border p-3 sm:grid-cols-3">
        <legend className="px-1 text-sm font-medium text-strong">{str ? "The rental" : site ? "The site" : "The home"}</legend>
        {str ? (
          <>
            <Field label="Beds to make"><NumberField value={form.beds} onChange={(text) => setForm((current) => ({ ...current, beds: text }))} min={0} max={99} stepper /></Field>
            <Field label="Guests"><NumberField value={form.maxGuests} onChange={(text) => setForm((current) => ({ ...current, maxGuests: text }))} min={0} max={99} stepper /></Field>
            <Field label="Laundry">
              <Select value={form.laundry} onValueChange={(next) => setValue("laundry", next ?? "")} options={[{ value: "on_site", label: "On site" }, { value: "off_site", label: "Off site" }, { value: "none", label: "None" }]} emptyLabel="Not recorded" placeholder="Not recorded" />
            </Field>
            <Field label="Checkout"><TextInput type="time" value={form.checkoutTime} onChange={set("checkoutTime")} /></Field>
            <Field label="Check-in"><TextInput type="time" value={form.checkinTime} onChange={set("checkinTime")} /></Field>
            <Field label="Supplies and restocking" className="sm:col-span-3"><TextInput value={form.supplies} onChange={set("supplies")} maxLength={500} /></Field>
          </>
        ) : site ? (
          <>
            <Field label="Size, sq ft"><NumberField value={form.squareFeet} onChange={(text) => setForm((current) => ({ ...current, squareFeet: text }))} suffix="sq ft" min={0} /></Field>
            <Field label="Floors"><NumberField value={form.floors} onChange={(text) => setForm((current) => ({ ...current, floors: text }))} min={0} max={99} stepper /></Field>
            <Field label="People on site"><NumberField value={form.occupants} onChange={(text) => setForm((current) => ({ ...current, occupants: text }))} min={0} max={99} stepper /></Field>
            <div className="grid gap-1.5 text-sm sm:col-span-3">
              <span className="font-medium text-strong">Service days</span>
              <div className="flex flex-wrap gap-1.5">
                {DAYS.map((label, i) => (
                  <label key={label} className="cursor-pointer rounded-lg border border-border px-2.5 py-1 text-sm has-[:checked]:border-brand-500 has-[:checked]:bg-brand-500/[0.08]">
                    <Checkbox className="sr-only" checked={days.includes(i)} onCheckedChange={(checked) => setDays((current) => (checked ? [...current, i] : current.filter((x) => x !== i)))} />
                    {label}
                  </label>
                ))}
              </div>
            </div>
            <Field label="Service window from"><TextInput type="time" value={form.windowFrom} onChange={set("windowFrom")} /></Field>
            <Field label="to"><TextInput type="time" value={form.windowTo} onChange={set("windowTo")} /></Field>
            <Field label="Task schedule" hint="One task per line: task | how often" className="sm:col-span-3">
              <TextArea rows={3} value={form.tasks} onChange={set("tasks")} placeholder={"Empty bins | Every visit\nWindows | Monthly"} />
            </Field>
          </>
        ) : (
          <>
            <Field label="Bedrooms"><NumberField value={form.bedrooms} onChange={(text) => setForm((current) => ({ ...current, bedrooms: text }))} min={0} max={99} stepper /></Field>
            <Field label="Bathrooms"><NumberField value={form.bathrooms} onChange={(text) => setForm((current) => ({ ...current, bathrooms: text }))} min={0} max={99} stepper /></Field>
            <Field label="Half baths"><NumberField value={form.halfBaths} onChange={(text) => setForm((current) => ({ ...current, halfBaths: text }))} min={0} max={99} stepper /></Field>
            <Field label="Size, sq ft"><NumberField value={form.squareFeet} onChange={(text) => setForm((current) => ({ ...current, squareFeet: text }))} suffix="sq ft" min={0} /></Field>
            <Field label="Floors"><NumberField value={form.floors} onChange={(text) => setForm((current) => ({ ...current, floors: text }))} min={0} max={99} stepper /></Field>
            <Field label="Pets"><TextInput value={form.pets} onChange={set("pets")} maxLength={200} /></Field>
          </>
        )}
      </fieldset>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Parking and where to go" hint="The crew sees this."><TextArea rows={2} value={form.parking} onChange={set("parking")} maxLength={500} /></Field>
        <Field label="Notes for the crew" hint="How this property is cleaned."><AssistedTextArea rows={3} value={form.crewNotes} onChange={(text) => setForm((current) => ({ ...current, crewNotes: text }))} maxLength={2000} actions={STEPS} /></Field>
        <Field label="What the client asked for" hint="In their words; shared with the client."><TextArea rows={2} value={form.clientNotes} onChange={set("clientNotes")} maxLength={2000} /></Field>
        {profile.canManage ? (
          <Field label="Office notes" hint="Owners and Managers only."><TextArea rows={2} value={form.officeNotes} onChange={set("officeNotes")} maxLength={2000} /></Field>
        ) : null}
      </div>
      {profile.canManage ? (
        <Field label="Access instructions" hint="Gate codes, lockboxes, alarms. Owners and Managers only; a cleaner sees them on an accepted visit. Never in search or summaries.">
          <TextArea rows={2} value={form.accessInstructions} onChange={set("accessInstructions")} maxLength={2000} />
        </Field>
      ) : null}
      <FormError message={error} />
      <div className="flex gap-2">
        <Button type="submit" variant="primary" loading={busy}>
          {property ? "Save" : "Add property"}
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

/** A new address, with what it affects shown before saving: booked visits, plans and the service area. */
export function AddressChange({ detail, onDone }: { detail: Detail; onDone: () => void }) {
  const { companyId, timezone } = useCompany();
  const change = useMutation(api.clientProperties.changeAddress);
  const { busy, error, run } = useRun();
  const [address, setAddress] = useState<AddressValue>(emptyAddress());
  const [confirmOutside, setConfirmOutside] = useState(false);
  const impact = useQuery(api.clientProperties.addressImpact, address.postalCode.trim().length >= 3 ? { companyId, propertyId: detail.property.id, postalCode: address.postalCode, ...(address.place?.lat !== undefined && address.place.lng !== undefined ? { lat: address.place.lat, lng: address.place.lng } : {}) } : "skip");
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!impact) return;
        void run(async () => {
          await change({ companyId, propertyId: detail.property.id, expectedRevision: detail.property.revision, address: addressInput(address), shown: impact.upcoming.map((v) => v.id), ...(confirmOutside ? { outsideArea: true } : {}) });
          onDone();
        });
      }}
    >
      <p className="text-sm text-muted-foreground">
        Now: {detail.property.address.line1}, {detail.property.address.city} {detail.property.address.postalCode}
      </p>
      <AddressInputs value={address} onChange={setAddress} label="New address" required />
      {impact ? (
        <div className="grid gap-2 rounded-xl border border-border bg-muted/30 p-3 text-sm">
          <p className={impact.inArea ? "text-strong" : "font-semibold text-strong"}>{impact.areaWords}</p>
          <p className="text-strong">
            {impact.upcoming.length ? `${impact.upcoming.length} booked visit${impact.upcoming.length === 1 ? "" : "s"} will go to the new address, at the price ${impact.upcoming.length === 1 ? "it was" : "they were"} booked with. Dispatch is asked to recheck ${impact.upcoming.length === 1 ? "its crew" : "their crews"} and travel.` : "No booked visit is affected."}
            {impact.plans ? ` ${impact.plans} plan${impact.plans === 1 ? "" : "s"} here will book the new address from now on.` : ""}
          </p>
          {impact.upcoming.length ? (
            <ul className="grid gap-1">
              {impact.upcoming.slice(0, 6).map((v) => (
                <li key={v.id} className="flex flex-wrap justify-between gap-2 text-xs">
                  <span className="text-strong">{new Date(v.startsAt).toLocaleString("en-US", { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: timezone })} · {v.service}</span>
                  <StaffingLine staffing={v.staffing} compact />
                </li>
              ))}
              {impact.upcoming.length > 6 ? <li className="text-xs text-muted-foreground">and {impact.upcoming.length - 6} more</li> : null}
            </ul>
          ) : null}
          {!impact.inArea && impact.canOverride ? (
            <label className="flex items-start gap-2 text-strong">
              <Checkbox checked={confirmOutside} onCheckedChange={(checked) => setConfirmOutside(checked)} className="mt-0.5" />
              Move it anyway: we will serve this address outside our area.
            </label>
          ) : null}
        </div>
      ) : null}
      <FormError message={error} />
      <div className="flex gap-2">
        <Button type="submit" variant="primary" loading={busy} disabled={!impact || (!impact.inArea && !confirmOutside)}>
          Change the address
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
