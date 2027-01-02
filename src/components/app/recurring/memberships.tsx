"use client";

/** What the company offers as a membership: write it, offer it, and see who has it before changing anything. */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { EmptyState } from "@/components/app/agentic/empty";
import { StatusPill } from "@/components/app/agentic/status";
import { Box, DIVIDE, Figure, MoreMenu, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { Plus } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { CADENCE_LABELS } from "@/lib/app/clients";
import { calendarDate, usd } from "@/lib/app/finance";
import { many } from "@/lib/app/recurring";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { Spec } from "../../../../convex/lib/services/spec";
import { RecurringPage } from "./frame";

type Offers = FunctionReturnType<typeof api.memberships.offers>;
type Offer = Offers["offers"][number];
type Terms = Offer["terms"];

export function RecurringMemberships() {
  const { role } = useCompany();
  const [writing, setWriting] = useState<Offer | "new" | null>(null);
  return (
    <RecurringPage
      tab="memberships"
      title="Memberships you offer"
      actions={
        role === "owner" ? (
          <Button variant="primary" onClick={() => setWriting("new")}>
            <Plus aria-hidden /> New membership
          </Button>
        ) : null
      }
    >
      {() => <Body writing={writing} onWrite={setWriting} />}
    </RecurringPage>
  );
}

const keeps = (terms: Terms) => (terms.rolloverMonths ? `Unused visits keep for ${many(terms.rolloverMonths, "more month")}` : "Unused visits end with the month");

function Body({ writing, onWrite }: { writing: Offer | "new" | null; onWrite: (offer: Offer | "new" | null) => void }) {
  const { companyId } = useCompany();
  const data = useQuery(api.memberships.offers, { companyId });
  const publish = useMutation(api.memberships.publishOffer);
  const archive = useMutation(api.memberships.archiveOffer);
  const { busy, error, run } = useRun();
  const [sure, setSure] = useState<Offer | null>(null);
  if (!data) return <Skeleton className="h-72 rounded-3xl" />;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {data.enrolling || !data.offers.length ? null : <Small>You can write memberships now. Nobody can join until the Owner switches them on in Settings.</Small>}
      {data.offers.length === 0 ? <EmptyState title="Offer a monthly membership" detail="One fee a month with a set number of visits. The service needs a monthly package price in Services." /> : null}
      <ul className="grid grid-cols-[minmax(0,1fr)] gap-3.5 @3xl/main:grid-cols-2 @6xl/main:grid-cols-3">
        {data.offers.map((offer) => {
          const changed = offer.published !== null && JSON.stringify(offer.published) !== JSON.stringify(offer.terms);
          return (
            <li key={offer.id}>
              <Box label={offer.terms.name} className="grid h-full content-start gap-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <h2 className="truncate text-lg font-semibold tracking-[-0.03em] text-strong">{offer.terms.name}</h2>
                    <Small>{offer.service}</Small>
                  </div>
                  <StatusPill tone={offer.status === "published" ? "done" : "neutral"} label={offer.status === "published" ? `Offered, version ${offer.version}` : offer.status === "draft" ? "Draft" : "Put away"} />
                </div>
                <div>
                  <Figure>{usd(offer.terms.monthlyCents)}</Figure>
                  <Small>
                    a month, {many(offer.terms.visits, "visit")}
                    {offer.terms.cadence ? `, ${CADENCE_LABELS[offer.terms.cadence].toLowerCase()}` : ""}
                  </Small>
                </div>
                <dl className={DIVIDE}>
                  {[
                    ["Extra visits", offer.terms.extraVisitDiscountBps ? `${offer.terms.extraVisitDiscountBps / 100}% off` : "At the usual price"],
                    ["Unused", keeps(offer.terms)],
                    ["Shortest time", offer.terms.minimumMonths ? many(offer.terms.minimumMonths, "month") : "None"],
                    ["Members", `${offer.members}${offer.onOlder ? `, ${offer.onOlder} on an earlier version` : ""}`],
                    ...(offer.monthlyCents !== null ? [["Brings in", `${usd(offer.monthlyCents)} a month`]] : []),
                  ].map(([label, value]) => (
                    <div key={label} className="flex justify-between gap-3 py-2 text-sm">
                      <dt className="text-muted-foreground">{label}</dt>
                      <dd className="text-right font-medium text-strong">{value}</dd>
                    </div>
                  ))}
                </dl>
                {data.canChange ? (
                  <div className="flex flex-wrap items-center gap-2">
                    {offer.status === "draft" || changed ? (
                      <Button size="sm" variant="primary" className="pointer-coarse:h-11" onClick={() => setSure(offer)}>
                        {offer.status === "draft" ? "Offer it" : "Offer the changes"}
                      </Button>
                    ) : null}
                    {offer.status !== "archived" ? (
                      <Button size="sm" variant="outline" className="pointer-coarse:h-11" onClick={() => onWrite(offer)}>
                        Change
                      </Button>
                    ) : null}
                    <span className="ml-auto">
                      <MoreMenu label={`More for ${offer.terms.name}`} actions={[{ label: offer.status === "archived" ? "Bring it back" : "Put it away", onSelect: () => void run(() => archive({ companyId, offerId: offer.id, archived: offer.status !== "archived" })) }]} />
                    </span>
                  </div>
                ) : null}
                {offer.history.length > 1 ? <Small>Earlier versions: {offer.history.slice(1).map((row) => `${row.version} (${calendarDate(new Date(row.at).toISOString().slice(0, 10))})`).join(", ")}</Small> : null}
              </Box>
            </li>
          );
        })}
      </ul>
      {sure ? null : <FormError message={error} />}
      <Modal open={sure !== null} onClose={() => setSure(null)} title={sure ? `Offer ${sure.terms.name}` : ""}>
        {sure ? (
          <div className="grid gap-4">
            <p className="text-sm leading-relaxed text-muted-foreground">
              New members pay {usd(sure.terms.monthlyCents)} a month for {many(sure.terms.visits, "visit")}. {sure.members ? `The ${many(sure.members, "client")} who ${sure.members === 1 ? "has" : "have"} it ${sure.members === 1 ? "keeps" : "keep"} what ${sure.members === 1 ? "they" : "they"} agreed to until they agree to this.` : "Nobody has it yet."}
            </p>
            <FormError message={error} />
            <div className="flex gap-2">
              <Button
                variant="primary"
                loading={busy}
                onClick={() =>
                  void run(async () => {
                    await publish({ companyId, offerId: sure.id, expectedRevision: sure.revision });
                    setSure(null);
                  })
                }
              >
                Offer it
              </Button>
              <Button variant="ghost" onClick={() => setSure(null)}>
                Cancel
              </Button>
            </div>
          </div>
        ) : null}
      </Modal>
      <Modal open={writing !== null} onClose={() => onWrite(null)} title={writing === "new" ? "New membership" : "Change the membership"} fade={false}>
        {writing ? <Write offer={writing === "new" ? null : writing} onDone={() => onWrite(null)} /> : null}
      </Modal>
    </div>
  );
}

