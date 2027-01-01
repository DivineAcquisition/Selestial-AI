"use client";

/**
 * Settings › Business & hours › Coverage: the ZIP codes the company serves, the ones it never serves,
 * and circles around its operating locations. One evaluator decides every address (convex/lib/coverage.ts);
 * this screen edits its inputs and lets the Owner test an address against them before saving.
 *
 * Pasting ZIP codes never changes the list directly: every entry is shown in a review first (valid,
 * already listed, or not a ZIP code), and only the valid new ones are added. Nothing is saved until
 * "Save coverage", which shows what changes.
 */
import { useMutation, useQuery } from "convex/react";
import { useMemo, useState } from "react";

import { AddressField } from "@/components/app/address-field";
import { useCompany } from "@/components/app/company";
import { Field, FormError, messageOf, TextArea, TextInput } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { CheckCircle2, MapPin, Plus, Search, Target, Trash2, TriangleAlert, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { SegmentedControl } from "@/components/ui/selection";
import { StoredNumberField } from "@/components/ui/fields";
import { Skeleton } from "@/components/ui/skeleton";
import { useUnsavedWarning } from "@/components/app/settings/save-bar";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { coverageWords, evaluateCoverage, parseBulkZips, zipsToAdd, type BulkEntry, type Radius } from "../../../../convex/lib/coverage";
import { bookingArea, bookingPostalCode } from "../../../../convex/lib/booking/area";
import { MapPreview } from "./map-preview";

type ListKind = "served" | "excluded";
type Coverage = { serviceAreas: string[]; excludedAreas: string[]; radii: Radius[] };

const sorted = (codes: string[]) => [...new Set(codes)].sort();

function newRadiusId(): string {
  return `area-${Math.random().toString(36).slice(2, 8)}${Date.now().toString(36).slice(-3)}`;
}

/** What saving would change, in words, for the review before save. */
export function coverageChanges(saved: Coverage, draft: Coverage): string[] {
  const out: string[] = [];
  const added = draft.serviceAreas.filter((code) => !saved.serviceAreas.includes(code));
  const removed = saved.serviceAreas.filter((code) => !draft.serviceAreas.includes(code));
  if (added.length) out.push(`Serve ${added.length} more ZIP code${added.length === 1 ? "" : "s"}${added.length <= 6 ? ` (${added.join(", ")})` : ""}`);
  if (removed.length) out.push(`Stop serving ${removed.length} ZIP code${removed.length === 1 ? "" : "s"}${removed.length <= 6 ? ` (${removed.join(", ")})` : ""}`);
  const exAdded = draft.excludedAreas.filter((code) => !saved.excludedAreas.includes(code));
  const exRemoved = saved.excludedAreas.filter((code) => !draft.excludedAreas.includes(code));
  if (exAdded.length) out.push(`Never serve ${exAdded.length} ZIP code${exAdded.length === 1 ? "" : "s"}${exAdded.length <= 6 ? ` (${exAdded.join(", ")})` : ""}`);
  if (exRemoved.length) out.push(`Remove ${exRemoved.length} exclusion${exRemoved.length === 1 ? "" : "s"}`);
  for (const r of draft.radii) {
    const before = saved.radii.find((s) => s.id === r.id);
    if (!before) out.push(`Add ${r.label}: ${r.miles} mi`);
    else if (before.miles !== r.miles || before.lat !== r.lat || before.lng !== r.lng || before.label !== r.label) out.push(`Change ${r.label}: ${r.miles} mi`);
  }
  for (const r of saved.radii) if (!draft.radii.some((d) => d.id === r.id)) out.push(`Remove ${r.label}`);
  return out;
}

/** The ZIP chips of one list, filterable when the list is long. */
function ZipList({ codes, kind, canEdit, onRemove }: { codes: string[]; kind: ListKind; canEdit: boolean; onRemove: (code: string) => void }) {
  const [filter, setFilter] = useState("");
  const shown = filter.trim() ? codes.filter((code) => code.includes(filter.trim().toUpperCase())) : codes;
  if (!codes.length) return null;
  return (
    <div className="grid gap-2">
      {codes.length > 24 ? (
        <label className="relative max-w-xs">
          <span className="sr-only">Find a ZIP code in this list</span>
          <Search aria-hidden className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <TextInput value={filter} onChange={(e) => setFilter(e.target.value)} placeholder={`Find in ${codes.length} ZIP codes`} className="pl-9" inputMode="numeric" />
        </label>
      ) : null}
      <ul className={cn("flex max-h-56 flex-wrap gap-1.5 overflow-y-auto", codes.length > 24 && "rounded-xl border border-border p-2")} aria-label={kind === "served" ? "ZIP codes you serve" : "ZIP codes you never serve"}>
        {shown.map((code) => (
          <li key={code} className={cn("inline-flex items-center gap-1 rounded-full border py-0.5 pr-1 pl-2.5 text-sm tabular-nums", kind === "served" ? "border-border bg-muted text-strong" : "border-destructive/30 bg-destructive/6 text-strong")}>
            {code}
            {canEdit ? (
              <button type="button" onClick={() => onRemove(code)} className="rounded-full p-0.5 text-muted-foreground hover:bg-card hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
                <X aria-hidden className="size-3.5" />
                <span className="sr-only">Remove {code}</span>
              </button>
            ) : null}
          </li>
        ))}
        {shown.length === 0 ? <li className="text-sm text-muted-foreground">No ZIP code in this list matches “{filter}”.</li> : null}
      </ul>
    </div>
  );
}

/** Paste, review, then add. Every entry is shown with what will happen to it. */
function BulkAdd({ existing, other, kind, onAdd }: { existing: string[]; other: string[]; kind: ListKind; onAdd: (codes: string[]) => void }) {
  const [text, setText] = useState("");
  const [review, setReview] = useState<BulkEntry[] | null>(null);
  const toAdd = review ? zipsToAdd(review) : [];
  const conflicts = toAdd.filter((code) => other.includes(code));
  const invalid = review?.filter((e) => e.problem) ?? [];
  const repeated = review?.filter((e) => e.duplicate) ?? [];
  const label = kind === "served" ? "Add ZIP codes you serve" : "Add ZIP codes you never serve";
  if (!review) {
    return (
      <div className="grid gap-2">
        <Field label={label} hint="Paste as many as you like: separated by commas, spaces or new lines. A column copied from a spreadsheet works. You'll review them before anything is added.">
          <TextArea value={text} onChange={(e) => setText(e.target.value)} rows={3} placeholder="78701, 78702, 78703" spellCheck={false} />
        </Field>
        <div>
          <Button type="button" variant="secondary" size="sm" disabled={!text.trim()} onClick={() => setReview(parseBulkZips(text, existing))}>
            Review {text.trim() ? "entries" : ""}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="grid gap-3 rounded-xl border border-border bg-muted/30 p-3" role="region" aria-label="Review pasted ZIP codes">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="inline-flex items-center gap-1 rounded-full bg-success/10 px-2.5 py-0.5 font-medium text-success-foreground">
          <CheckCircle2 aria-hidden className="size-3.5" /> {toAdd.length - conflicts.length} to add
        </span>
        {repeated.length ? <span className="rounded-full bg-muted px-2.5 py-0.5 text-muted-foreground">{repeated.length} already listed or repeated</span> : null}
        {invalid.length ? <span className="rounded-full bg-destructive/10 px-2.5 py-0.5 font-medium text-destructive-foreground">{invalid.length} not ZIP codes</span> : null}
        {conflicts.length ? <span className="rounded-full bg-warning/12 px-2.5 py-0.5 font-medium text-warning-foreground">{conflicts.length} in the other list</span> : null}
      </div>
      {invalid.length ? (
        <div>
          <p className="text-xs font-semibold text-destructive-foreground">These won’t be added. Fix them in the box and review again:</p>
          <ul className="mt-1 flex flex-wrap gap-1.5">
            {invalid.slice(0, 40).map((entry, i) => (
              <li key={`${entry.input}-${i}`} className="rounded-md border border-destructive/30 bg-card px-2 py-0.5 text-xs text-strong" title={entry.problem ?? undefined}>
                {entry.input} <span className="text-muted-foreground">· {entry.problem}</span>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {conflicts.length ? <p className="text-xs text-warning-foreground">{conflicts.join(", ")} {conflicts.length === 1 ? "is" : "are"} already in the {kind === "served" ? "never-serve" : "served"} list and will be skipped. Remove {conflicts.length === 1 ? "it" : "them"} there first.</p> : null}
      {toAdd.length - conflicts.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          Will add: <span className="text-strong tabular-nums">{toAdd.filter((c) => !conflicts.includes(c)).slice(0, 30).join(", ")}</span>
          {toAdd.length - conflicts.length > 30 ? ` and ${toAdd.length - conflicts.length - 30} more` : ""}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          size="sm"
          disabled={toAdd.length - conflicts.length === 0}
          onClick={() => {
            onAdd(toAdd.filter((code) => !conflicts.includes(code)));
            setText(invalid.map((e) => e.input).join(", "));
            setReview(null);
          }}
        >
          <Plus aria-hidden className="size-4" /> Add {toAdd.length - conflicts.length} ZIP code{toAdd.length - conflicts.length === 1 ? "" : "s"}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={() => setReview(null)}>
          Back to edit
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">Added codes are not saved until you choose Save coverage below.</p>
    </div>
  );
}

/** One circle: its name, center and distance, with a map preview. */
function RadiusCard({ radius, canEdit, onChange, onRemove }: { radius: Radius; canEdit: boolean; onChange: (next: Radius) => void; onRemove: () => void }) {
  const [address, setAddress] = useState(radius.address ?? "");
  const [manual, setManual] = useState(false);
  const [coords, setCoords] = useState(`${radius.lat}, ${radius.lng}`);
  const [coordProblem, setCoordProblem] = useState<string | null>(null);
  const located = Number.isFinite(radius.lat) && Number.isFinite(radius.lng) && !(radius.lat === 0 && radius.lng === 0);
  return (
    <li className="grid gap-4 rounded-2xl white-box p-4 @3xl:grid-cols-[1fr_280px]">
      <div className="grid content-start gap-3">
        <div className="flex items-start justify-between gap-2">
          <Field label="Name" className="flex-1">
            <TextInput value={radius.label} disabled={!canEdit} onChange={(e) => onChange({ ...radius, label: e.target.value })} placeholder="Main office" />
          </Field>
          {canEdit ? (
            <Button type="button" size="icon-sm" variant="ghost" onClick={onRemove} aria-label={`Remove ${radius.label || "this circle"}`} className="mt-6">
              <Trash2 aria-hidden className="size-4" />
            </Button>
          ) : null}
        </div>
        {canEdit ? (
          manual ? (
            <Field label="Center (latitude, longitude)" hint="Right-click the spot in Google Maps and copy the numbers it shows." error={coordProblem}>
              <TextInput
                value={coords}
                inputMode="decimal"
                onChange={(e) => {
                  setCoords(e.target.value);
                  const [lat, lng] = e.target.value.split(",").map((part) => Number(part.trim()));
                  if (Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180) {
                    setCoordProblem(null);
                    onChange({ ...radius, lat, lng });
                  } else setCoordProblem("Enter two numbers, like 30.2672, -97.7431.");
                }}
              />
            </Field>
          ) : (
            <AddressField
              label="Center address"
              value={address}
              onChange={setAddress}
              onPick={(picked) => {
                const words = [picked.line1, picked.city, picked.region].filter(Boolean).join(", ");
                setAddress(words);
                if (typeof picked.lat === "number" && typeof picked.lng === "number") onChange({ ...radius, address: words, lat: picked.lat, lng: picked.lng });
              }}
              hint="Pick the address from the suggestions to place the center on the map."
            />
          )
        ) : (
          <p className="text-sm text-muted-foreground">{radius.address ?? `${radius.lat.toFixed(4)}, ${radius.lng.toFixed(4)}`}</p>
        )}
        {canEdit ? (
          <button type="button" className="justify-self-start text-xs font-medium text-brand-600 underline-offset-2 hover:underline" onClick={() => setManual((m) => !m)}>
            {manual ? "Use an address instead" : "Address search not working? Enter coordinates"}
          </button>
        ) : null}
        <Field label={`Distance: ${radius.miles} mi`} hint="Straight-line distance from the center, not driving distance.">
          <div className="flex items-center gap-3">
            <input type="range" min={1} max={60} step={0.5} value={Math.min(60, radius.miles)} disabled={!canEdit} onChange={(e) => onChange({ ...radius, miles: Number(e.target.value) })} className="flex-1 accent-brand-500" aria-label="Distance in miles" />
            <StoredNumberField min={0.5} max={150} step={0.5} precision={1} suffix="mi" number={radius.miles} disabled={!canEdit} onNumber={(miles) => (miles !== null ? onChange({ ...radius, miles }) : undefined)} className="w-32" aria-label="Distance in miles, typed" />
          </div>
        </Field>
      </div>
      {located ? (
        <MapPreview lat={radius.lat} lng={radius.lng} miles={radius.miles} label={radius.label || "Center"} />
      ) : (
        <div className="grid min-h-48 place-content-center rounded-xl border border-dashed border-border p-4 text-center text-sm text-muted-foreground">
          <MapPin aria-hidden className="mx-auto mb-1 size-5" />
          Choose a center to see the area.
        </div>
      )}
    </li>
  );
}

/** Try an address against the draft, before saving. */
function Tester({ draft }: { draft: Coverage }) {
  const [address, setAddress] = useState({ line1: "", postalCode: "", lat: undefined as number | undefined, lng: undefined as number | undefined });
  const result = address.postalCode.trim() || address.lat !== undefined ? evaluateCoverage(draft, address) : null;
  // The same rule the public form uses, so the answer here is the one a customer gets.
  const online = result ? bookingArea(draft, address) : null;
  const tone = !result ? "" : result.state === "in" || result.state === "anywhere" ? "border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15" : result.state === "out" ? "border-destructive/30 bg-destructive/6" : "border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15";
  return (
    <div className="grid gap-3">
      <div className="grid gap-3 @lg:grid-cols-[1fr_140px]">
        <AddressField label="Try an address" value={address.line1} onChange={(line1) => setAddress({ ...address, line1, lat: undefined, lng: undefined })} onPick={(p) => setAddress({ line1: p.line1, postalCode: p.postalCode, lat: p.lat, lng: p.lng })} hint="Pick a suggestion to test circles; a ZIP alone tests your ZIP lists." />
        <Field label="ZIP code">
          <TextInput value={address.postalCode} inputMode="numeric" onChange={(e) => setAddress({ ...address, postalCode: e.target.value })} />
        </Field>
      </div>
      {result ? (
        <div role="status" className={cn("grid gap-1 rounded-xl border px-3 py-2 text-sm text-strong", tone)}>
          <p>
            <span className="font-semibold">Online booking: </span>
            {online === true ? "can book." : online === false ? (bookingPostalCode(address.postalCode) ? "stopped at the ZIP code." : "enter a 5-digit ZIP code.") : "needs the full address before it can be booked."}
          </p>
          <p>
            <span className="font-semibold">Your team: {result.state === "in" || result.state === "anywhere" ? "served. " : result.state === "out" ? "not served. " : "can't tell yet. "}</span>
            {coverageWords(result)}
          </p>
        </div>
      ) : null}
    </div>
  );
}

export function CoverageSection() {
  const { companyId } = useCompany();
  const saved = useQuery(api.coverage.view, { companyId });
  const saveCoverage = useMutation(api.coverage.save);
  const [draft, setDraft] = useState<(Coverage & { revision: number }) | null>(null);
  const [kind, setKind] = useState<ListKind>("served");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const current: Coverage | null = draft ?? (saved ? { serviceAreas: saved.serviceAreas, excludedAreas: saved.excludedAreas, radii: saved.radii } : null);
  const changes = useMemo(() => (saved && draft ? coverageChanges(saved, draft) : []), [saved, draft]);
  const leave = useUnsavedWarning(Boolean(saved?.canEdit && changes.length), undefined, "the coverage changes");
  if (saved === undefined || !current) return <Skeleton className="h-72 rounded-2xl" />;
  const canEdit = saved.canEdit;
  const stale = Boolean(draft && draft.revision !== saved.revision);
  const edit = (change: (c: Coverage) => Coverage) => {
    setNotice(null);
    setDraft((d) => ({ ...change(d ?? current), revision: d?.revision ?? saved.revision }));
  };
  const badCircle = current.radii.find((r) => !r.label.trim() || !(r.miles >= 0.5 && r.miles <= 150) || (r.lat === 0 && r.lng === 0));
  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setError(null);
    try {
      const result = await saveCoverage({ companyId, expectedRevision: draft.revision, serviceAreas: draft.serviceAreas, excludedAreas: draft.excludedAreas, radii: draft.radii });
      setDraft(null);
      setNotice(result.changed ? "Coverage saved. New bookings and moves use it now; visits already booked are unchanged." : "Nothing had changed.");
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setSaving(false);
    }
  };
  const nothing = current.serviceAreas.length === 0 && current.radii.length === 0;

  return (
    <Panel title="Service coverage">
      <div className="grid gap-5">
        <div className="rounded-xl border border-border bg-muted/30 p-3 text-sm text-muted-foreground">
          {nothing ? (
            <p>
              <span className="font-medium text-strong">You accept every address.</span> Add ZIP codes, a distance around your location, or both, to limit new bookings.
            </p>
          ) : (
            <p>
              <span className="font-medium text-strong">Online booking: </span>
              {current.serviceAreas.length ? "only the ZIP codes on your list can book, even when another ZIP code is inside one of your circles." : "an address inside one of your circles can book, once it is found on the map."} <span className="font-medium text-strong">Bookings your team makes: </span>
              an address is served when its ZIP code is on your list or it is inside a circle, and an Owner or Manager can approve one outside. A ZIP code on your never-serve list is refused everywhere.
            </p>
          )}
        </div>

        <section aria-labelledby="zip-heading" className="grid gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="zip-heading" className="font-heading text-sm text-strong">
              ZIP codes
            </h3>
            <SegmentedControl
              label="Which list"
              hideLabel
              density="compact"
              value={kind}
              onChange={setKind}
              options={[
                { id: "served", label: `Served (${current.serviceAreas.length})` },
                { id: "excluded", label: `Never serve (${current.excludedAreas.length})` },
              ]}
            />
          </div>
          {kind === "served" ? (
            <ZipList codes={current.serviceAreas} kind="served" canEdit={canEdit} onRemove={(code) => edit((c) => ({ ...c, serviceAreas: c.serviceAreas.filter((x) => x !== code) }))} />
          ) : (
            <ZipList codes={current.excludedAreas} kind="excluded" canEdit={canEdit} onRemove={(code) => edit((c) => ({ ...c, excludedAreas: c.excludedAreas.filter((x) => x !== code) }))} />
          )}
          {kind === "served" && current.serviceAreas.length === 0 ? <p className="text-sm text-muted-foreground">No ZIP codes listed.</p> : null}
          {kind === "excluded" && current.excludedAreas.length === 0 ? <p className="text-sm text-muted-foreground">No exclusions. Use this for a ZIP code inside your circle that you don’t serve.</p> : null}
          {canEdit ? (
            <BulkAdd
              key={kind}
              kind={kind}
              existing={kind === "served" ? current.serviceAreas : current.excludedAreas}
              other={kind === "served" ? current.excludedAreas : current.serviceAreas}
              onAdd={(codes) => edit((c) => (kind === "served" ? { ...c, serviceAreas: sorted([...c.serviceAreas, ...codes]) } : { ...c, excludedAreas: sorted([...c.excludedAreas, ...codes]) }))}
            />
          ) : null}
          {canEdit && kind === "served" && current.serviceAreas.length > 0 ? (
            <div>
              <Button type="button" size="sm" variant="ghost" onClick={() => edit((c) => ({ ...c, serviceAreas: [] }))}>
                Clear all served ZIP codes
              </Button>
            </div>
          ) : null}
        </section>

        <section aria-labelledby="radius-heading" className="grid gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="radius-heading" className="font-heading text-sm text-strong">
              Distance from your locations
            </h3>
            {canEdit && current.radii.length < saved.limits.radii ? (
              <Button type="button" size="sm" variant="outline" onClick={() => edit((c) => ({ ...c, radii: [...c.radii, { id: newRadiusId(), label: c.radii.length ? `Location ${c.radii.length + 1}` : "Main office", lat: 0, lng: 0, miles: 15 }] }))}>
                <Target aria-hidden className="size-4" /> Add a location
              </Button>
            ) : null}
          </div>
          {current.radii.length === 0 ? <p className="text-sm text-muted-foreground">No circles. Add your office or a team base and how far you travel from it.</p> : null}
          <ul className="grid gap-3">
            {current.radii.map((radius) => (
              <RadiusCard key={radius.id} radius={radius} canEdit={canEdit} onChange={(next) => edit((c) => ({ ...c, radii: c.radii.map((r) => (r.id === radius.id ? next : r)) }))} onRemove={() => edit((c) => ({ ...c, radii: c.radii.filter((r) => r.id !== radius.id) }))} />
            ))}
          </ul>
        </section>

        <section aria-labelledby="test-heading" className="grid gap-2 border-t border-border pt-4">
          <h3 id="test-heading" className="font-heading text-sm text-strong">
            Check an address
          </h3>
          <Tester draft={current} />
        </section>

        {draft && (changes.length || stale) ? (
          <div className="grid gap-2 rounded-xl border border-brand-500/30 bg-brand-500/6 p-3" role="region" aria-label="Coverage changes to save">
            <p className="text-sm font-semibold text-strong">Review before saving</p>
            <ul className="grid gap-0.5 text-sm text-strong">
              {changes.map((line) => (
                <li key={line}>• {line}</li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">Applies to new bookings and moves. Visits already booked keep their address and are not cancelled.</p>
            {stale ? (
              <p className="flex items-start gap-1.5 text-sm text-destructive-foreground">
                <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" /> Coverage was saved somewhere else after you started. Discard to load the latest.
              </p>
            ) : null}
            {badCircle ? <p className="text-sm text-destructive-foreground">{badCircle.label.trim() ? `“${badCircle.label}” needs a center on the map and a distance from 0.5 to 150 miles.` : "Give each circle a name."}</p> : null}
            <FormError message={error} />
            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={() => void save()} loading={saving} disabled={stale || Boolean(badCircle) || changes.length === 0}>
                Save coverage
              </Button>
              <Button type="button" variant="ghost" onClick={() => setDraft(null)} disabled={saving}>
                Discard changes
              </Button>
              <span role="status" aria-live="polite" className="self-center text-xs text-muted-foreground">
                {saving ? "Saving…" : error ? "Not saved. Your changes are still here." : "You have unsaved changes."}
              </span>
            </div>
          </div>
        ) : null}
        {notice ? (
          <p role="status" className="text-sm text-success-foreground">
            {notice}
          </p>
        ) : null}
        {leave}
      </div>
    </Panel>
  );
}

