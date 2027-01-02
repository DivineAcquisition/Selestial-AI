"use client";

/**
 * Adding a client: what you clean, who they are and how to reach them, and where, if it is known. Anyone who looks like someone
 * already here is shown while typing and again before saving, with a way to open them.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useDeferredValue, useState } from "react";

import { Answer, IconTile, Line, PRESS, TRACE, Who } from "@/components/app/agreements/look";
import { AddressField } from "@/components/app/address-field";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { MIGRATION_PATH } from "@/components/app/migration/entry";
import { BriefcaseBusiness, Building2, HomeLineIcon, KeyIcon, Upload, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { EmailInput, PhoneInput } from "@/components/ui/fields";
import { Select } from "@/components/ui/selection";
import { clientPath, PROPERTY_KIND_LABELS } from "@/lib/app/clients";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Box, linkText, Small } from "./look";
import { useListHref } from "./profile";

type Duplicate = { customerId: Id<"customers">; name: string; reason: string; status: string };

export type AddressValue = { line1: string; line2: string; city: string; region: string; postalCode: string; place: { placeId: string; lat?: number; lng?: number } | null };
export const emptyAddress = (): AddressValue => ({ line1: "", line2: "", city: "", region: "", postalCode: "", place: null });
export const addressInput = (a: AddressValue) => ({ line1: a.line1, ...(a.line2.trim() ? { line2: a.line2 } : {}), city: a.city, region: a.region, postalCode: a.postalCode, ...(a.place ?? {}) });

/** A street with address search, and the rest of the address. Typing the street again drops a picked map location. */
export function AddressInputs({ value, onChange, label = "Address", required }: { value: AddressValue; onChange: (next: AddressValue) => void; label?: string; required?: boolean }) {
  // A changed city, state or ZIP no longer matches the map location of the picked address, so it is dropped. A unit never moves the pin.
  const set = (key: "line2" | "city" | "region" | "postalCode") => (event: React.ChangeEvent<HTMLInputElement>) => onChange({ ...value, [key]: event.target.value, ...(key === "line2" ? {} : { place: null }) });
  return (
    <div className="grid gap-3">
      <AddressField label={label} value={value.line1} required={required} onChange={(line1) => onChange({ ...value, line1, place: null })} onPick={({ placeId, lat, lng, ...picked }) => onChange({ line1: picked.line1, line2: picked.line2 || value.line2, city: picked.city, region: picked.region, postalCode: picked.postalCode, place: { placeId, lat, lng } })} />
      {/* Unit and city, then state and postal code; one row once there is room, with the city given the most space. */}
      <div className="grid grid-cols-2 gap-3 @2xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_minmax(0,0.8fr)_minmax(0,1fr)]">
        <Field label="Unit (optional)">
          <TextInput value={value.line2} onChange={set("line2")} autoComplete="address-line2" />
        </Field>
        <Field label="City">
          <TextInput value={value.city} onChange={set("city")} required={required} />
        </Field>
        <Field label="State">
          <TextInput value={value.region} onChange={set("region")} required={required} />
        </Field>
        <Field label="Postal code">
          <TextInput value={value.postalCode} onChange={set("postalCode")} required={required} />
        </Field>
      </div>
    </div>
  );
}

/** Who already looks like the one being typed, each with a way to open them. */
function Matches({ matches, sure }: { matches: Duplicate[]; sure: boolean }) {
  if (!matches.length) return null;
  return (
    <div role="status" className="grid gap-2">
      {matches.map((m) => (
        <Line key={m.customerId} picture={<Who name={m.name} className="size-10" />} trace={sure} title={sure ? `This looks like ${m.name}` : `${m.name} is already here`} detail={`${m.reason}${m.status === "archived" ? ", and put away" : ""}. Is it the same person?`}>
          <Link href={clientPath(m.customerId)} aria-label={`Open ${m.name}`} className={buttonClasses({ variant: "outline", size: "sm" })}>
            Open
          </Link>
        </Line>
      ))}
    </div>
  );
}

