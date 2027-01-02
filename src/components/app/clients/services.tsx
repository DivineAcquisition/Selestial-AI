"use client";

/**
 * A client's visits and plans. Visits to come and visits done open in the shared visit panel and are never copied. A plan is
 * drawn as the days it has booked, with what can be done to it; a change that cancels visits lists them, and what the client and
 * the crew would be told, before anything happens. Only Owners and Managers change a plan.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useMemo, useState } from "react";

import { FOCUS, IconTile, Line, Notice, PRESS, TRACE } from "@/components/app/agreements/look";
import { ClientNoticeChoice, CrewTold, noticeOutcome, type ClientChoice } from "@/components/app/client-notice";
import { useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { OpenButton } from "@/components/app/open-button";
import { NewVisitForm } from "@/components/app/screens/forms";
import { JobInputs, defaultInput } from "@/components/app/services/preview";
import { ImportedRecords } from "@/components/app/setup/migration";
import { useNow } from "@/components/app/use-now";
import { CalendarEndIcon, CalendarIcon, CircleDollarSign, Clock, FileText, HomeLineIcon, NotebookPenIcon, PauseCircleIcon, PenLine, Plus, RepeatIcon, SkipIcon, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { AssistedTextArea, DurationField, organizeIntoSteps, type WritingAction } from "@/components/ui/fields";
import { Checkbox, Select, SelectionCards } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { shortDay, usd } from "@/lib/app/agreement-words";
import { CADENCE_LABELS, clientPath, propertyPath } from "@/lib/app/clients";
import { countWord, crewSays, dayKey, hoursOf, midway, planPrice, plural, timeOf } from "@/lib/app/client-words";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import type { QuoteInput } from "../../../../convex/lib/services/engine";
import type { Spec } from "../../../../convex/lib/services/spec";
import { day, money, StaffingLine } from "./bits";
import { PapersTab } from "./documents";
import { ImportedHistory } from "./imported";
import { Box, CrewFaces, Day, H2, MoreMenu, Pills, Small } from "./look";
import type { Visit } from "./parts";
import { PartPage, type Profile } from "./profile";
import { SalesPlans, useClientSales } from "./sales";

const STEPS: WritingAction[] = [{ id: "steps", label: "Organize into steps", kind: "template", run: organizeIntoSteps }];

type Plan = NonNullable<ReturnType<typeof useQuery<typeof api.servicePlans.forClient>>>["plans"][number];

/** /services is their visits; `?view=plans` their plan, and `?view=quotes`, which older links use, their papers. */
export function VisitsTab({ profile }: { profile: Profile }) {
  const view = useSearchParams().get("view");
  if (view === "plans") return <Plans profile={profile} />;
  if (view === "quotes") return <PapersTab profile={profile} />;
  return <Visits profile={profile} past={view === "history"} />;
}

/** Every way to start work for this client, beside the page's own press. */
function moreWays(profile: Profile) {
  return [
    { label: "A booking in Sales", href: `/app/agents/sales/new?mode=booking&customer=${profile.id}&from=customer` },
    { label: "A proposal in Sales", href: `/app/agents/sales/new?mode=proposal&customer=${profile.id}&from=customer` },
    { label: "An agreement", href: `/app/agreements/new?mode=selestial&customer=${profile.id}` },
  ];
}

