"use client";

/** 9.12: a price list Selestial sorted into services and extras. Each keeps the row it was copied from, and becomes a draft only when a person says so. */
import { useMutation, type useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { FOCUS } from "@/components/app/agreements/look";
import { HAIR, NEED, Row } from "@/components/app/buildings/look";
import { Box, H2, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { OpenButton } from "@/components/app/open-button";
import { ChevronDown, ChevronRight, FilesIcon, Search } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { Checkbox, Select } from "@/components/ui/selection";
import { plainMoney } from "@/lib/app/service-words";
import { REVIEW_ALL_PATH, servicePath } from "@/lib/app/services";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { shortCents } from "../../../../convex/lib/services/card";
import { CATEGORIES, CATEGORY_LABELS, type Category } from "../../../../convex/lib/services/spec";
import { formatCents, formatMillicents, scheduleLabel } from "../../../../convex/lib/services/words";
import { Fold, KindTile, Line, SelLine, Tag, Words } from "./look";
import { BringSteps } from "./new";

export type ImportView = NonNullable<ReturnType<typeof useQuery<typeof api.servicesImports.get>>>;
type Arrangement = NonNullable<ImportView["arrangement"]>;
type Service = Arrangement["services"][number];
type Hourly = "hourly_per_cleaner" | "hourly_per_crew";
type Edit = { on?: boolean; name?: string; category?: Category; hourly?: Hourly };

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const lower = (text: string) => text.charAt(0).toLowerCase() + text.slice(1);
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

/** What the page says at the top, for where the list is. */
export function arrangedSays(data: ImportView): string {
  const sorted = data.arrangement;
  if (data.state === "discarded") return "You set this one aside.";
  if (!sorted) return "";
  if (sorted.state === "working") return "Selestial is sorting your list.";
  if (sorted.state === "failed") return "It couldn’t sort this list.";
  const waiting = sorted.services.filter((row) => row.decision === "pending").length;
  const made = sorted.services.filter((row) => row.decision === "drafted").length;
  return waiting ? `It found ${count(waiting, "service")}.` : made ? `${count(made, "draft")} made.` : "It found no services.";
}

export function Arranged({ data }: { data: ImportView }) {
  const { companyId } = useCompany();
  const accept = useMutation(api.servicesImports.acceptArranged);
  const again = useMutation(api.servicesImports.arrange);
  const { busy, error, run } = useRun();
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const [extrasOff, setExtrasOff] = useState<string[]>([]);
  const [replace, setReplace] = useState(true);
  const sorted = data.arrangement;
  if (!sorted) return null;

  if (sorted.state === "working")
    return (
      <Box trace label="Selestial" className="grid gap-6">
        <div role="status">
          <SelLine title="Finding which rows go together" state="Sorting" tone="wait" />
        </div>
        <BringSteps at={1} />
        <Small>Usually under a minute. You can leave this page.</Small>
      </Box>
    );
  if (sorted.state === "failed")
    return (
      <Box trace label="Selestial" className="grid justify-items-start gap-4">
        <SelLine title={sorted.problem ?? "It couldn’t sort this list"} state="Needs you" />
        {data.rows.length ? <Small>You can still check it row by row.</Small> : null}
        {data.canArrange && data.canEdit ? (
          <Button variant="primary" loading={busy} onClick={() => void run(async () => again({ companyId, importId: data.id }))}>
            Try again
          </Button>
        ) : null}
        <FormError message={error} />
      </Box>
    );

  const editable = data.state === "review" && data.canEdit;
  const drafted = sorted.services.filter((s) => s.decision === "drafted");
  const waiting = sorted.services.filter((s) => s.decision === "pending");
  const picked = editable ? waiting.filter((s) => edits[s.id]?.on !== false) : [];
  const nameOf = (s: Service) => edits[s.id]?.name ?? s.name;
  const missingRate = picked.filter((s) => s.method === "hourly_unclear" && !edits[s.id]?.hourly);
  const missingName = picked.filter((s) => !nameOf(s).trim());
  const change = (id: string, patch: Edit) => setEdits((all) => ({ ...all, [id]: { ...all[id], ...patch } }));
  const regular = picked.some((s) => s.schedule && s.method !== "recurring_package");
  const make = () =>
    void run(async () => {
      await accept({
        companyId,
        importId: data.id,
        run: sorted.run,
        services: picked.map((s) => ({ id: s.id, name: nameOf(s), category: edits[s.id]?.category ?? s.category, ...(s.method === "hourly_unclear" && edits[s.id]?.hourly ? { hourly: edits[s.id]!.hourly } : {}) })),
        extras: sorted.extras.filter((x) => !extrasOff.includes(x.id)).map((x) => x.id),
        replace: replace && data.replaceable > 0,
      });
    });

  return (
    <>
      {drafted.length ? (
        <Box trace={!waiting.length} label="Drafts made" className="grid gap-4">
          <SelLine title={`${count(drafted.length, "draft")} made from this list`} state="Done" tone="wait" />
          <ul>
            {drafted.map((s) => (
              <li key={s.id} className={HAIR}>
                {s.serviceId ? (
                  <Link href={servicePath(s.serviceId)} className={cn("flex min-h-14 items-center gap-3 rounded-lg py-2 leading-tight", FOCUS)}>
                    <KindTile kind={s.category} />
                    <span className="min-w-0 flex-1">
                      <span className="block font-semibold tracking-[-0.02em] text-strong">{s.name}</span>
                      <span className="block text-sm text-muted-foreground">{plainMoney(arrangedPrice(s))}</span>
                    </span>
                    <ChevronRight aria-hidden className="size-4 shrink-0 text-brand-300" />
                  </Link>
                ) : (
                  <span className="block py-3 text-strong">{s.name}</span>
                )}
              </li>
            ))}
          </ul>
          <Link href={REVIEW_ALL_PATH} className={buttonClasses({ variant: "primary", className: "justify-self-start" })}>
            Check them together
          </Link>
        </Box>
      ) : null}

      {waiting.length ? (
        <div className="grid items-start gap-4 @4xl/main:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
          <Box label="What it found" className="grid gap-4">
            <SelLine as="h2" title="Are these right?" state="Needs you" />
            <ul>
              {waiting.map((service) => (
                <Found key={service.id} service={service} edit={edits[service.id] ?? {}} editable={editable} extras={sorted.extras.filter((x) => x.serviceIds.includes(service.id) && !extrasOff.includes(x.id)).length} onChange={(patch) => change(service.id, patch)} />
              ))}
            </ul>
          </Box>
          <div className="grid gap-3">
            {sorted.extras.length ? (
              <Box label="Extras">
                <H2>{count(sorted.extras.length, "extra")}</H2>
                <ul className="mt-1">
                  {sorted.extras.map((extra) => {
                    const on = sorted.services.filter((s) => extra.serviceIds.includes(s.id));
                    const every = on.length > 1 && on.length === sorted.services.filter((s) => s.method !== "custom_quote").length;
                    return (
                      <li key={extra.id} className={HAIR}>
                        <label className={cn("flex min-h-14 items-center gap-3 py-2", editable && "cursor-pointer")}>
                          <span className="min-w-0 flex-1 leading-tight">
                            <span className="block font-semibold tracking-[-0.02em] text-strong">
                              {extra.label}, {shortCents(extra.priceCents)}
                              {extra.per === "visit" ? "" : ` each ${extra.per === "item" ? (extra.itemWord ?? "one") : extra.per}`}
                            </span>
                            <span className="block text-sm text-muted-foreground">
                              On {every ? "all of them" : on.map(nameOf).join(", ")}. {extra.ref}
                            </span>
                          </span>
                          <Checkbox checked={!extrasOff.includes(extra.id)} disabled={!editable} onCheckedChange={(next) => setExtrasOff((off) => (next ? off.filter((id) => id !== extra.id) : [...off, extra.id]))} aria-label={`Add ${extra.label}`} />
                        </label>
                      </li>
                    );
                  })}
                </ul>
              </Box>
            ) : null}
            {sorted.missed.length ? <Row icon={Search} title={`${count(sorted.missed.length, "amount")} left over`} detail={`${sorted.missed.map((row) => `${row.text}, ${lower(row.ref)}`).join(". ")}. Nothing says what ${sorted.missed.length === 1 ? "it’s" : "they’re"} for`} /> : null}
            {sorted.questions.length ? (
              <Box label="Worth asking" className="grid gap-1.5">
                <H2>Worth asking</H2>
                {sorted.questions.map((q) => (
                  <p key={q} className="text-strong">
                    {q}
                  </p>
                ))}
              </Box>
            ) : null}
            {sorted.left.length ? (
              <Fold icon={FilesIcon} title="Not made into services" detail={count(sorted.left.length, "part")}>
                <ul>
                  {sorted.left.map((item, i) => (
                    <Line key={i} label={<span className="font-normal">{item.text}</span>} detail={item.why} />
                  ))}
                </ul>
              </Fold>
            ) : null}
          </div>
        </div>
      ) : null}

      {editable && waiting.length ? (
        <Box trace label="Make the drafts" className="grid gap-3">
          {data.replaceable > 0 ? (
            <label className="flex cursor-pointer items-center gap-3">
              <Checkbox checked={replace} onCheckedChange={setReplace} />
              <span className="leading-tight">
                <span className="block font-semibold tracking-[-0.02em] text-strong">Remove the {count(data.replaceable, "draft")} made from single rows</span>
                <span className="block text-sm text-muted-foreground">Only ones nobody has touched</span>
              </span>
            </label>
          ) : null}
          {regular ? <Small>A price for regular visits becomes its own service. On a booking form, people could still pick it for one visit.</Small> : null}
          <FormError message={error} />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 flex-1 basis-60 text-sm text-muted-foreground" aria-live="polite">
              {missingName.length ? "Give each one a name." : missingRate.length ? `Say who the hourly price is for: ${missingRate.map(nameOf).join(", ")}.` : "Every price is copied from your list. Nothing goes live yet."}
            </p>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" loading={busy} disabled={!picked.length || missingRate.length > 0 || missingName.length > 0} onClick={make}>
                Make {count(picked.length, "draft")}
              </Button>
              {data.canArrange && !drafted.length ? (
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      await again({ companyId, importId: data.id });
                      setEdits({});
                      setExtrasOff([]);
                    })
                  }
                >
                  Sort again
                </Button>
              ) : null}
            </div>
          </div>
        </Box>
      ) : null}
    </>
  );
}

