"use client";

/**
 * A new plan in four steps, with what it comes to beside them. Each step is saved, so it can be left and come back to. The price
 * is Services' own, and what starts is exactly what the last step showed (convex/recurringEnroll.ts).
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { Box, DIVIDE, Figure, H2, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { defaultInput, JobInputs } from "@/components/app/services/preview";
import { AlertTriangle, Check } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { RadioGroup, SearchableSelect, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { CADENCE_LABELS, NEW_CLIENT_PATH } from "@/lib/app/clients";
import { calendarDate, todayKey, usd } from "@/lib/app/finance";
import { dayWords, many, NEW_PLAN_PATH, planHref, RECURRING_PATH } from "@/lib/app/recurring";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { QuoteInput } from "../../../../convex/lib/services/engine";
import type { Spec } from "../../../../convex/lib/services/spec";
import { RecurringPage, textLink } from "./frame";

const STEPS = ["Client and service", "Schedule", "Billing", "Check and start"] as const;
type Form = { customerId: string; propertyId: string; serviceId: string; quoteInput: QuoteInput; cadence: string; startsOn: string; startTime: string; window: string; cleanerId: string; scopeNote: string; collect: string; offerVersionId: string; agreementId: string };
const BLANK: Form = { customerId: "", propertyId: "", serviceId: "", quoteInput: {}, cadence: "every_14_days", startsOn: "", startTime: "09:00", window: "60", cleanerId: "", scopeNote: "", collect: "", offerVersionId: "", agreementId: "" };

export function NewPlan() {
  return (
    <RecurringPage tab={null} title="Start a repeating plan" actions={<span />}>
      {(access) => (access.can.create ? <Draft /> : <Small>New plans are switched off, or are an Owner&rsquo;s or a Manager&rsquo;s to start.</Small>)}
    </RecurringPage>
  );
}

function Draft() {
  const { companyId } = useCompany();
  const wanted = useSearchParams().get("draft");
  const draftId = wanted && /^[a-z0-9]{20,64}$/i.test(wanted) ? (wanted as Id<"recurringDrafts">) : null;
  const saved = useQuery(api.recurringEnroll.get, draftId ? { companyId, draftId } : "skip");
  const open = useQuery(api.recurringEnroll.open, draftId ? "skip" : { companyId });
  if (draftId && saved === undefined) return <Skeleton className="h-96 rounded-3xl" />;
  return (
    <>
      {open?.length ? (
        <Small>
          Started before:{" "}
          {open.slice(0, 3).map((row, i) => (
            <span key={row.id}>
              {i ? ", " : ""}
              <Link href={`${NEW_PLAN_PATH}?draft=${row.id}`} className={textLink}>
                {row.client ?? "no client yet"}
              </Link>
            </span>
          ))}
        </Small>
      ) : null}
      <Steps key={draftId ?? "new"} draftId={draftId} first={saved ?? null} />
    </>
  );
}

type Saved = NonNullable<ReturnType<typeof useQuery<typeof api.recurringEnroll.get>>>;

function Steps({ draftId, first }: { draftId: Id<"recurringDrafts"> | null; first: Saved | null }) {
  const { companyId, timezone } = useCompany();
  const router = useRouter();
  const d = first?.draft;
  const [form, setForm] = useState<Form>(() => (d ? { ...BLANK, customerId: d.customerId ?? "", propertyId: d.propertyId ?? "", serviceId: d.serviceId ?? "", quoteInput: (d.quoteInput ?? {}) as QuoteInput, cadence: d.cadence ?? BLANK.cadence, startsOn: d.startsOn ?? "", startTime: d.startTime ?? BLANK.startTime, window: String(d.arrivalWindowMinutes ?? 60), cleanerId: d.preferredCleanerIds?.[0] ?? "", scopeNote: d.scopeNote ?? "", collect: d.collect ?? "", offerVersionId: d.offerVersionId ?? "", agreementId: d.agreementId ?? "" } : BLANK));
  const [step, setStep] = useState(d?.step ?? 1);
  const [id, setId] = useState(draftId);
  const [revision, setRevision] = useState(d?.revision ?? 0);
  const save = useMutation(api.recurringEnroll.save);
  const review = useMutation(api.recurringEnroll.review);
  const start = useMutation(api.recurringEnroll.start);
  const { busy, error, run } = useRun();
  const live = useStableQuery(api.recurringEnroll.get, id ? { companyId, draftId: id } : "skip");
  const work = live?.work ?? null;
  const set = <K extends keyof Form>(key: K, value: Form[K]) => setForm((before) => ({ ...before, [key]: value }));
  // Started already, here or in another tab: there is one plan, and this is the way to it.
  if (live?.draft.status === "started" && live.draft.planId)
    return (
      <Box className="grid gap-3">
        <H2>The plan is running</H2>
        <Small>Its visits are booked four weeks ahead, and Dispatch looks for the crew.</Small>
        <Button variant="primary" className="justify-self-start" render={<Link href={planHref(`service:${live.draft.planId}`)} />}>
          Open the plan
        </Button>
      </Box>
    );
  const ready = step === 1 ? form.customerId && form.propertyId && form.serviceId : step === 2 ? form.cadence && form.startsOn && form.startTime : step === 3 ? form.collect : true;
  const keep = (next: number) =>
    run(async () => {
      const made = await save({
        companyId,
        ...(id ? { draftId: id, expectedRevision: revision } : {}),
        step: next,
        ...(form.customerId ? { customerId: form.customerId as Id<"customers"> } : {}),
        ...(form.propertyId ? { propertyId: form.propertyId as Id<"properties"> } : {}),
        ...(form.serviceId ? { serviceId: form.serviceId as Id<"services"> } : {}),
        ...(form.cadence ? { cadence: form.cadence as "every_7_days" } : {}),
        ...(form.startsOn ? { startsOn: form.startsOn } : {}),
        ...(form.startTime ? { startTime: form.startTime } : {}),
        arrivalWindowMinutes: Number(form.window) || 0,
        quoteInput: form.quoteInput,
        scopeNote: form.scopeNote,
        preferredCleanerIds: form.cleanerId ? [form.cleanerId as Id<"cleaners">] : [],
        ...(form.collect ? { collect: form.collect as "link" } : {}),
        ...(form.offerVersionId ? { offerVersionId: form.offerVersionId as Id<"membershipVersions"> } : {}),
        ...(form.agreementId ? { agreementId: form.agreementId as Id<"agreements"> } : {}),
      });
      setId(made.draftId);
      setRevision(made.revision);
      setStep(next);
      if (!id) window.history.replaceState(null, "", `${NEW_PLAN_PATH}?draft=${made.draftId}`);
      window.scrollTo({ top: 0 });
    });
  const go = () =>
    run(async () => {
      await review({ companyId, draftId: id!, hash: live!.hash });
      const made = await start({ companyId, draftId: id!, hash: live!.hash });
      router.push(planHref(`service:${made.planId}`, "visits"));
    });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 @4xl/main:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
      <Box className="grid gap-5">
        <ol aria-label="Steps" className="flex flex-wrap gap-x-5 gap-y-2">
          {STEPS.map((name, i) => {
            const n = i + 1;
            return (
              <li key={name} aria-current={n === step ? "step" : undefined} className={cn("flex items-center gap-2 text-sm", n === step ? "font-semibold text-strong" : "text-muted-foreground")}>
                <span aria-hidden className={cn("grid size-6 place-items-center rounded-full text-xs font-semibold", n <= step ? "bg-brand-500 text-white" : "bg-brand-500/10 text-brand-700 dark:text-brand-200")}>
                  {n < step ? <Check className="size-3.5" /> : n}
                </span>
                {n < step ? (
                  <button type="button" onClick={() => setStep(n)} className={textLink}>
                    {name}
                  </button>
                ) : (
                  name
                )}
              </li>
            );
          })}
        </ol>
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void (step < 4 ? keep(step + 1) : go());
          }}
        >
          {step === 1 ? <Who form={form} set={set} /> : step === 2 ? <When form={form} set={set} today={todayKey(timezone)} coverage={work?.coverage ?? null} /> : step === 3 ? <Bills form={form} set={set} work={work} /> : <Look work={work} timezone={timezone} />}
          {work && step === 4 ? <Words work={work} /> : null}
          <FormError message={error} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" loading={busy} disabled={step < 4 ? !ready : !work || work.missing.length > 0 || work.stops.length > 0}>
              {step < 4 ? "Next" : "Start the plan"}
            </Button>
            {step > 1 ? (
              <Button type="button" variant="ghost" onClick={() => setStep(step - 1)}>
                Back
              </Button>
            ) : (
              <Button type="button" variant="ghost" render={<Link href={RECURRING_PATH} />}>
                Cancel
              </Button>
            )}
          </div>
        </form>
      </Box>
      <Summary work={work} form={form} />
    </div>
  );
}

type Work = Saved["work"];
type Set = <K extends keyof Form>(key: K, value: Form[K]) => void;

function Words({ work }: { work: Work }) {
  const rows = [...(work.missing.length ? [`Still to choose: ${work.missing.join(", ")}.`] : []), ...work.stops];
  return (
    <>
      {rows.map((words) => (
        <p key={words} role="alert" className="flex gap-2 text-sm font-medium text-destructive-foreground">
          <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0" /> {words}
        </p>
      ))}
      {work.warnings.map((words) => (
        <p key={words} className="flex gap-2 text-sm text-strong">
          <AlertTriangle aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-500" /> {words}
        </p>
      ))}
    </>
  );
}

function Who({ form, set }: { form: Form; set: Set }) {
  const { companyId } = useCompany();
  const clients = useQuery(api.customers.picker, { companyId });
  const profile = useQuery(api.clients.profile, form.customerId ? { companyId, customerId: form.customerId as Id<"customers"> } : "skip");
  const studio = useQuery(api.services.studio, { companyId });
  const services = (studio?.services ?? []).filter((service) => service.live);
  const spec = services.find((service) => service.id === form.serviceId)?.live?.spec as Spec | undefined;
  const places = (profile?.properties ?? []).filter((place) => place.status === "active");
  return (
    <>
      <Field label="Client" aside={<Link href={NEW_CLIENT_PATH} className={cn("text-sm", textLink)}>Add a new client</Link>}>
        <SearchableSelect
          value={form.customerId}
          onValueChange={(next) => {
            set("customerId", next ?? "");
            set("propertyId", "");
          }}
          options={(clients?.customers ?? []).map((client) => ({ value: client._id as string, label: client.name }))}
          loading={clients === undefined}
          placeholder="Search by name"
          required
        />
      </Field>
      {form.customerId ? (
        <Field label="Address">
          <Select value={form.propertyId} onValueChange={(next) => set("propertyId", next ?? "")} options={places.map((place) => ({ value: place.id as string, label: place.name }))} placeholder={profile ? "Choose an address" : "Loading…"} required searchable="auto" />
        </Field>
      ) : null}
      <Field label="Service">
        <Select
          value={form.serviceId}
          onValueChange={(next) => {
            const picked = services.find((service) => service.id === next);
            const own = picked?.live?.spec as Spec | undefined;
            set("serviceId", next ?? "");
            set("quoteInput", own ? defaultInput(own) : {});
            if (own?.pricing.method === "recurring_package" && own.pricing.basis === "schedule") set("cadence", own.pricing.schedule);
          }}
          options={services.map((service) => ({ value: service.id as string, label: service.name }))}
          placeholder={studio ? "Choose a service" : "Loading…"}
          required
          searchable="auto"
        />
      </Field>
      {spec ? (
        <div className="grid gap-3 rounded-2xl border border-border p-4">
          <p className="text-sm font-medium text-strong">The job, for its price</p>
          <JobInputs spec={spec} input={form.quoteInput} onInput={(next) => set("quoteInput", next)} compact />
        </div>
      ) : null}
    </>
  );
}

const COVER: Record<string, string> = { covered: "Someone is free that day", short: "Nobody is free that day yet", unverified: "We couldn't check who is free" };

function When({ form, set, today, coverage }: { form: Form; set: Set; today: string; coverage: Work["coverage"] }) {
  const { companyId } = useCompany();
  const cleaners = useQuery(api.cleaners.list, { companyId });
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="How often">
          <Select value={form.cadence} onValueChange={(next) => set("cadence", next ?? "")} options={Object.entries(CADENCE_LABELS).map(([value, label]) => ({ value, label }))} required />
        </Field>
        <Field label="First visit" hint="Every later visit counts from this day.">
          <TextInput type="date" value={form.startsOn} min={today} onChange={(event) => set("startsOn", event.target.value)} required />
        </Field>
        <Field label="Start time">
          <TextInput type="time" value={form.startTime} onChange={(event) => set("startTime", event.target.value)} required />
        </Field>
        <Field label="Arrival window">
          <Select value={form.window} onValueChange={(next) => set("window", next ?? "0")} options={[{ value: "0", label: "On time" }, { value: "30", label: "30 minutes" }, { value: "60", label: "1 hour" }, { value: "120", label: "2 hours" }, { value: "240", label: "4 hours" }]} />
        </Field>
        <Field label="Who they usually have (optional)" hint="Asked first. They still say yes to each visit.">
          <Select value={form.cleanerId} onValueChange={(next) => set("cleanerId", next ?? "")} options={(cleaners ?? []).filter((cleaner) => cleaner.status === "ready").map((cleaner) => ({ value: cleaner._id as string, label: cleaner.name }))} emptyLabel="Nobody in particular" placeholder="Nobody in particular" searchable="auto" />
        </Field>
      </div>
      <Field label="Note for the crew (optional)">
        <TextArea rows={2} value={form.scopeNote} onChange={(event) => set("scopeNote", event.target.value)} maxLength={1000} />
      </Field>
      {coverage ? <Small>{COVER[coverage.state] ?? "Dispatch will look for the crew"}. Nobody is asked until the plan starts.</Small> : null}
    </>
  );
}

function Bills({ form, set, work }: { form: Form; set: Set; work: Work | null }) {
  const { companyId } = useCompany();
  const offers = useQuery(api.memberships.offers, { companyId });
  const docs = useQuery(api.clientDocuments.proposals, form.customerId ? { companyId, customerId: form.customerId as Id<"customers"> } : "skip");
  const monthly = work?.price?.monthCents != null;
  const fits = (offers?.offers ?? []).filter((offer) => offer.status === "published" && offer.published?.serviceId === form.serviceId && offer.published.cadence === form.cadence);
  return (
    <>
      <RadioGroup
        aria-label="How each bill goes out"
        value={form.collect}
        onValueChange={(next: string) => set("collect", next)}
        options={[
          { value: "draft", label: "You check each bill first", description: monthly ? "A draft is made on the plan's date each month." : "Only for a monthly fee.", disabled: !monthly, disabledReason: "This service is priced by the visit." },
          { value: "link", label: "It goes out with a pay link", description: monthly ? "Each month's bill is made on the plan's date." : "A bill is made when each visit is done." },
          { value: "by_hand", label: "You invoice by hand", description: "Nothing is billed by itself.", disabled: monthly, disabledReason: "A monthly fee is billed each month." },
        ]}
      />
      <Small>To charge a saved card, the client has to allow it themselves. Send them your booking page to start the plan there.</Small>
      {offers?.enrolling && fits.length ? (
        <Field label="Membership (optional)">
          <Offer value={form.offerVersionId} onChange={(next) => set("offerVersionId", next)} ids={fits.map((offer) => offer.id)} />
        </Field>
      ) : null}
      <Field label="Agreement (optional)" hint="The customer agreement these terms come from.">
        <Select value={form.agreementId} onValueChange={(next) => set("agreementId", next ?? "")} options={(docs?.agreements ?? []).filter((one) => !one.archived).map((one) => ({ value: one.id as string, label: one.title }))} emptyLabel="None" placeholder="None" searchable="auto" />
      </Field>
    </>
  );
}

function Offer({ value, onChange, ids }: { value: string; onChange: (next: string) => void; ids: Id<"membershipOffers">[] }) {
  const { companyId } = useCompany();
  const versions = useQuery(api.memberships.current, { companyId, offerIds: ids });
  return <Select value={value} onValueChange={(next) => onChange(next ?? "")} options={(versions ?? []).map((row) => ({ value: row.versionId as string, label: `${row.name}: ${many(row.visits, "visit")} a month` }))} emptyLabel="No membership" placeholder="No membership" />;
}

function Look({ work, timezone }: { work: Work | null; timezone: string }) {
  if (!work) return <Skeleton className="h-48 rounded-2xl" />;
  void timezone;
  return (
    <dl className={DIVIDE}>
      {[
        ["Client", work.client ?? "Not chosen"],
        ["Service", `${work.service ?? "Not chosen"}${work.address ? ` at ${work.address}` : ""}`],
        ["Next visits", work.days.map(dayWords).join("; ") || "None yet"],
        ["Next bills", work.billing ? (work.billing.basis === "by_hand" ? "You make them yourself" : work.billing.trigger === "visit_done" ? `After each visit: ${work.billing.next.map(dayWords).join("; ")}` : work.billing.next.map(dayWords).join("; ")) : "None yet"],
        ["Due today", "Nothing"],
        ["A year", work.yearCents !== null ? `About ${usd(work.yearCents)}, before tax, for ${work.yearVisits} visits if nothing changes` : "Not known yet"],
      ].map(([label, words]) => (
        <div key={label} className="grid gap-0.5 py-2.5 @md/main:grid-cols-[8rem_minmax(0,1fr)] @md/main:gap-3">
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="text-sm font-medium text-strong">{words}</dd>
        </div>
      ))}
    </dl>
  );
}

function Summary({ work, form }: { work: Work | null; form: Form }) {
  const price = work?.price;
  return (
    <Box label="What it comes to" className="grid gap-3 @4xl/main:sticky @4xl/main:top-4">
      <h2 className="text-sm font-medium text-muted-foreground">What it comes to</h2>
      {price ? (
        <>
          <div aria-live="polite">
            <Figure>{price.monthCents !== null ? usd(price.monthCents) : price.visitCents !== null ? usd(price.visitCents) : "No price"}</Figure>
            <Small>
              a {price.monthCents !== null ? "month" : "visit"}, before tax{price.estimate ? ", an estimate" : ""}
            </Small>
          </div>
          {price.firstCents !== null ? <Small>The first visit is {usd(price.firstCents)}.</Small> : null}
          <Small>
            About {Math.round(price.durationMinutes / 6) / 10} hours with {many(price.crewSize, "cleaner")}
            {price.own ? ". This address has its own price" : ""}.
          </Small>
          {price.lines.length > 1 ? (
            <ul className={cn("text-sm text-muted-foreground", DIVIDE)}>
              {price.lines.map((line) => (
                <li key={line.label} className="flex justify-between gap-3 py-1.5">
                  <span>{line.label}</span>
                  <span className="tabular-nums">{usd(line.amountCents)}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {form.startsOn ? <Small>Starts {calendarDate(form.startsOn)}.</Small> : null}
        </>
      ) : (
        <Small>{work?.stops[0] ?? "Choose the client, the service and a day, and the price shows here."}</Small>
      )}
    </Box>
  );
}