function Visits({ profile, past }: { profile: Profile; past: boolean }) {
  const { companyId, timezone } = useCompany();
  const [property, setProperty] = useState("");
  const [limit, setLimit] = useState(25);
  const [booking, setBooking] = useState(false);
  const places = profile.properties.filter((p) => p.status === "active");
  const only = property ? { propertyId: property as Id<"properties"> } : {};
  const data = useQuery(api.clientProperties.visits, { companyId, customerId: profile.id, when: past ? "history" : "upcoming", limit, ...only });
  // The view lives in the address without a navigation, so Back and a shared link keep it.
  const show = (next: "upcoming" | "history") => {
    const url = new URL(window.location.href);
    if (next === "upcoming") url.searchParams.delete("view");
    else url.searchParams.set("view", next);
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
    setLimit(25);
  };
  const count = data?.visits.length ?? 0;
  // Skipped and cancelled visits are in the list and say so; they were never done.
  const done = data?.visits.filter((visit) => visit.status === "completed").length ?? 0;
  const title = data === undefined ? "Visits" : past ? (done ? `${done}${data.more ? "+" : ""} done.` : "No visits done yet.") : count ? `${count}${data.more ? "+" : ""} booked.` : "Nothing booked.";
  return (
    <PartPage
      profile={profile}
      at="visits"
      title={title}
      press={
        profile.status === "archived" ? null : (
          <>
            <MoreMenu label="More ways to book" actions={moreWays(profile)} />
            {profile.canManage && places.length ? (
              <Link href={`${clientPath(profile.id, "services")}?view=plans&new=1`} className={buttonClasses({ variant: "outline", size: "lg" })}>
                <RepeatIcon aria-hidden /> Set up a plan
              </Link>
            ) : null}
            <Button variant="primary" size="lg" disabled={!places.length} onClick={() => setBooking(true)}>
              <Plus aria-hidden /> Book a visit
            </Button>
          </>
        )
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Pills label="Which visits" at={past ? "history" : "upcoming"} onPick={show} items={[{ id: "upcoming", label: "Coming up" }, { id: "history", label: "Done" }]} />
        {profile.properties.length > 1 ? <Select value={property} onValueChange={(next) => setProperty(next ?? "")} options={profile.properties.map((p) => ({ value: p.id as string, label: p.name }))} emptyLabel="Every place" placeholder="Every place" className="w-auto min-w-40" aria-label="Place" searchable="auto" /> : null}
      </div>
      {data === undefined ? (
        <Skeleton className="h-64 rounded-3xl" />
      ) : count ? (
        <>
          <ul className="grid gap-2.5" aria-label={past ? "Visits done" : "Visits coming up"}>
            {data.visits.map((visit, i) => (
              <li key={visit.id}>
                <VisitRow visit={visit} timezone={timezone} first={!past && i === 0} place={!property && profile.properties.length > 1} />
              </li>
            ))}
          </ul>
          {data.more ? (
            <Button variant="outline" size="lg" className="justify-self-center" onClick={() => setLimit((n) => n + 25)}>
              Show more
            </Button>
          ) : null}
          {past ? <Small>Open a visit for its checklist, photos and what the crew said.</Small> : null}
        </>
      ) : (
        <Box>
          <Small>{past ? "Visits show here once they’re done, with their checklist and photos." : places.length ? "Book one, or set up a plan and Selestial books them ahead." : "Visits need an address. Add where you clean first."}</Small>
        </Box>
      )}
      {past ? <ImportedRecords customerId={profile.id} /> : null}
      <ImportedHistory customerId={profile.id} />
      <Modal open={booking} onClose={() => setBooking(false)} title="Book a visit" description="The price comes from your services. Dispatch starts finding a cleaner once it’s booked.">
        <NewVisitForm initial={{ customerId: profile.id, propertyId: places[0]?.id }} onDone={() => setBooking(false)} />
      </Modal>
    </PartPage>
  );
}

/** One visit as a line: its day, its time, what it is, and who has said yes. It opens the visit itself. */
export function VisitRow({ visit, timezone, first, place }: { visit: Visit; timezone: string; first?: boolean; place?: boolean }) {
  const open = useDetail();
  const { say, short } = crewSays(visit);
  const what = [visit.service, visit.priceCents !== null ? usd(visit.priceCents) : null, place ? visit.property : null].filter(Boolean).join(", ");
  const said = cn("text-sm", short ? "font-medium text-brand-700 dark:text-brand-300" : "text-muted-foreground");
  return (
    <OpenButton onClick={() => open({ kind: "job", id: visit.id })} className={cn("flex w-full min-w-0 cursor-pointer items-center gap-4 rounded-3xl p-3.5 text-left @2xl/main:p-4", PRESS, first && TRACE)}>
      <Day at={visit.startsAt} timezone={timezone} lit={first} />
      <span className="min-w-0 flex-1">
        <span className="block text-lg leading-tight font-semibold tracking-[-0.03em] text-strong">{timeOf(visit.startsAt, timezone)}</span>
        <span className="mt-0.5 block text-sm text-muted-foreground">{what}</span>
        <span className={cn(said, "mt-0.5 block @2xl/main:hidden")}>{say}</span>
        {visit.cancelReason ? <span className="mt-0.5 block text-sm text-muted-foreground">{visit.cancelReason}</span> : null}
        {short && visit.staffing?.handling ? <span className="mt-0.5 hidden text-sm text-muted-foreground @2xl/main:block">{visit.staffing.handling}</span> : null}
      </span>
      <span className={cn(said, "hidden @2xl/main:block")}>{say}</span>
      <CrewFaces names={visit.crew} open={visit.staffing?.open ?? 0} />
    </OpenButton>
  );
}

const PLAN_STATE: Record<string, string> = { active: "Running", paused: "Paused", setup: "Not started", ended: "Ended" };
type Change = "skip" | "pause" | "end" | "series" | "resume";
const CHANGE: Record<Change, { title: string; lead: string }> = {
  skip: { title: "Skip one visit", lead: "The rest of the plan stays as it is." },
  pause: { title: "Pause the plan", lead: "You see every visit it would cancel before anything changes." },
  end: { title: "End the plan", lead: "You see every visit it would cancel before anything changes." },
  series: { title: "Change this and future visits", lead: "You see every visit it would move before anything changes." },
  resume: { title: "Resume the plan", lead: "You see what they would be told before anything changes." },
};

function Plans({ profile }: { profile: Profile }) {
  const { companyId } = useCompany();
  const data = useQuery(api.servicePlans.forClient, { companyId, customerId: profile.id });
  const sales = useClientSales(profile);
  const params = useSearchParams();
  const asked = params.get("plan");
  const [chosen, setChosen] = useState<string | null>(null);
  const [creating, setCreating] = useState(params.get("new") === "1" && profile.canManage);
  const [changing, setChanging] = useState<{ plan: Plan; action: Change } | null>(null);
  const places = profile.properties.some((p) => p.status === "active");
  const plans = data?.plans ?? [];
  const plan = plans.find((row) => row.id === (chosen ?? asked)) ?? plans[0];
  const sold = sales?.plans.filter((row) => row.status !== "ended") ?? [];
  const price = plan ? planPrice(plan) : null;
  const often = plan ? (plan.kind === "standing" ? "As needed" : plan.cadence ? CADENCE_LABELS[plan.cadence] : "Repeats") : null;
  const title = data === undefined || sales === undefined ? "Their plan" : plan ? `${often?.replace(/(\d) /, "$1\u00a0")}${price ? `, ${price.figure}${price.unit === "a month" ? " a month" : ""}` : ""}.` : sold.length ? `${sold[0].cadence ?? "Repeats"}${sold[0].visitCents !== null ? `, ${usd(sold[0].visitCents)}` : ""}.` : "No plan yet.";
  return (
    <PartPage
      profile={profile}
      at="plan"
      title={title}
      press={
        data?.canChange && profile.status !== "archived" ? (
          <Button variant={plan || sold.length ? "outline" : "primary"} size="lg" onClick={() => setCreating(true)} disabled={!places}>
            <Plus aria-hidden /> {plan || sold.length ? "Another plan" : "Set up a plan"}
          </Button>
        ) : null
      }
    >
      {data === undefined ? (
        <Skeleton className="h-80 rounded-3xl" />
      ) : (
        <>
          {plans.length > 1 ? <Pills label="Which plan" at={plan.id as string} onPick={setChosen} items={plans.map((row) => ({ id: row.id as string, label: plans.some((other) => other.id !== row.id && other.service === row.service) ? `${row.service}, ${row.property}` : row.service, count: row.state === "active" ? undefined : PLAN_STATE[row.state] }))} /> : null}
          {plan ? (
            <OnePlan key={plan.id} profile={profile} plan={plan} canChange={data.canChange} horizonDays={data.horizonDays} onChange={(action) => setChanging({ plan, action })} />
          ) : sold.length ? null : (
            <Box>
              <Small>{places ? "With a plan, Selestial books their visits ahead by itself. For a rental, it can hold the price and terms, and you book each turnover." : "A plan needs an address. Add where you clean first."}</Small>
            </Box>
          )}
          {sales ? <SalesPlans sales={sales} /> : null}
          <ImportedRecords customerId={profile.id} />
        </>
      )}
      <Modal open={creating} onClose={() => setCreating(false)} title="Set up a plan" description="The price comes from your services, or this home’s own price if it has one.">
        <PlanForm profile={profile} onDone={() => setCreating(false)} />
      </Modal>
      <Modal open={changing !== null} onClose={() => setChanging(null)} title={changing ? CHANGE[changing.action].title : ""} description={changing ? CHANGE[changing.action].lead : undefined}>
        {changing ? <PlanChange plan={changing.plan} action={changing.action} onDone={() => setChanging(null)} /> : null}
      </Modal>
    </PartPage>
  );
}

function OnePlan({ profile, plan, canChange, horizonDays, onChange }: { profile: Profile; plan: Plan; canChange: boolean; horizonDays: number; onChange: (action: Change) => void }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const start = useMutation(api.servicePlans.start);
  const { busy, error, run } = useRun();
  const upcoming = useQuery(api.clientProperties.visits, plan.kind === "recurring" && plan.state !== "ended" ? { companyId, customerId: profile.id, when: "upcoming", limit: 100, propertyId: plan.propertyId } : "skip");
  const today = now ? dayKey(now, timezone) : plan.startsOn;
  const on = (value: string) => shortDay(value, today);
  const mine = upcoming?.visits.filter((visit) => visit.planId === plan.id) ?? [];
  const weekday = plan.next && plan.cadence?.startsWith("every_") ? new Date(plan.next.startsAt).toLocaleDateString("en-US", { weekday: "long", timeZone: timezone }) : null;
  const repeats = plan.kind === "recurring";
  const [hour, minute] = plan.startTime.split(":").map(Number);
  const time = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit", timeZone: "UTC" }).format(new Date(Date.UTC(2026, 0, 1, hour, minute)));
  const live = plan.state === "active" || plan.state === "paused";
  const presses: { action?: Change; label: string; icon: LucideIcon; run?: () => void }[] =
    !canChange || plan.state === "ended"
      ? []
      : [
          ...(plan.state === "setup" ? [{ label: "Start it", icon: RepeatIcon, run: () => void run(() => start({ companyId, planId: plan.id, expectedRevision: plan.revision })) }] : []),
          ...(plan.state === "paused" || (plan.state === "active" && plan.pausedFrom) ? [{ action: "resume" as const, label: "Start it again", icon: RepeatIcon }] : []),
          ...(repeats && plan.state === "active" ? [{ action: "skip" as const, label: "Skip one", icon: SkipIcon }, { action: "series" as const, label: "Change it", icon: PenLine }, { action: "pause" as const, label: "Pause it", icon: PauseCircleIcon }] : []),
          { action: "end" as const, label: "End it", icon: CalendarEndIcon },
        ];
  const bill = plan.billing;
  return (
    <section aria-label={`${plan.service} at ${plan.property}`} className={cn("grid items-start gap-5", repeats && live && "@4xl/main:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)]")}>
      {repeats && live ? <PlanDays plan={plan} visits={mine} today={today} timezone={timezone} horizonDays={horizonDays} loading={upcoming === undefined} /> : null}
      <div className="grid min-w-0 gap-2.5">
        {plan.state !== "active" || plan.pausedFrom ? <Line icon={plan.state === "ended" ? CalendarEndIcon : PauseCircleIcon} trace={plan.state === "setup"} title={plan.state === "ended" ? `Ended${plan.endsOn ? ` ${on(plan.endsOn)}` : ""}` : plan.state === "setup" ? "Not started yet" : plan.pausedFrom ? `Paused from ${on(plan.pausedFrom)}` : "Paused"} detail={plan.state === "setup" ? "Nothing is booked until you start it." : plan.state === "ended" ? "Nothing more is booked." : plan.pausedUntil ? `Starts again ${on(plan.pausedUntil)}.` : "Until someone starts it again."} /> : null}
        <Line icon={CalendarIcon} title={repeats ? `${weekday ? `${weekday}s, ` : ""}${time}` : "Booked one turnover at a time"} detail={[plan.arrivalWindowMinutes ? `Arrives within ${plan.arrivalWindowMinutes} minutes` : null, `about ${hoursOf(plan.durationMinutes)}`, plural(plan.crewSize, "cleaner")].filter(Boolean).join(", ")} />
        <Line icon={HomeLineIcon} title={plan.service} detail={<Link href={propertyPath(profile.id, plan.propertyId)} className="underline-offset-4 hover:underline">{plan.property}</Link>} />
        <Line icon={CircleDollarSign} title={planPrice(plan) ? `${planPrice(plan)!.figure} ${planPrice(plan)!.unit}` : "No price yet"} detail={[plan.firstVisit?.priceCents != null ? `The first visit is ${usd(plan.firstVisit.priceCents)}` : null, bill ? `${bill.collect === "card" ? "Charged to their saved card" : bill.collect === "draft" ? "A draft bill each month" : "They pay by link"}${bill.nextOn ? `, next on ${on(bill.nextOn)}` : ""}${bill.online ? ". Started online" : ""}` : null].filter(Boolean).join(". ") || (repeats ? "For every visit" : "For every turnover")} />
        <Line icon={FileText} title={plan.agreement ? <Link href={`/app/agreements/${plan.agreement.id}`} className="underline-offset-4 hover:underline">{plan.agreement.title}</Link> : "No agreement with it"} detail={plan.agreement ? (plan.agreement.workflow === "signed" ? "Signed" : "Not signed yet") : "You can link one when you set up a plan"} />
        {plan.scopeNote ? <Line icon={NotebookPenIcon} title={plan.scopeNote} detail="For the crew" /> : null}
        {presses.length ? (
          <div className="grid grid-cols-2 gap-2.5 pt-1">
            {presses.map((press, i) => (
              <button key={press.label} type="button" disabled={busy} onClick={press.run ?? (() => onChange(press.action!))} className={cn("flex min-h-19 min-w-0 cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl px-2 py-2.5 text-sm font-semibold tracking-[-0.015em] text-strong disabled:opacity-60", PRESS, i === 0 && TRACE)}>
                <press.icon aria-hidden className="size-6 text-brand-300" />
                {press.label}
              </button>
            ))}
          </div>
        ) : null}
        <FormError message={error} />
        <Small>
          {repeats && plan.state !== "setup" ? (plan.startsOn > today ? `Starts ${on(plan.startsOn)}. ` : `Since ${on(plan.startsOn)}. `) : `Starts ${on(plan.startsOn)}. `}
          {repeats && plan.bookedThrough && live ? `${countWord(plan.booked)} booked, through ${on(plan.bookedThrough)}. ` : ""}
          {plan.skipped.length ? `${plural(plan.skipped.length, "day")} skipped. ` : ""}
          {canChange ? "" : "An Owner or Manager can change it."}
        </Small>
      </div>
    </section>
  );
}

/** The next four weeks: the days this plan has booked, and the ones it skips. */
function PlanDays({ plan, visits, today, timezone, horizonDays, loading }: { plan: Plan; visits: Visit[]; today: string; timezone: string; horizonDays: number; loading: boolean }) {
  const open = useDetail();
  const booked = new Map(visits.map((visit) => [dayKey(visit.startsAt, timezone), visit]));
  const base = Date.parse(`${today}T12:00:00Z`);
  // Weeks start on Monday, as the calendar's do.
  const monday = base - ((new Date(base).getUTCDay() + 6) % 7) * 86_400_000;
  const days = Array.from({ length: 28 }, (_, i) => new Date(monday + i * 86_400_000).toISOString().slice(0, 10));
  return (
    <Box label="The next four weeks">
      <H2 className="sr-only">The next four weeks</H2>
      <div className={cn("grid grid-cols-7 gap-1.5 text-center @2xl/main:gap-2", loading && "opacity-60")} aria-busy={loading || undefined}>
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((name) => (
          <span key={name} className="pb-1 text-xs font-medium text-muted-foreground">
            {name}
          </span>
        ))}
        {days.map((key) => {
          const visit = booked.get(key);
          const skipped = plan.skipped.includes(key);
          const label = shortDay(key, today);
          const face = "grid aspect-square place-items-center rounded-2xl text-base font-semibold tracking-[-0.03em] tabular-nums";
          const number = Number(key.slice(8));
          return visit ? (
            <OpenButton key={key} onClick={() => open({ kind: "job", id: visit.id })} aria-label={`${label}, booked. Open the visit`} className={cn(face, "cursor-pointer bg-brand-500 text-white transition-colors hover:bg-brand-600", FOCUS)}>
              {number}
            </OpenButton>
          ) : (
            <span key={key} aria-label={skipped ? `${label}, skipped` : undefined} role={skipped ? "img" : undefined} className={cn(face, "bg-brand-500/[.05] dark:bg-white/5", skipped ? "text-muted-foreground line-through decoration-2" : key < today ? "text-muted-foreground/60" : "text-muted-foreground", key === today && "ring-1 ring-brand-500/40")}>
              {number}
            </span>
          );
        })}
      </div>
      <Small className="mt-4">{plan.state === "paused" ? "Paused, so nothing new is booked." : `Selestial books it ${Math.round(horizonDays / 7)} weeks ahead.`}</Small>
    </Box>
  );
}