type WorkKind = "home" | "commercial" | "short_term_rental" | "property_manager";
type PlaceKind = "home" | "short_term_rental" | "office" | "commercial" | "property_manager";
const WHAT: { id: string; label: string; icon: LucideIcon; type: "person" | "business"; kind: WorkKind; place: PlaceKind }[] = [
  { id: "home", label: "Home", icon: HomeLineIcon, type: "person", kind: "home", place: "home" },
  { id: "office", label: "Office or shop", icon: Building2, type: "business", kind: "commercial", place: "office" },
  { id: "rental", label: "Rental", icon: KeyIcon, type: "person", kind: "short_term_rental", place: "short_term_rental" },
  { id: "several", label: "Manages several", icon: BriefcaseBusiness, type: "business", kind: "property_manager", place: "property_manager" },
];

/** Adding a client at its own address, /app/clients/new. Their card fills in as it is typed. */
export function NewClientScreen() {
  const { companyId } = useCompany();
  const router = useRouter();
  const back = useListHref();
  const create = useMutation(api.clients.create);
  const { busy, error, run } = useRun();
  const [what, setWhat] = useState(WHAT[0]);
  const [type, setType] = useState<"person" | "business">("person");
  const [place, setPlace] = useState<PlaceKind>("home");
  const [form, setForm] = useState({ name: "", contactName: "", title: "", email: "", phone: "", relationship: "active" as "active" | "prospect", label: "" });
  const [address, setAddress] = useState<AddressValue>(emptyAddress());
  const [more, setMore] = useState(false);
  const [refused, setRefused] = useState<Duplicate[]>([]);
  const set = (key: keyof typeof form, value: string) => {
    setForm((current) => ({ ...current, [key]: value }));
    setRefused([]);
  };
  const lookup = useDeferredValue({ name: form.name.trim(), email: form.email.trim(), phone: form.phone.trim() });
  const ready = lookup.name.length >= 3 || lookup.email.includes("@") || lookup.phone.replace(/\D/g, "").length >= 10;
  const matches = useQuery(api.clients.duplicates, ready ? { companyId, ...(lookup.name ? { name: lookup.name } : {}), ...(lookup.email ? { email: lookup.email } : {}), ...(lookup.phone ? { phone: lookup.phone } : {}) } : "skip") ?? [];
  const placed = Boolean(address.line1.trim());
  const business = type === "business";
  const pick = (next: (typeof WHAT)[number]) => {
    setWhat(next);
    setType(next.type);
    setPlace(next.place);
  };
  const submit = () =>
    run(async () => {
      const result = await create({
        companyId,
        type,
        name: form.name,
        kind: what.kind,
        relationship: form.relationship,
        contact: { name: form.contactName || form.name, ...(form.title ? { title: form.title } : {}), ...(form.email ? { email: form.email } : {}), ...(form.phone ? { phone: form.phone } : {}) },
        ...(placed ? { property: { address: addressInput(address), kind: place, ...(form.label ? { label: form.label } : {}) } } : {}),
        addAnyway: refused.length > 0,
      });
      if (!result.created) return setRefused(result.duplicates);
      router.push(clientPath(result.customerId));
    });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <Answer
        back={{ href: back, label: "Back to clients" }}
        title="Who are they?"
        actions={
          <Link href={MIGRATION_PATH} className={buttonClasses({ variant: "ghost" })}>
            <Upload aria-hidden /> Bring in a list
          </Link>
        }
      />
      <div className="grid items-start gap-6 @4xl/main:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
        <form
          aria-label="New client"
          className="grid min-w-0 gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <Box className="grid gap-4">
            <div role="radiogroup" aria-label="What you clean" className="grid grid-cols-2 gap-2.5 @xl/main:grid-cols-4">
              {WHAT.map((row) => (
                <button key={row.id} type="button" role="radio" aria-checked={what.id === row.id} onClick={() => pick(row)} className={cn("flex min-h-19 min-w-0 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl px-2 py-2.5 text-center text-sm leading-tight font-semibold tracking-[-0.015em] text-strong", PRESS, what.id === row.id && TRACE)}>
                  <row.icon aria-hidden className="size-6 text-brand-300" />
                  {row.label}
                </button>
              ))}
            </div>
            <Field label={business ? "Business name" : "Name"}>
              <TextInput value={form.name} onChange={(event) => set("name", event.target.value)} required maxLength={160} autoComplete={business ? "organization" : "name"} />
            </Field>
            {business ? (
              <Field label="Who you deal with">
                <TextInput value={form.contactName} onChange={(event) => set("contactName", event.target.value)} maxLength={160} />
              </Field>
            ) : null}
            <div className="grid gap-4 @xl/main:grid-cols-2">
              <Field label="Phone" hint="A phone or an email is needed.">
                <PhoneInput value={form.phone} onChange={(text) => set("phone", text)} autoComplete="tel" />
              </Field>
              <Field label="Email">
                <EmailInput value={form.email} onChange={(text) => set("email", text)} autoComplete="email" />
              </Field>
            </div>
            <Matches matches={refused.length ? refused : matches} sure={refused.length > 0} />
            <AddressInputs value={address} onChange={setAddress} label="Where you clean" required={placed} />
            <Small>You can leave the address for later. How to get in goes on the place’s own page.</Small>
            {more ? (
              <div className="grid gap-4 border-t border-[rgb(33_26_53/.08)] pt-4 @xl/main:grid-cols-2 dark:border-white/10">
                <Field label="Are they a client yet?">
                  <Select value={form.relationship} onValueChange={(next) => set("relationship", next ?? "active")} options={[{ value: "active", label: "Yes" }, { value: "prospect", label: "Not yet" }]} />
                </Field>
                <Field label="Who they are">
                  <Select value={type} onValueChange={(next) => setType((next ?? "person") as typeof type)} options={[{ value: "person", label: "A person or household" }, { value: "business", label: "A business" }]} />
                </Field>
                <Field label="What the place is">
                  <Select value={place} onValueChange={(next) => setPlace((next ?? "home") as PlaceKind)} options={(["home", "short_term_rental", "office", "commercial", "property_manager"] as const).map((kind) => ({ value: kind, label: PROPERTY_KIND_LABELS[kind] }))} />
                </Field>
                <Field label="A name for the place">
                  <TextInput value={form.label} onChange={(event) => set("label", event.target.value)} maxLength={120} placeholder="Lake house, Unit 4" />
                </Field>
                {business ? (
                  <Field label="Their title">
                    <TextInput value={form.title} onChange={(event) => set("title", event.target.value)} maxLength={80} placeholder="Office manager" />
                  </Field>
                ) : null}
              </div>
            ) : null}
            <button type="button" aria-expanded={more} onClick={() => setMore(!more)} className={cn(linkText, "cursor-pointer justify-self-start")}>
              {more ? "Fewer questions" : "Not a client yet, or a name for the place"}
            </button>
          </Box>
          <FormError message={error} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" size="lg" loading={busy} className="flex-1 basis-40">
              {refused.length ? "Add them anyway" : "Add them"}
            </Button>
            <Link href={back} className={buttonClasses({ variant: "outline", size: "lg" })}>
              Cancel
            </Link>
          </div>
        </form>
        <Box label="Their card" className="hidden justify-items-center gap-5 py-10 text-center @4xl/main:grid">
          <Who name={form.name || "?"} className="size-24 text-3xl" />
          <div className="min-w-0 max-w-full">
            <p className="text-2xl font-semibold tracking-[-0.04em] text-strong [overflow-wrap:anywhere]">{form.name || "Their name"}</p>
            <Small className="mt-1 [overflow-wrap:anywhere]">{form.phone || form.email || "How to reach them"}</Small>
          </div>
          <div className="flex max-w-full items-center gap-3 rounded-2xl bg-brand-500/[.06] px-4 py-3 text-left dark:bg-brand-500/15">
            <IconTile icon={what.icon} />
            <span className="min-w-0">
              <span className="block font-semibold tracking-[-0.02em] text-strong [overflow-wrap:anywhere]">{form.label || (placed ? [address.line1, address.city].filter(Boolean).join(", ") : "Where you clean")}</span>
              <span className="block text-sm text-muted-foreground">{what.label}</span>
            </span>
          </div>
          <Small>{form.relationship === "prospect" ? "They become a client once a visit is booked." : "Next, book a visit or set up a plan."}</Small>
        </Box>
      </div>
    </div>
  );
}