const number = (value: string, otherwise = 0) => (Number.isFinite(Number(value)) ? Math.round(Number(value)) : otherwise);

function Write({ offer, onDone }: { offer: Offer | null; onDone: () => void }) {
  const { companyId } = useCompany();
  const studio = useQuery(api.services.studio, { companyId });
  const save = useMutation(api.memberships.saveOffer);
  const { busy, error, run } = useRun();
  const packages = (studio?.services ?? []).filter((service) => service.live && (service.live.spec as Spec).pricing.method === "recurring_package");
  const [form, setForm] = useState(() => ({ serviceId: (offer?.terms.serviceId ?? "") as string, name: offer?.terms.name ?? "", summary: offer?.terms.summary ?? "", visits: String(offer?.terms.visits ?? 2), extra: String((offer?.terms.extraVisitDiscountBps ?? 0) / 100), rollover: String(offer?.terms.rolloverMonths ?? 0), most: String(offer?.terms.mostHeld ?? 0), minimum: String(offer?.terms.minimumMonths ?? 0), cancellation: offer?.terms.cancellation ?? "" }));
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => setForm((before) => ({ ...before, [key]: event.target.value }));
  const picked = packages.find((service) => service.id === form.serviceId);
  const pricing = picked ? (picked.live!.spec as Spec).pricing : null;
  const sold = pricing?.method === "recurring_package" && pricing.basis === "schedule" ? pricing : null;
  if (studio && !packages.length) return <Small>A membership needs a service priced as a monthly package. Make one in Services first, then come back.</Small>;
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await save({
            companyId,
            ...(offer ? { offerId: offer.id, expectedRevision: offer.revision } : {}),
            terms: { name: form.name, summary: form.summary, serviceId: form.serviceId as Id<"services">, alsoServiceIds: offer?.terms.alsoServiceIds ?? [], cadence: sold!.schedule, monthlyCents: sold!.monthlyCents, visits: number(form.visits), extraVisitDiscountBps: Math.round(Number(form.extra) * 100) || 0, firstClean: offer?.terms.firstClean ?? null, propertyKinds: offer?.terms.propertyKinds ?? [], rolloverMonths: number(form.rollover), mostHeld: number(form.most), minimumMonths: number(form.minimum), cancellation: form.cancellation, atEnd: "expire" },
          });
          onDone();
        });
      }}
    >
      <Field label="Service" hint={sold ? `${usd(sold.monthlyCents)} a month, ${CADENCE_LABELS[sold.schedule].toLowerCase()}, from Services.` : picked ? "This package has no set schedule, so its visits can't be booked ahead. Choose another." : "Only services priced as a monthly package."}>
        <Select value={form.serviceId} onValueChange={(next) => setForm((before) => ({ ...before, serviceId: next ?? "" }))} options={packages.map((service) => ({ value: service.id as string, label: service.name }))} placeholder={studio ? "Choose a service" : "Loading…"} required />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name">
          <TextInput value={form.name} onChange={set("name")} maxLength={80} required />
        </Field>
        <Field label="Visits a month">
          <TextInput type="number" inputMode="numeric" min={1} max={31} value={form.visits} onChange={set("visits")} required />
        </Field>
        <Field label="Off extra visits, %">
          <TextInput type="number" inputMode="decimal" min={0} max={100} step="0.5" value={form.extra} onChange={set("extra")} />
        </Field>
        <Field label="Keep unused visits, months" hint="0: they end with the month.">
          <TextInput type="number" inputMode="numeric" min={0} max={12} value={form.rollover} onChange={set("rollover")} />
        </Field>
        <Field label="Most they can hold" hint="0: no limit.">
          <TextInput type="number" inputMode="numeric" min={0} max={60} value={form.most} onChange={set("most")} />
        </Field>
        <Field label="Shortest time, months">
          <TextInput type="number" inputMode="numeric" min={0} max={36} value={form.minimum} onChange={set("minimum")} />
        </Field>
      </div>
      <Field label="What it is (optional)">
        <TextArea rows={2} value={form.summary} onChange={set("summary")} maxLength={400} />
      </Field>
      <Field label="How a client ends it" hint="They read these words.">
        <TextArea rows={2} value={form.cancellation} onChange={set("cancellation")} maxLength={400} required />
      </Field>
      <FormError message={error} />
      <div className="flex gap-2">
        <Button type="submit" variant="primary" loading={busy} disabled={!sold || !form.name.trim()}>
          Save
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