function PlanForm({ profile, onDone }: { profile: Profile; onDone: () => void }) {
  const { companyId } = useCompany();
  const studio = useQuery(api.services.studio, { companyId });
  const docs = useQuery(api.clientDocuments.proposals, { companyId, customerId: profile.id });
  const create = useMutation(api.servicePlans.create);
  const sales = useClientSales(profile);
  const { busy, error, run } = useRun();
  const properties = profile.properties.filter((p) => p.status === "active");
  const live = (studio?.services ?? []).filter((s) => s.live);
  const [form, setForm] = useState({ propertyId: properties[0]?.id ?? "", serviceId: "", kind: properties[0]?.kind === "short_term_rental" ? "standing" : "recurring", cadence: "every_14_days", startsOn: "", startTime: "09:00", arrival: "30", scopeNote: "", agreementId: "", start: true });
  const [facts, setFacts] = useState<QuoteInput>({});
  const service = live.find((s) => s.id === form.serviceId);
  const spec = service?.live?.spec as Spec | undefined;
  const setValue = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setValue(key, event.target.value);
  const ready = form.propertyId && form.serviceId && /^\d{4}-\d{2}-\d{2}$/.test(form.startsOn);
  const preview = useQuery(api.servicePlans.preview, ready ? { companyId, propertyId: form.propertyId as Id<"properties">, serviceId: form.serviceId as Id<"services">, kind: form.kind as "recurring", cadence: form.kind === "recurring" ? (form.cadence as "every_7_days") : null, startsOn: form.startsOn, quoteInput: facts } : "skip");
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await create({ companyId, customerId: profile.id, propertyId: form.propertyId as Id<"properties">, serviceId: form.serviceId as Id<"services">, kind: form.kind as "recurring", cadence: form.kind === "recurring" ? (form.cadence as "every_7_days") : null, startsOn: form.startsOn, startTime: form.startTime, arrivalWindowMinutes: Number(form.arrival || "0"), quoteInput: facts, scopeNote: form.scopeNote || undefined, ...(form.agreementId ? { agreementId: form.agreementId as Id<"agreements"> } : {}), start: form.start });
          onDone();
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Property">
          <Select value={form.propertyId} onValueChange={(next) => setValue("propertyId", next ?? "")} options={properties.map((p) => ({ value: p.id, label: p.name }))} required searchable="auto" />
        </Field>
        <Field label="Service">
          <Select value={form.serviceId} onValueChange={(picked) => {
              const next = live.find((s) => s.id === (picked ?? ""));
              setForm((current) => ({ ...current, serviceId: picked ?? "" }));
              setFacts(next?.live ? defaultInput(next.live.spec as Spec) : {});
            }} options={live.map((s) => ({ value: s.id, label: s.name }))} emptyLabel={studio ? "Choose a live service" : "Loading…"} placeholder={studio ? "Choose a live service" : "Loading…"} required searchable="auto" />
        </Field>
      </div>
      <Field label="Kind of plan">
        <SelectionCards compact
          type="single"
          value={form.kind}
          onValueChange={(kind) => setForm((c) => ({ ...c, kind }))}
          options={[
            { value: "recurring", label: "Recurring", description: "A calendar of visits, booked ahead." },
            { value: "standing", label: "Standing arrangement", description: "Agreed terms for a rental; turnovers booked one by one." },
          ]}
        />
      </Field>
      <div className="grid gap-3 sm:grid-cols-2">
        {form.kind === "recurring" ? (
          <Field label="How often">
            <Select value={form.cadence} onValueChange={(next) => setValue("cadence", next ?? "")} options={Object.entries(CADENCE_LABELS).map(([id, label]) => ({ value: id, label: label }))} searchable="auto" />
          </Field>
        ) : null}
        <Field label={form.kind === "recurring" ? "First visit" : "Starts"}>
          <TextInput type="date" value={form.startsOn} onChange={set("startsOn")} required />
        </Field>
        <Field label="Start time">
          <TextInput type="time" value={form.startTime} onChange={set("startTime")} required />
        </Field>
        <Field label="Arrival window, min">
          <DurationField value={form.arrival} onChange={(text) => setForm((current) => ({ ...current, arrival: text }))} min={0} max={240} step={15} stepper />
        </Field>
      </div>
      {spec ? (
        <div className="grid gap-3 rounded-2xl border border-border p-4">
          <p className="text-sm font-medium text-strong">The job, for its price</p>
          <JobInputs spec={spec} input={facts} onInput={setFacts} compact />
        </div>
      ) : null}
      {preview ? (
        <div role="status" className="rounded-xl border border-brand-500/25 bg-brand-500/[0.05] px-3.5 py-2.5 text-sm">
          <p className="text-strong">
            <span className="font-heading text-lg tabular-nums">{money(preview.monthlyCents ?? preview.perVisitCents)}</span> a {preview.monthlyCents !== null ? "month" : form.kind === "standing" ? "turnover" : "visit"}
            {preview.estimate ? " (estimate)" : ""} · about {Math.round(preview.durationMinutes / 6) / 10} h with {preview.crewSize} cleaner{preview.crewSize === 1 ? "" : "s"}
          </p>
          {preview.monthlyCents !== null ? <p className="text-muted-foreground">One fee however many visits a month has. Each visit counts as {money(preview.perVisitCents)} for your crew&apos;s pay, and the month&apos;s invoice is drafted for you on the plan&apos;s date.</p> : null}
          {preview.firstVisit ? <p className="text-muted-foreground">First visit {preview.firstVisit.priceCents !== null ? money(preview.firstVisit.priceCents) : ""}, about {Math.round(preview.firstVisit.durationMinutes / 6) / 10} h.</p> : null}
          {preview.propertyPrice !== null ? <p className="text-muted-foreground">Uses this property&apos;s own base price.</p> : null}
          {preview.firstDays.length ? <p className="text-muted-foreground">First days: {preview.firstDays.slice(0, 4).join(", ")}…</p> : null}
        </div>
      ) : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Notes for the crew (optional)">
          <AssistedTextArea rows={3} value={form.scopeNote} onChange={(text) => setForm((current) => ({ ...current, scopeNote: text }))} maxLength={1000} actions={STEPS} />
        </Field>
        <Field label="Agreement (optional)" hint="The customer agreement these terms come from.">
          <Select value={form.agreementId} onValueChange={(next) => setValue("agreementId", next ?? "")} options={[...(docs?.agreements
              .filter((a) => !a.archived && a.lifecycle !== "superseded" && a.lifecycle !== "terminated" && a.lifecycle !== "expired")?.map((a) => ({ value: a.id, label: `${a.title} (${a.workflow.replace(/_/g, " ")})` })) ?? [])]} emptyLabel="None" placeholder="None" searchable="auto" />
        </Field>
      </div>
      {(() => {
        // Both kinds of plan book visits on their own. Two at one property would book the same work twice.
        const clash = sales?.plans.filter((p) => p.propertyId === form.propertyId && p.status !== "ended") ?? [];
        return clash.length ? (
          <p role="alert" className="rounded-2xl border border-brand-500/25 bg-brand-500/[.06] px-4 py-3 text-sm text-strong dark:bg-brand-500/15">
            This property already has a Sales plan ({clash.map((p) => `${p.service}${p.cadence ? `, ${midway(p.cadence)}` : ""}`).join("; ")}) that books its own visits. A second plan here books more visits on top of it. Change that plan in Sales instead, unless this is extra work.
          </p>
        ) : null;
      })()}
      <label className="flex items-center gap-2 text-sm text-strong">
        <Checkbox checked={form.start} onCheckedChange={(checked) => setForm((c) => ({ ...c, start: checked }))} />
        Start now{form.kind === "recurring" ? ": book the visits for the next four weeks" : ""}
      </label>
      <FormError message={error} />
      <div className="flex gap-2">
        <Button type="submit" variant="primary" loading={busy} disabled={!preview}>
          Set up the plan
        </Button>
        <Button type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

type PlanStep = Change;
const DONE: Record<PlanStep, string> = { pause: "The plan is paused.", end: "The plan is ended.", series: "The visits are booked again on the new schedule.", resume: "The plan is running again.", skip: "The visit is skipped. The rest of the plan stays as it is." };

/** Pause, end, resume or change a plan's series: pick the day, see exactly which visits are cancelled and who is told what, then confirm. */
function PlanChange({ plan, action, onDone }: { plan: Plan; action: Change; onDone: () => void }) {
  const { companyId, timezone } = useCompany();
  const pause = useMutation(api.servicePlans.pause);
  const end = useMutation(api.servicePlans.end);
  const series = useMutation(api.servicePlans.changeSeries);
  const skip = useMutation(api.servicePlans.skipVisit);
  const resume = useMutation(api.servicePlans.resume);
  const { busy, error, run } = useRun();
  const today = useMemo(() => new Date().toLocaleDateString("en-CA", { timeZone: timezone }), [timezone]);
  const [form, setForm] = useState({ from: action !== "resume" && action !== "skip" && plan.next ? new Date(plan.next.startsAt).toLocaleDateString("en-CA", { timeZone: timezone }) : today, until: "", reason: "", cadence: plan.cadence ?? "every_14_days", startTime: plan.startTime, arrival: String(plan.arrivalWindowMinutes) });
  const [client, setClient] = useState<ClientChoice>("notify");
  /** One visit to skip instead of the change that was opened. */
  const [one, setOne] = useState<{ id: Id<"jobs">; startsAt: number } | null>(null);
  const [done, setDone] = useState<{ step: PlanStep; notice: string | null } | null>(null);
  const step: PlanStep = one ? "skip" : action;
  const setValue = (key: keyof typeof form, value: string) => setForm((current) => ({ ...current, [key]: value }));
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setValue(key, event.target.value);
  const day0 = /^\d{4}-\d{2}-\d{2}$/.test(form.from);
  const affected = useQuery(api.servicePlans.affected, day0 && action !== "resume" && !done ? { companyId, planId: plan.id, from: form.from, ...(action === "pause" && form.until ? { until: form.until } : {}) } : "skip");
  const told = useQuery(
    api.servicePlans.changeNotice,
    day0 && !done && (one || action !== "skip")
      ? {
          companyId,
          planId: plan.id,
          from: form.from,
          ...(one ? { kind: "skip" as const, jobId: one.id } : action === "skip" ? { kind: "resume" as const } : action === "series" ? { kind: "change" as const, cadence: form.cadence as "every_7_days", startTime: form.startTime, arrivalWindowMinutes: Number(form.arrival || "0") } : { kind: action, ...(action === "pause" && form.until ? { until: form.until } : {}) }),
        }
      : "skip",
  );
  const shown = affected?.visits.map((v) => v.id) ?? [];
  if (done) {
    return (
      <div className="grid gap-3" role="status">
        <p className="text-sm font-medium text-strong">{DONE[done.step]}</p>
        {done.notice ? <p className="text-sm text-strong">{done.notice}</p> : null}
        <div>
          <Button variant="primary" size="sm" onClick={onDone}>
            Done
          </Button>
        </div>
      </div>
    );
  }
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (action === "skip" && !one) return;
        void run(async () => {
          const base = { companyId, planId: plan.id, expectedRevision: plan.revision, client };
          const result = one
            ? await skip({ ...base, jobId: one.id })
            : action === "pause"
              ? await pause({ ...base, from: form.from, ...(form.until ? { until: form.until } : {}), shown, reason: form.reason || undefined })
              : action === "end"
                ? await end({ ...base, from: form.from, shown, reason: form.reason })
                : action === "resume"
                  ? await resume(base)
                  : await series({ ...base, from: form.from, shown, cadence: form.cadence as "every_7_days", startTime: form.startTime, arrivalWindowMinutes: Number(form.arrival || "0") });
          setDone({ step, notice: noticeOutcome(result.customerNotice) });
        });
      }}
    >
      {one ? (
        <p className="text-sm text-strong">Skip only {day(one.startsAt, timezone)}. Every other visit stays booked.</p>
      ) : action === "skip" ? (
        <WhichOne visits={affected?.visits} timezone={timezone} onPick={setOne} />
      ) : action === "resume" ? (
        <p className="text-sm text-strong">The plan books its visits again from today, on the same schedule.</p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label={action === "end" ? "Last day of service is before" : "From"}>
              <TextInput type="date" min={today} value={form.from} onChange={set("from")} required />
            </Field>
            {action === "pause" ? (
              <Field label="Resume on (optional)" hint="Empty: until someone resumes it.">
                <TextInput type="date" min={form.from} value={form.until} onChange={set("until")} />
              </Field>
            ) : null}
            {action === "series" ? (
              <>
                <Field label="How often">
                  <Select value={form.cadence} onValueChange={(next) => setValue("cadence", next ?? "")} options={Object.entries(CADENCE_LABELS).map(([id, label]) => ({ value: id, label: label }))} searchable="auto" />
                </Field>
                <Field label="Start time">
                  <TextInput type="time" value={form.startTime} onChange={set("startTime")} />
                </Field>
                <Field label="Arrival window, min">
                  <DurationField value={form.arrival} onChange={(text) => setForm((current) => ({ ...current, arrival: text }))} min={0} max={240} step={15} stepper />
                </Field>
              </>
            ) : null}
          </div>
          {action !== "series" ? (
            <Field label={action === "end" ? "Why it ends" : "Why (optional)"}>
              <TextInput value={form.reason} onChange={set("reason")} maxLength={300} required={action === "end"} />
            </Field>
          ) : null}
          <div className="rounded-xl border border-border bg-muted/30 p-3 text-sm">
            {affected === undefined ? (
              <p data-loading className="text-muted-foreground">Checking the booked visits…</p>
            ) : affected.visits.length ? (
              <>
                <p className="font-medium text-strong">
                  {affected.visits.length} booked visit{affected.visits.length === 1 ? "" : "s"} will be cancelled{action === "series" ? " and booked again on the new series" : ""}:
                </p>
                <ul className="mt-2 grid gap-1.5">
                  {affected.visits.map((v) => (
                    <li key={v.id} className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-strong">{day(v.startsAt, timezone)}</span>
                      <span className="flex items-center gap-2">
                        <StaffingLine staffing={v.staffing} compact />
                        {action !== "series" ? (
                          <button type="button" className="text-xs font-medium text-brand-300 underline-offset-4 hover:underline" disabled={busy} onClick={() => setOne({ id: v.id, startsAt: v.startsAt })}>
                            Skip just this one
                          </button>
                        ) : null}
                      </span>
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="text-strong">No booked visit is affected.</p>
            )}
          </div>
        </>
      )}
      {action === "skip" && !one ? null : (
        <>
          <CrewTold crew={told?.crew} />
          <ClientNoticeChoice preview={told?.client} value={client} onChange={setClient} disabled={busy} />
        </>
      )}
      <FormError message={error} />
      <div className="flex gap-2">
        {action === "skip" && !one ? null : <Button type="submit" variant={step === "end" ? "destructive" : "primary"} loading={busy} disabled={told === undefined || (!one && action !== "resume" && affected === undefined)}>
          {step === "skip" ? "Skip this visit" : step === "pause" ? "Pause the plan" : step === "end" ? "End the plan" : step === "resume" ? "Resume the plan" : "Change this and future visits"}
        </Button>}
        <Button type="button" variant="ghost" onClick={one ? () => setOne(null) : onDone}>
          {one ? "Back" : "Cancel"}
        </Button>
      </div>
    </form>
  );
}

/** The visits this plan has booked, to pick the one to skip. */
function WhichOne({ visits, timezone, onPick }: { visits: { id: Id<"jobs">; startsAt: number; staffing: Parameters<typeof StaffingLine>[0]["staffing"] }[] | undefined; timezone: string; onPick: (visit: { id: Id<"jobs">; startsAt: number }) => void }) {
  if (visits === undefined) return <p data-loading className="text-sm text-muted-foreground">Checking the booked visits…</p>;
  if (!visits.length) return <Notice>Nothing is booked to skip.</Notice>;
  return (
    <ul className="grid gap-2" aria-label="Which visit">
      {visits.map((visit) => (
        <li key={visit.id}>
          <button type="button" onClick={() => onPick({ id: visit.id, startsAt: visit.startsAt })} className={cn("flex min-h-13 w-full cursor-pointer items-center gap-3 rounded-2xl px-4 py-2.5 text-left", PRESS)}>
            <IconTile icon={Clock} className="size-8" />
            <span className="min-w-0 flex-1 font-semibold text-strong">{day(visit.startsAt, timezone)}</span>
            <StaffingLine staffing={visit.staffing} compact />
          </button>
        </li>
      ))}
    </ul>
  );
}
