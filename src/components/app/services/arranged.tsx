"use client";

import { useMutation, type useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { AlertTriangle, CheckCircle2, Sparkles } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/fields";
import { Checkbox, CheckboxRow, Select } from "@/components/ui/selection";
import { Spinner } from "@/components/ui/spinner";
import { REVIEW_ALL_PATH, servicePath } from "@/lib/app/services";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { CATEGORIES, CATEGORY_LABELS, type Category } from "../../../../convex/lib/services/spec";
import { formatCents, formatMillicents, scheduleLabel } from "../../../../convex/lib/services/words";
import { Notice } from "./shared";

export type ImportView = NonNullable<ReturnType<typeof useQuery<typeof api.servicesImports.get>>>;
type Arrangement = NonNullable<ImportView["arrangement"]>;
type Service = Arrangement["services"][number];
type Hourly = "hourly_per_cleaner" | "hourly_per_crew";
type Edit = { on?: boolean; name?: string; category?: Category; hourly?: Hourly };

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const whole = (n: number) => n.toLocaleString("en-US");

/** A size as people write it. Bands stop just before their upper number. */
export function sizeWords(band: { from: number; to: number | null }): string {
  if (band.to === null) return `${whole(band.from)} sq ft and up`;
  return band.from === 0 ? `Up to ${whole(band.to - 1)} sq ft` : `${whole(band.from)}–${whole(band.to - 1)} sq ft`;
}

/** What it costs in a line, always with its unit. */
export function arrangedPrice(service: Service): string {
  const amount = service.price?.amount ?? null;
  if (service.method === "size_bands") {
    const prices = service.bands.map((band) => band.amountCents);
    return `${formatCents(Math.min(...prices))} to ${formatCents(Math.max(...prices))} per visit, by size`;
  }
  if (service.method === "bed_bath" && service.rooms) {
    const { rooms } = service;
    return `${formatCents(rooms.baseCents)} for ${count(rooms.bedrooms, "bedroom")} and ${count(rooms.bathrooms, "bathroom")}, then ${formatCents(rooms.perBedroomCents)} for each more bedroom and ${formatCents(rooms.perBathroomCents)} for each more bathroom`;
  }
  if (service.needsPrice || (amount === null && service.method !== "custom_quote")) return "No price yet";
  if (amount === null) return "Priced after an estimate";
  const minimum = service.minimumHours ? `, ${count(service.minimumHours, "hour")} minimum` : "";
  switch (service.method) {
    case "per_area":
      return `${formatMillicents(amount)} per square foot`;
    case "per_unit":
      return `${formatCents(amount)} per ${service.unitWord ?? "unit"}`;
    case "hourly_per_cleaner":
      return `${formatCents(amount)} per cleaner per hour${minimum}`;
    case "hourly_per_crew":
      return `${formatCents(amount)} per hour for the crew${minimum}`;
    case "hourly_unclear":
      return `${formatCents(amount)} per hour${minimum}`;
    case "recurring_package":
      return `${formatCents(amount)} per calendar month`;
    case "custom_quote":
      return `From ${formatCents(amount)}, priced after an estimate`;
    default:
      return `${formatCents(amount)} per visit`;
  }
}

/** A list Selestial organized into services and extras. Each becomes a draft only when a person says so. */
export function Arranged({ data }: { data: ImportView }) {
  const { companyId } = useCompany();
  const accept = useMutation(api.servicesImports.acceptArranged);
  const again = useMutation(api.servicesImports.arrange);
  const { busy, error, run } = useRun();
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [extrasOff, setExtrasOff] = useState<string[]>([]);
  const [replace, setReplace] = useState(true);
  const arrangement = data.arrangement;

  if (!arrangement) return null;
  if (arrangement.state === "working")
    return (
      <div className="flex items-start gap-3 rounded-2xl border border-border bg-card p-4 sm:p-5" aria-live="polite">
        <Spinner className="mt-0.5 size-5 shrink-0 text-brand-300" />
        <div>
          <p className="text-sm font-medium text-strong">Selestial is organizing your price list</p>
          <p className="mt-0.5 text-sm text-muted-foreground">It is working out which rows are one service, which are extras, and what isn&apos;t a price at all. This usually takes under a minute. You can leave and come back.</p>
        </div>
      </div>
    );
  if (arrangement.state === "failed")
    return (
      <Notice title="Selestial couldn't organize this list">
        {arrangement.problem} {data.rows.length ? "You can still review the rows one by one." : null}
        {data.canArrange && data.canEdit ? (
          <span className="mt-2 block">
            <Button size="sm" variant="secondary" loading={busy} onClick={() => void run(async () => again({ companyId, importId: data.id }))}>
              Try again
            </Button>
          </span>
        ) : null}
        <FormError message={error} />
      </Notice>
    );

  const editable = data.state === "review" && data.canEdit;
  const drafted = arrangement.services.filter((s) => s.decision === "drafted");
  const waiting = arrangement.services.filter((s) => s.decision === "pending");
  const picked = editable ? waiting.filter((s) => edits[s.id]?.on !== false) : [];
  const nameOf = (s: Service) => edits[s.id]?.name ?? s.name;
  const missingRate = picked.filter((s) => s.method === "hourly_unclear" && !edits[s.id]?.hourly);
  const missingName = picked.filter((s) => !nameOf(s).trim());
  const change = (id: string, patch: Edit) => setEdits((all) => ({ ...all, [id]: { ...all[id], ...patch } }));
  const recurring = picked.some((s) => s.schedule && s.method !== "recurring_package");

  const go = () =>
    run(async () => {
      await accept({
        companyId,
        importId: data.id,
        run: arrangement.run,
        services: picked.map((s) => ({ id: s.id, name: nameOf(s), category: edits[s.id]?.category ?? s.category, ...(s.method === "hourly_unclear" && edits[s.id]?.hourly ? { hourly: edits[s.id]!.hourly } : {}) })),
        extras: arrangement.extras.filter((x) => !extrasOff.includes(x.id)).map((x) => x.id),
        replace: replace && data.replaceable > 0,
      });
    });

  return (
    <div className="grid grid-cols-1 gap-5">
      {drafted.length ? (
        <section aria-labelledby="drafted" className="grid gap-3 rounded-2xl border border-border bg-card p-4 sm:p-5">
          <h2 id="drafted" className="flex items-center gap-2 text-base font-semibold text-strong">
            <CheckCircle2 aria-hidden className="size-5 text-success" /> {count(drafted.length, "draft")} made from this list
          </h2>
          <ul className="grid gap-1 text-sm">
            {drafted.map((s) => (
              <li key={s.id}>
                {s.serviceId ? (
                  <Link href={servicePath(s.serviceId)} className="font-medium text-brand-300 underline-offset-4 hover:underline">
                    {s.name}
                  </Link>
                ) : (
                  s.name
                )}{" "}
                <span className="text-muted-foreground">· {arrangedPrice(s)}</span>
              </li>
            ))}
          </ul>
          <p className="text-sm text-muted-foreground">Nothing is live yet. Set how long each visit takes, add what&apos;s included, then publish.</p>
          <div>
            <Link href={REVIEW_ALL_PATH} className={buttonVariants({ variant: "primary", size: "sm" })}>
              Review drafts together
            </Link>
          </div>
        </section>
      ) : null}

      {waiting.length ? (
        <section aria-labelledby="found" className="grid gap-3">
          <div>
            <h2 id="found" className="flex items-center gap-2 text-base font-semibold text-strong">
              <Sparkles aria-hidden className="size-5 text-brand-300" /> {count(waiting.length, "service")} found
            </h2>
            <p className="mt-0.5 text-sm text-muted-foreground">Selestial decided what belongs together. Every price was copied from your file, with the row it came from. Check the prices are on the right service.</p>
          </div>
          <ul className="grid grid-cols-1 gap-3">
            {waiting.map((service) => (
              <ServiceCard key={service.id} service={service} edit={edits[service.id] ?? {}} editable={editable} extras={arrangement.extras.filter((x) => x.serviceIds.includes(service.id) && !extrasOff.includes(x.id)).length} onChange={(patch) => change(service.id, patch)} />
            ))}
          </ul>
        </section>
      ) : null}

      {arrangement.extras.length && waiting.length ? (
        <section aria-labelledby="extras" className="grid gap-3 rounded-2xl border border-border bg-card p-4 sm:p-5">
          <div>
            <h2 id="extras" className="text-base font-semibold text-strong">
              {count(arrangement.extras.length, "extra")} customers can add
            </h2>
            <p className="mt-0.5 text-sm text-muted-foreground">Each is added to the services named under it.</p>
          </div>
          <ul className="grid grid-cols-1 gap-x-6 gap-y-3 md:grid-cols-2">
            {arrangement.extras.map((extra) => {
              const on = arrangement.services.filter((s) => extra.serviceIds.includes(s.id));
              const every = on.length > 1 && on.length === arrangement.services.filter((s) => s.method !== "custom_quote").length;
              return (
                <li key={extra.id}>
                  <CheckboxRow
                    checked={!extrasOff.includes(extra.id)}
                    disabled={!editable}
                    onCheckedChange={(next) => setExtrasOff((off) => (next ? off.filter((id) => id !== extra.id) : [...off, extra.id]))}
                    title={`${extra.label} · ${formatCents(extra.priceCents)} per ${extra.per === "item" ? (extra.itemWord ?? "item") : extra.per}`}
                    description={`${extra.ref}. On ${every ? "every service with a price" : on.map(nameOf).join(", ")}.`}
                  />
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {arrangement.missed.length ? (
        <Notice title={`${count(arrangement.missed.length, "amount")} in your file ${arrangement.missed.length === 1 ? "isn't" : "aren't"} used above`}>
          {arrangement.missed.map((m) => `${m.text} (${m.ref})`).join(", ")}. If one belongs to a service, add it in the editor.
        </Notice>
      ) : null}

      {arrangement.questions.length ? (
        <section aria-labelledby="questions" className="rounded-2xl border border-border bg-card p-4 sm:p-5">
          <h2 id="questions" className="text-base font-semibold text-strong">
            Worth settling
          </h2>
          <ul className="mt-2 grid list-disc gap-1 pl-5 text-sm text-strong">
            {arrangement.questions.map((q) => (
              <li key={q}>{q}</li>
            ))}
          </ul>
        </section>
      ) : null}

      {arrangement.left.length ? (
        <Disclosure title="Not made into services" summary={`${count(arrangement.left.length, "part")} of your file, with why.`}>
          <ul className="grid gap-2 text-sm">
            {arrangement.left.map((item, i) => (
              <li key={i}>
                <span className="text-strong">{item.text}</span>
                {item.why ? <span className="block text-muted-foreground">{item.why}</span> : null}
              </li>
            ))}
          </ul>
        </Disclosure>
      ) : null}

      {editable && waiting.length ? (
        <div className="grid gap-3 rounded-2xl border border-border bg-card p-4 sm:p-5">
          {data.replaceable > 0 ? (
            <CheckboxRow
              checked={replace}
              onCheckedChange={setReplace}
              title={`Remove the ${count(data.replaceable, "draft")} made earlier from single rows of this file`}
              description="Only ones nobody has edited, published or put on a booking form. Your other services stay as they are."
            />
          ) : null}
          {recurring ? <p className="text-sm text-muted-foreground">A price for a schedule, such as weekly, becomes its own service. If you put one on a booking form, customers can still pick &ldquo;One time&rdquo; at that price, so decide which to offer online.</p> : null}
          <FormError message={error} />
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" loading={busy} disabled={!picked.length || missingRate.length > 0 || missingName.length > 0} onClick={() => void go()}>
              Make {count(picked.length, "draft")}
            </Button>
            {data.canArrange && !drafted.length ? (
              <Button variant="ghost" disabled={busy} onClick={() => void run(async () => { await again({ companyId, importId: data.id }); setEdits({}); setExtrasOff([]); })}>
                Organize again
              </Button>
            ) : null}
            <p className="text-xs text-muted-foreground" aria-live="polite">
              {missingName.length ? "Give every service a name." : missingRate.length ? `Say who the hourly price is for: ${missingRate.map(nameOf).join(", ")}.` : "Drafts stay private until you publish them."}
            </p>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function ServiceCard({ service, edit, editable, extras, onChange }: { service: Service; edit: Edit; editable: boolean; extras: number; onChange: (patch: Edit) => void }) {
  const on = edit.on !== false;
  const name = edit.name ?? service.name;
  return (
    <li className={cn("grid grid-cols-1 gap-3 rounded-2xl border bg-card p-4", on && editable ? "border-brand-500/40" : "border-border")}>
      <div className="flex items-start gap-3">
        {editable ? <Checkbox checked={on} onCheckedChange={(next) => onChange({ on: next })} aria-label={`Make "${name}" a draft`} className="mt-1" /> : null}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-semibold text-strong">{name}</h3>
            {service.schedule ? (
              <Badge variant="info" size="sm">
                {scheduleLabel(service.schedule)}
              </Badge>
            ) : null}
            {service.needsPrice ? (
              <Badge variant="warning" size="sm">
                No price yet
              </Badge>
            ) : null}
          </div>
          <p className="text-sm tabular-nums text-strong">
            {arrangedPrice(service)}
            {service.price ? <span className="text-muted-foreground"> · {service.price.ref}</span> : null}
          </p>
          {service.discounts.length ? <p className="text-sm text-muted-foreground">{service.discounts.map((d) => `${scheduleLabel(d.schedule)}: ${d.percent}% off`).join(" · ")}</p> : null}
          {service.summary ? <p className="mt-1 text-sm text-muted-foreground">{service.summary}</p> : null}
        </div>
      </div>
      {on ? (
        <>
          {service.bands.length ? <PriceTable caption={`${name}: price by home size`} head="Home size" rows={service.bands.map((band) => ({ label: sizeWords(band), cents: band.amountCents, ref: band.ref }))} /> : null}
          {service.rooms ? <PriceTable caption={`${name}: price by rooms`} head="Home" rows={service.rooms.listed.map((home) => ({ label: `${count(home.bedrooms, "bedroom")}${home.bathrooms === null ? "" : `, ${count(home.bathrooms, "bathroom")}`}`, cents: home.amountCents, ref: home.ref }))} /> : null}
          {service.included.length ? <p className="text-sm text-muted-foreground">Includes: {service.included.join("; ")}</p> : null}
          {service.excluded.length ? <p className="text-sm text-muted-foreground">Doesn&apos;t include: {service.excluded.join("; ")}</p> : null}
          {extras ? <p className="text-sm text-muted-foreground">{count(extras, "extra")} can be added.</p> : null}
          {service.unclear.length ? (
            <ul className="grid gap-1 text-sm text-strong">
              {service.unclear.map((line) => (
                <li key={line} className="flex items-start gap-1.5">
                  <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" /> {line}
                </li>
              ))}
            </ul>
          ) : null}
          {editable ? (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Name customers will see">
                <TextInput value={name} maxLength={80} onChange={(event) => onChange({ name: event.target.value })} />
              </Field>
              <label className="grid grid-cols-1 content-start gap-1.5 text-sm">
                <span className="font-medium text-strong">Kind of cleaning</span>
                <Select value={edit.category ?? service.category} onValueChange={(next) => onChange({ category: (next ?? service.category) as Category })} options={CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] }))} />
              </label>
              {service.method === "hourly_unclear" ? (
                <label className="grid grid-cols-1 content-start gap-1.5 text-sm">
                  <span className="font-medium text-strong">The hourly price is</span>
                  <Select value={edit.hourly ?? ""} onValueChange={(next) => onChange({ hourly: (next || undefined) as Hourly | undefined })} options={[{ value: "hourly_per_cleaner", label: "For each cleaner" }, { value: "hourly_per_crew", label: "For the whole crew" }]} placeholder="Choose one" />
                </label>
              ) : null}
            </div>
          ) : null}
        </>
      ) : null}
    </li>
  );
}

function PriceTable({ caption, head, rows }: { caption: string; head: string; rows: { label: string; cents: number; ref: string }[] }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border">
      <table className="w-full text-sm">
        <caption className="sr-only">{caption}</caption>
        <thead className="bg-muted/40 text-left text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-3 py-2 font-medium">{head}</th>
            <th scope="col" className="px-3 py-2 text-right font-medium">Price per visit</th>
            <th scope="col" className="px-3 py-2 font-medium">In your file</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="border-t border-border">
              <th scope="row" className="px-3 py-1.5 text-left font-normal text-strong">{row.label}</th>
              <td className="px-3 py-1.5 text-right tabular-nums text-strong">{formatCents(row.cents)}</td>
              <td className="px-3 py-1.5 text-xs text-muted-foreground">{row.ref}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
