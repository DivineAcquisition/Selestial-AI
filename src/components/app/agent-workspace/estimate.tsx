"use client";

/**
 * Sales's estimate beside the conversation: the opportunity's own booking draft (salesDrafts), the one Sales prices
 * into and the full booking workspace opens. The owner changes the visit type, how often, the service and its size
 * here; the pricing engine prices it on the server as they type (api.sales.price), and the draft autosaves with its
 * revision, so an agent change and a person's change never overwrite each other silently (useDraft). The quote the
 * customer was offered stays apart from the live price until the owner saves a new one.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { SaveIndicator } from "@/components/app/save-indicator";
import { defaultInput, JobInputs } from "@/components/app/services/preview";
import { ArrowUpRight, Check, Sparkles } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { SegmentedControl, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { money } from "@/lib/app/format";
import { workspaceHref } from "@/lib/app/sales-workspace";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { withoutSampleSize } from "../../../../convex/lib/properties/requirements";
import { CadencePicker } from "../sales/cadence-picker";
import { servicesFor } from "../sales/service-section";
import { Lines, NeedsList } from "../sales/summary";
import { useDraft, type SaveState } from "../sales/use-draft";
import { standing, type Standing } from "./estimate-state";

function Saving({ state, onReload }: { state: SaveState; onReload: () => void }) {
  if (state.kind === "conflict")
    return (
      <span className="flex items-center gap-1.5">
        <SaveIndicator state="attention" detail="Sales or another window changed it" />
        <button type="button" onClick={onReload} className="text-xs font-medium text-destructive-foreground underline">
          Load latest
        </button>
      </span>
    );
  if (state.kind === "error") return <SaveIndicator state="attention" detail={state.message} />;
  return <SaveIndicator state={state.kind === "saving" ? "saving" : state.kind === "dirty" ? "unsaved" : "saved"} saved="Draft saved" />;
}

const TONE = { good: "border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15", warn: "border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15", quiet: "border-border bg-card" } as const;

/** The quote against the live price, with the one next step that fits. */
function QuoteCard({ at, canSave, saving, onSave, ask }: { at: Standing; canSave: boolean; saving: boolean; onSave: () => void; ask: (text: string) => void }) {
  const tone = at.state === "changed" ? "warn" : at.state === "matches" || at.state === "accepted" || at.state === "booked" ? "good" : "quiet";
  const save = (cents: number | null) =>
    canSave ? (
      <Button size="sm" className="justify-self-start" loading={saving} onClick={onSave}>
        Save quote{cents !== null ? " at " + money(cents) : ""}
      </Button>
    ) : (
      <p className="text-xs text-muted-foreground">Add the client&apos;s address in the full booking to save a quote.</p>
    );
  return (
    <section aria-label="Quote" className={cn("grid gap-2 rounded-xl border p-4", TONE[tone])} data-standing={at.state}>
      {at.state === "booked" ? (
        <p className="flex items-center gap-2 text-sm font-medium text-strong">
          <Check aria-hidden className="size-4 text-success" />
          {at.booking === "confirmed" ? "Booked and confirmed." : "Booking requested, not yet confirmed."} Changes here do not change the booking.
        </p>
      ) : at.state === "none" ? (
        <>
          <p className="text-sm text-strong">Not quoted yet.</p>
          {save(at.liveCents)}
        </>
      ) : at.state === "accepted" ? (
        <p className="text-sm text-strong">
          The customer accepted the quote at <strong className="tabular-nums">{money(at.quotedCents)}</strong>. Changes here do not change what they accepted.
        </p>
      ) : at.state === "closed" ? (
        <>
          <p className="text-sm text-strong">
            The last quote, at <span className="tabular-nums">{money(at.quotedCents)}</span>, is {at.words.toLowerCase()}.
          </p>
          {save(null)}
        </>
      ) : at.state === "unpriced" ? (
        <p className="text-sm text-strong">
          Quoted <strong className="tabular-nums">{money(at.quotedCents)}</strong>. The draft needs more details before it prices again.
        </p>
      ) : at.state === "matches" ? (
        <>
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <p className="text-sm text-strong">
              Quoted <strong className="font-heading text-lg tracking-tight tabular-nums">{money(at.quotedCents)}</strong>
            </p>
            <span className="text-xs font-medium text-success-foreground">{at.words}</span>
          </div>
          {at.words === "Saved, not sent" ? (
            <Button size="sm" variant="outline" className="justify-self-start" onClick={() => ask("Send the saved quote to the customer.")}>
              <Sparkles aria-hidden />
              Ask Sales to send it
            </Button>
          ) : null}
        </>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-2">
            <div>
              <dt className="text-xs text-muted-foreground">Quoted</dt>
              <dd className="font-heading text-lg tracking-tight text-muted-foreground tabular-nums line-through decoration-1">{money(at.quotedCents)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">With your changes</dt>
              <dd className="font-heading text-lg tracking-tight text-strong tabular-nums">{money(at.liveCents)}</dd>
            </div>
          </dl>
          <p className="text-xs text-muted-foreground">The customer&apos;s quote still shows {money(at.quotedCents)} until a new quote is saved and sent.</p>
          {save(at.liveCents)}
        </>
      )}
    </section>
  );
}

export default function Estimate({ draftId, ask }: { draftId: Id<"salesDrafts">; ask: (text: string) => void }) {
  const { companyId } = useCompany();
  const { data, working, state, update, setBody, flush, reload, revision } = useDraft(companyId, draftId);
  const summary = useQuery(api.sales.price, { companyId, draftId });
  const quoted = useQuery(api.sales.draftQuote, { companyId, draftId });
  const saveQuote = useMutation(api.sales.saveQuoteFromDraft);
  const { busy, error, run } = useRun();
  if (data === undefined || working === null || quoted === undefined) return <Skeleton className="h-72" />;
  if (data === null) return <p className="text-sm text-muted-foreground">This estimate no longer exists.</p>;
  const name = data.customer?.name ?? data.opportunity?.title ?? "Customer";
  const full = workspaceHref(draftId);
  if (working.mode !== "booking")
    return (
      <div className="grid gap-3 text-sm">
        <p className="font-semibold text-strong">{name}</p>
        <p>This is a proposal. Proposals are edited in the full workspace.</p>
        <Button size="sm" variant="outline" className="justify-self-start" render={<Link href={full} />}>
          Open the proposal <ArrowUpRight aria-hidden />
        </Button>
      </div>
    );
  const booking = summary?.mode === "booking" ? summary : null;
  const body = working.body;
  const recurring = working.bookingKind === "recurring";
  const catalog = servicesFor(data.catalog, working.segment);
  const spec = data.catalog.find((s) => s.key === body.service?.key)?.spec ?? null;
  const fromProperty = Boolean(working.propertyId);
  const property = data.properties.find((p) => p._id === working.propertyId);
  const live = booking ? { kind: working.bookingKind, firstCents: booking.firstCents, ongoingCents: booking.ongoingCents } : null;
  const at = standing(quoted.quote, live, quoted.booking);
  // The price check answers after a save; until then the comparison would compare against the previous draft.
  const settled = state.kind === "saved";
  const save = () =>
    void run(async () => {
      await flush();
      await saveQuote({ companyId, draftId, revision: revision() });
    });
  return (
    <div className="grid min-w-0 gap-5">
      <header className="grid gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-lg font-semibold tracking-tight text-strong">{name}</h3>
          <Saving state={state} onReload={reload} />
        </div>
        <p className="text-sm text-muted-foreground">{property ? `${property.address.line1}, ${property.address.city}` : "No address yet"}</p>
      </header>

      {/* Until the change is saved and priced, the comparison is of the previous draft: dimmed, and its actions wait. */}
      <div aria-busy={!settled} className={cn("grid transition-opacity duration-150 motion-reduce:transition-none", !settled && "pointer-events-none opacity-55")}>
        <QuoteCard at={at} canSave={Boolean(working.customerId && working.propertyId)} saving={busy || !settled} onSave={save} ask={ask} />
        {!settled ? (
          <p role="status" className="sr-only">
            Pricing your changes
          </p>
        ) : null}
      </div>
      <FormError message={error} />

      <section aria-label="What is quoted" className="grid gap-4">
        <SegmentedControl
          label="Visit"
          value={working.bookingKind}
          options={[
            { id: "one_time", label: "One-time" },
            { id: "recurring", label: "Recurring" },
          ]}
          onChange={(bookingKind) => update({ bookingKind })}
          density="compact"
        />
        {recurring ? <CadencePicker cadence={body.recurring?.cadence} onChange={(cadence) => setBody((b) => ({ ...b, recurring: { ...b.recurring, cadence } }))} anchorDate={body.schedule?.date} /> : null}
        <div className="grid gap-1.5 text-sm">
          <span className="font-medium text-strong">Service</span>
          <Select
            aria-label="Service"
            value={body.service?.key ?? null}
            onValueChange={(key) => {
              const next = catalog.find((s) => s.key === key);
              if (!next || next.key === body.service?.key) return;
              setBody((b) => ({ ...b, service: { key: next.key, input: b.service?.key === next.key ? b.service.input : fromProperty ? withoutSampleSize(defaultInput(next.spec), next.spec) : defaultInput(next.spec) } }));
            }}
            options={catalog.map((s) => ({ value: s.key, label: s.name }))}
            placeholder="Choose a service"
          />
        </div>
        {spec && body.service ? (
          <JobInputs
            spec={spec}
            input={body.service.input}
            onInput={(input) => setBody((b) => ({ ...b, service: { key: b.service!.key, input: fromProperty ? withoutSampleSize(input, spec) : input } }))}
            fromBooking
            fromProperty={fromProperty}
            compact
          />
        ) : null}
      </section>

      <section aria-label="Live price" className="grid gap-3 rounded-xl white-box p-4">
        <div className="flex items-baseline justify-between gap-2">
          <h4 className="text-sm font-semibold text-strong">Live price</h4>
          <p className="font-heading text-xl tracking-tight text-strong tabular-nums" aria-live="polite">
            {booking?.firstCents != null ? money(booking.firstCents) : booking?.visit?.outcome === "walkthrough" ? "Walkthrough" : "—"}
          </p>
        </div>
        {booking?.first ? <Lines visit={booking.first} title={`First visit · ${booking.first.name}`} /> : null}
        {booking?.visit ? <Lines visit={booking.visit} title={recurring ? `Each visit after · ${booking.visit.name}` : booking.visit.name} /> : null}
        {recurring && booking?.cadence ? <p className="text-xs text-muted-foreground">{booking.cadence}</p> : null}
        {booking ? <NeedsList needs={booking.needs.filter((need) => need.section === "service" || need.section === "customer")} /> : <Skeleton className="h-16" />}
        <p className="text-2xs text-muted-foreground">Prices come from your published services. Time, crew and payment are in the full booking.</p>
      </section>
    </div>
  );
}
