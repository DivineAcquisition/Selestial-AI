"use client";

/**
 * The property's details for this booking, by kind of property. What the property already has is shown
 * and reused; a change is for this visit unless the person saves it to the property. Only the fields the
 * price or the schedule depends on block the booking (lib/properties/requirements.ts); the rest are
 * suggestions for the crew.
 */
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { FormError, messageOf } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { DETAIL_LABELS, requiredDetails, helpfulDetails, segmentOfKind, withoutSampleSize, type DetailKey, type PropertyDetails } from "../../../../convex/lib/properties/requirements";
import type { DraftBody } from "../../../../convex/lib/sales/draft";
import { fieldClass } from "./kit";
import type { Working } from "./use-draft";

type Summary = FunctionReturnType<typeof api.sales.price>;
type Booking = Extract<Summary, { mode: "booking" }>;

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const NUMBER_LIMITS: Partial<Record<DetailKey, { max: number; step: number }>> = {
  bedrooms: { max: 50, step: 1 },
  bathrooms: { max: 50, step: 0.5 },
  halfBaths: { max: 50, step: 1 },
  squareFeet: { max: 10_000_000, step: 50 },
  floors: { max: 200, step: 1 },
  beds: { max: 100, step: 1 },
  maxGuests: { max: 200, step: 1 },
  occupants: { max: 100_000, step: 1 },
};

const present = (value: unknown) => value !== undefined && value !== null && value !== "" && !(Array.isArray(value) && value.length === 0);

function Badge({ tone, children }: { tone: "need" | "visit" | "file"; children: React.ReactNode }) {
  return (
    <span className={cn("rounded-full px-1.5 py-px text-[11px] font-medium", tone === "need" ? "bg-destructive/10 text-destructive-foreground" : tone === "visit" ? "bg-brand-500/10 text-brand-700 dark:text-brand-300" : "bg-muted text-muted-foreground")}>{children}</span>
  );
}

function Input({ field, value, onValue }: { field: DetailKey; value: unknown; onValue: (value: unknown) => void }) {
  const id = `detail-${field}`;
  if (NUMBER_LIMITS[field]) {
    const limit = NUMBER_LIMITS[field]!;
    return (
      <input
        id={id}
        type="number"
        inputMode="decimal"
        min={0}
        max={limit.max}
        step={limit.step}
        className={fieldClass("tabular-nums")}
        value={typeof value === "number" ? value : ""}
        onChange={(e) => onValue(e.target.value === "" ? undefined : Number(e.target.value))}
      />
    );
  }
  if (field === "checkoutTime" || field === "checkinTime") return <input id={id} type="time" className={fieldClass()} value={typeof value === "string" ? value : ""} onChange={(e) => onValue(e.target.value || undefined)} />;
  if (field === "serviceWindow") {
    const window = (value as PropertyDetails["serviceWindow"]) ?? { from: "", to: "" };
    return (
      <div className="flex items-center gap-2">
        <input id={id} aria-label="From" type="time" className={fieldClass()} value={window.from} onChange={(e) => onValue({ ...window, from: e.target.value })} />
        <span className="text-xs text-muted-foreground">to</span>
        <input aria-label="To" type="time" className={fieldClass()} value={window.to} onChange={(e) => onValue({ ...window, to: e.target.value })} />
      </div>
    );
  }
  if (field === "laundry") {
    return (
      <select id={id} className={fieldClass()} value={typeof value === "string" ? value : ""} onChange={(e) => onValue(e.target.value || undefined)}>
        <option value="">Not known</option>
        <option value="on_site">Washer and dryer on site</option>
        <option value="off_site">Taken off site</option>
        <option value="none">No laundry</option>
      </select>
    );
  }
  if (field === "serviceDays") {
    const days = (value as number[] | undefined) ?? [];
    return (
      <div className="flex flex-wrap gap-1" role="group" aria-label={DETAIL_LABELS.serviceDays}>
        {DAYS.map((word, day) => {
          const on = days.includes(day);
          return (
            <button key={word} type="button" aria-pressed={on} onClick={() => onValue(on ? days.filter((d) => d !== day) : [...days, day].sort())} className={cn("min-h-8 rounded-lg border px-2 text-xs", on ? "border-brand-500 bg-brand-500/8 font-medium text-strong" : "border-border text-muted-foreground")}>
              {word}
            </button>
          );
        })}
      </div>
    );
  }
  return <input id={id} className={fieldClass()} value={typeof value === "string" ? value : ""} onChange={(e) => onValue(e.target.value || undefined)} maxLength={200} />;
}