/** One service it found: tick it, and open it to see each price beside the row it came from, or to change its name and kind. */
function Found({ service, edit, editable, extras, onChange }: { service: Service; edit: Edit; editable: boolean; extras: number; onChange: (patch: Edit) => void }) {
  const on = edit.on !== false;
  const name = edit.name ?? service.name;
  const asks = service.method === "hourly_unclear" && !edit.hourly;
  const [open, setOpen] = useState(asks);
  const refs = service.price ? service.price.ref : service.bands.length ? `${service.bands.length} rows` : service.rooms ? `${service.rooms.listed.length} rows` : "";
  return (
    <li className={cn("grid gap-3 py-2.5", HAIR)}>
      <div className="flex items-center gap-3">
        {editable ? <Checkbox checked={on} onCheckedChange={(next) => onChange({ on: next })} aria-label={`Make ${name} a draft`} /> : null}
        <OpenButton aria-expanded={open} onClick={() => setOpen((now) => !now)} className={cn("flex min-h-11 min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg text-left leading-tight", FOCUS)}>
          <span className="min-w-0 flex-1">
            <span className="block font-semibold tracking-[-0.02em] text-strong">{name}</span>
            <span className={cn("block text-sm", asks || service.needsPrice || service.unclear.length ? NEED : "text-muted-foreground")}>{asks ? "Who is the hourly price for?" : service.unclear.length ? `${plainMoney(arrangedPrice(service))}. Look at this` : plainMoney(arrangedPrice(service))}</span>
          </span>
          {service.schedule ? <Tag on>{scheduleLabel(service.schedule)}</Tag> : null}
          <span className="hidden shrink-0 text-sm text-muted-foreground @2xl/main:inline">{refs}</span>
          <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-brand-300 transition-transform motion-reduce:transition-none", open && "rotate-180")} />
        </OpenButton>
      </div>
      {open ? (
        <div className="grid gap-4 rounded-2xl bg-brand-500/[.05] p-4 dark:bg-brand-500/12">
          {service.unclear.map((line) => (
            <p key={line} className="flex items-start gap-2.5 text-[0.95rem] leading-snug text-strong">
              <span aria-hidden className="grid size-5 shrink-0 place-items-center rounded-full bg-[#2b2050] text-xs font-bold text-white dark:bg-white dark:text-[#2b2050]">!</span>
              {line}
            </p>
          ))}
          {service.bands.length ? <Prices label={`${name}, by size`} rows={service.bands.map((band) => ({ label: sizeWords(band), cents: band.amountCents, ref: band.ref }))} /> : null}
          {service.rooms ? <Prices label={`${name}, by rooms`} rows={service.rooms.listed.map((home) => ({ label: `${home.bedrooms} bed${home.bathrooms === null ? "" : `, ${home.bathrooms} bath`}`, cents: home.amountCents, ref: home.ref }))} /> : null}
          {service.summary ? <p className="text-strong">{service.summary}</p> : null}
          {service.discounts.length ? <Small>{service.discounts.map((d) => `${scheduleLabel(d.schedule)}, ${d.percent}% off`).join(". ")}.</Small> : null}
          {service.included.length ? <Small>Included: {service.included.join(", ")}.</Small> : null}
          {service.excluded.length ? <Small>Not included: {service.excluded.join(", ")}.</Small> : null}
          {extras || refs ? <Small>{[extras ? `${count(extras, "extra")} can be added` : "", service.price ? `From ${lower(service.price.ref)}` : ""].filter(Boolean).join(". ")}.</Small> : null}
          {editable ? (
            <div className="grid gap-3 @2xl/main:grid-cols-2">
              <Words label="Its name" value={name} max={80} onChange={(next) => onChange({ name: next })} />
              <label className="grid content-start gap-2">
                <span className="font-semibold tracking-[-0.02em] text-strong">Kind of cleaning</span>
                <Select value={edit.category ?? service.category} onValueChange={(next) => onChange({ category: (next ?? service.category) as Category })} options={CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] }))} />
              </label>
              {service.method === "hourly_unclear" ? (
                <label className="grid content-start gap-2">
                  <span className="font-semibold tracking-[-0.02em] text-strong">The hourly price is</span>
                  <Select value={edit.hourly ?? ""} onValueChange={(next) => onChange({ hourly: (next || undefined) as Hourly | undefined })} options={[{ value: "hourly_per_cleaner", label: "For each cleaner" }, { value: "hourly_per_crew", label: "For the whole crew" }]} placeholder="Pick one" />
                </label>
              ) : null}
            </div>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

const Prices = ({ label, rows }: { label: string; rows: { label: string; cents: number; ref: string }[] }) => (
  <ul aria-label={label}>
    {rows.map((row, i) => (
      <Line key={i} label={<span className="font-normal">{row.label}</span>} detail={row.ref}>
        <span className="font-semibold text-strong tabular-nums">{shortCents(row.cents)}</span>
      </Line>
    ))}
  </ul>
);