export function PlaceDetails({ companyId, draftId, working, setBody, booking }: { companyId: Id<"companies">; draftId: Id<"salesDrafts">; working: Working; setBody: (change: (body: DraftBody) => DraftBody) => void; booking: Booking | null }) {
  const save = useMutation(api.sales.savePropertyDetails);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const details = booking?.details;
  if (!working.propertyId || !details) return null;
  const segment = segmentOfKind(details.kind);
  const required = requiredDetails(segment, null);
  // The server says when size is needed too (a service priced by size); show it as required then.
  const needed = new Set<DetailKey>([...required, ...(details.missing as DetailKey[])]);
  const helpful = helpfulDetails(segment, null).filter((key) => !needed.has(key));
  const fields: DetailKey[] = [...needed, ...helpful];
  const forThisProperty = working.body.visitPropertyId === working.propertyId;
  const visit: PropertyDetails = forThisProperty ? (working.body.visitDetails ?? {}) : {};
  const saved = details.saved as PropertyDetails;
  const changed = (Object.keys(visit) as DetailKey[]).filter((key) => present(visit[key]) && JSON.stringify(visit[key]) !== JSON.stringify(saved[key]));
  const setValue = (key: DetailKey, value: unknown) =>
    setBody((b) => {
      const current: PropertyDetails = b.visitPropertyId === working.propertyId ? { ...(b.visitDetails ?? {}) } : {};
      if (present(value) && JSON.stringify(value) !== JSON.stringify(saved[key])) (current as Record<string, unknown>)[key] = value;
      else delete current[key];
      return { ...b, visitDetails: current, visitPropertyId: working.propertyId ?? undefined };
    });
  const saveToProperty = async () => {
    setSaving(true);
    setError(null);
    try {
      const given = Object.fromEntries(changed.map((key) => [key, visit[key]])) as PropertyDetails;
      await save({ companyId, draftId, details: given });
      setBody((b) => {
        const rest = { ...(b.visitDetails ?? {}) };
        for (const key of changed) delete rest[key];
        return { ...b, visitDetails: rest };
      });
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setSaving(false);
    }
  };
  const missingNow = [...needed].filter((key) => !present(visit[key] ?? saved[key]));
  const words = segment === "residential" ? "Home details" : segment === "str" ? "Rental details" : "Site details";

  return (
    <fieldset className="grid gap-3 rounded-xl border border-border p-3">
      <legend className="px-1 text-sm font-medium text-strong">{words}</legend>
      <p className="-mt-1 text-xs text-muted-foreground">
        {missingNow.length ? `Needed for the price and schedule: ${missingNow.map((key) => DETAIL_LABELS[key].toLowerCase()).join(", ")}.` : "Everything the price and schedule need is known."} Saved details are reused next time; a change here is for this visit unless you save it.
      </p>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {fields.map((key) => {
          const own = present(visit[key]);
          const onFile = present(saved[key]);
          const required_ = needed.has(key);
          return (
            <div key={key} className={cn("grid content-start gap-1 text-sm", key === "serviceWindow" || key === "serviceDays" ? "sm:col-span-2" : "")}>
              <label htmlFor={`detail-${key}`} className="flex flex-wrap items-center gap-1.5 font-medium text-strong">
                {DETAIL_LABELS[key]}
                {required_ && !own && !onFile ? <Badge tone="need">Needed</Badge> : own ? <Badge tone="visit">This visit</Badge> : onFile ? <Badge tone="file">On file</Badge> : null}
              </label>
              <Input field={key} value={own ? visit[key] : saved[key]} onValue={(value) => setValue(key, value)} />
            </div>
          );
        })}
      </div>
      {changed.length ? (
        <div className="flex flex-wrap items-center gap-2 rounded-lg bg-brand-500/6 px-3 py-2 text-xs text-strong">
          <span>
            {changed.length} change{changed.length === 1 ? "" : "s"} for this visit only: {changed.map((key) => DETAIL_LABELS[key].toLowerCase()).join(", ")}.
          </span>
          <Button type="button" size="sm" variant="outline" loading={saving} onClick={() => void saveToProperty()}>
            Save to the property
          </Button>
        </div>
      ) : null}
      <FormError message={error} />
    </fieldset>
  );
}

/**
 * When an address is chosen, the property's details give the size answers: a value carried over from the
 * service's sample (or another address) is taken out so it cannot outrank the property.
 */
export function bodyForProperty(body: DraftBody, catalog: { key: string; spec: Parameters<typeof withoutSampleSize>[1] }[]): DraftBody {
  const strip = (choice: DraftBody["service"]) => (choice ? { ...choice, input: withoutSampleSize(choice.input, catalog.find((s) => s.key === choice.key)?.spec ?? null) } : choice);
  return { ...body, service: strip(body.service), ...(body.firstVisit ? { firstVisit: { ...body.firstVisit, service: strip(body.firstVisit.service) } } : {}) };
}
