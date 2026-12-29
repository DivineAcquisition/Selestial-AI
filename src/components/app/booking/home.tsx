"use client";

/**
 * Growth → Sales → Booking Forms: every booking experience, the bookings coming through them, and the
 * shared booking rules. The page is titled Booking Experiences; the tab keeps its name and address.
 */
import { Buildings, CalendarCheck, Copy, House, Megaphone, Plus, Repeat, Sparkle, Warning } from "@phosphor-icons/react";
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { Notice } from "@/components/app/services/shared";
import { Badge } from "@/components/ui/badge";
import { useConfirm } from "@/components/ui/fields/confirm";
import { buttonVariants } from "@/components/ui/button-variants";
import { copiedLabel, copyText } from "@/lib/app/clipboard";
import { openInNewTab } from "@/lib/app/new-tab";
import { EmptyState } from "@/components/app/agentic";
import { ActionMenu, type MenuAction } from "@/components/app/clients/menu";
import { Door, Doors, Headline } from "@/components/app/one-answer";
import { ArchiveIcon, ClipboardList, Settings2 } from "@/components/icons";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { EXPERIENCE_KINDS, KIND_LABELS, type ExperienceKind } from "../../../../convex/lib/booking/definition";
import { BookingRules } from "./rules";
import { StepPhone } from "./step-phone";
import { Checkbox } from "@/components/ui/selection";

const ROOT = "/app/agents/sales/booking-forms";
const KIND_ICONS: Record<ExperienceKind, React.ReactNode> = {
  residential: <House aria-hidden className="size-5" weight="duotone" />,
  commercial: <Buildings aria-hidden className="size-5" weight="duotone" />,
  short_term_rental: <CalendarCheck aria-hidden className="size-5" weight="duotone" />,
  recurring: <Repeat aria-hidden className="size-5" weight="duotone" />,
  campaign: <Megaphone aria-hidden className="size-5" weight="duotone" />,
};
const STATUS: Record<string, { label: string; variant: "success" | "outline" | "warning" }> = { published: { label: "Published", variant: "success" }, draft: { label: "Draft", variant: "outline" }, unpublished: { label: "Unpublished", variant: "warning" }, archived: { label: "Archived", variant: "outline" } };
const SESSION_WORDS: Record<string, string> = { active: "In progress", requested: "Request sent", confirmed: "Confirmed", needs_attention: "Needs a person", abandoned: "Stopped", expired: "Link ended", cancelled: "Cancelled" };
const STEP_WORDS: Record<string, string> = { location: "location", size: "size", service: "service and time", details: "details", checkout: "checkout", confirmation: "confirmation" };

export function BookingFormsHome() {
  const { companyId, role } = useCompany();
  const overview = useQuery(api.bookingExperiences.overview, { companyId });
  const params = useSearchParams();
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const panel = params.get("panel");
  // Open by itself while a paid booking needs a person, until someone closes it.
  const [sessions, setSessions] = useState<boolean | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const canDraft = role === "owner" || role === "manager";

  const archived = overview?.archived ?? [];
  const experiences = overview?.experiences ?? [];
  const live = experiences.filter((x) => x.status === "published").length;
  const booked = experiences.reduce((sum, x) => sum + x.confirmed, 0);
  const requests = experiences.reduce((sum, x) => sum + x.requests, 0);
  const total = booked + requests;
  const showSessions = sessions ?? (overview?.needsAttention ?? 0) > 0;
  return (
    <div className="grid gap-5">
      <Headline
        className="mb-0"
        over="Booking Forms, the last 30 days"
        title={overview === undefined ? "Your booking forms" : experiences.length === 0 ? "Let customers book themselves." : total === 0 ? (live ? "No one has booked yet." : "No form is live yet.") : booked ? `${booked} booked ${booked === 1 ? "itself" : "themselves"}.` : `${requests} sent a request.`}
        actions={
          canDraft ? (
            <button type="button" onClick={() => setCreating(true)} className={buttonVariants({ variant: "primary" })}>
              <Plus aria-hidden /> New form
            </button>
          ) : null
        }
      />

      {panel === "rules" ? <BookingRules onClose={() => router.push(ROOT)} /> : null}

      {overview === undefined ? (
        <div className="grid gap-4 @2xl/main:grid-cols-2 @5xl/main:grid-cols-3" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-96 animate-pulse rounded-[1.75rem] bg-muted motion-reduce:animate-none" />
          ))}
        </div>
      ) : (
        <>
          {overview.needsAttention > 0 ? (
            <Notice tone="warning" title={`${overview.needsAttention} paid booking${overview.needsAttention === 1 ? "" : "s"} need${overview.needsAttention === 1 ? "s" : ""} a person`}>
              The customer paid but the booking couldn&apos;t be confirmed. Each has a task in Approvals with what happened.
            </Notice>
          ) : null}
          {!overview.handle && canDraft ? (
            <Notice tone="info" title="Choose your booking address">
              Your pages will live at {overview.linkBase}
              <em>your-name</em>/…{" "}
              <Link href={`${ROOT}?panel=rules`} className="font-medium text-brand-300 hover:underline">
                Set it in the booking rules
              </Link>
              .
            </Notice>
          ) : null}
          {!overview.plan ? <Notice tone="warning" title="Publishing needs an active plan">Booking pages come with your Selestial plan. Choose a plan in Settings to publish.</Notice> : null}
          {experiences.length === 0 ? (
            <EmptyState title="No booking forms yet" action={canDraft ? <button type="button" onClick={() => setCreating(true)} className={buttonVariants({ variant: "primary", size: "sm" })}><Plus aria-hidden /> Create your first</button> : undefined} detail="Start from a residential booking, a commercial walkthrough request, a short-term rental turnover, recurring enrollment or a campaign page. Each starts from the services you have published." />
          ) : (
            <ul className="grid gap-4 @2xl/main:grid-cols-2 @5xl/main:grid-cols-3">
              {experiences.map((x) => (
                <ExperienceCard key={x.id} x={x} company={overview.companyName} canDraft={canDraft} />
              ))}
            </ul>
          )}
          <Doors label="More for booking forms" className="@2xl/main:grid-cols-2">
            <Door icon={ClipboardList} title="Recent bookings" detail="From your forms, and where each stands" flag={overview.needsAttention > 0 ? `${overview.needsAttention} need a person` : null} onPress={() => setSessions(!showSessions)} expanded={showSessions} current={showSessions} />
            <Door icon={Settings2} title="Booking rules" detail="For every form: address, times, deposits, agreements" href={panel === "rules" ? ROOT : `${ROOT}?panel=rules`} current={panel === "rules"} />
            {archived.length ? <Door icon={ArchiveIcon} title="Archived forms" detail={`${archived.length} taken out of this list, and restorable`} onPress={() => setShowArchived(!showArchived)} expanded={showArchived} current={showArchived} /> : null}
          </Doors>
          {showSessions ? <Sessions /> : null}
          {showArchived && archived.length ? <ArchivedForms rows={archived} /> : null}
          <WaitlistCard />
        </>
      )}
      <NewExperience open={creating} onClose={() => setCreating(false)} />
    </div>
  );
}

type Overview = FunctionReturnType<typeof api.bookingExperiences.overview>;
type Experience = Overview["experiences"][number];

function ExperienceCard({ x, company, canDraft }: { x: Experience; company: string; canDraft: boolean }) {
  const { companyId } = useCompany();
  const duplicate = useMutation(api.bookingExperiences.duplicate);
  const archive = useMutation(api.bookingExperiences.archive);
  const { ask, element: confirmDialog } = useConfirm();
  const copying = useRun();
  const router = useRouter();
  const status = STATUS[x.status] ?? STATUS.draft;
  const [copied, setCopied] = useState<"idle" | "copied" | "failed">("idle");
  const finished = x.confirmed + x.requests;
  const share = x.started ? Math.min(100, Math.round((finished / x.started) * 100)) : 0;
  const more: MenuAction[] = [
    ...(x.url ? [{ label: "Open the form", onSelect: () => void openInNewTab(async () => x.url) }] : []),
    ...(canDraft
      ? [
          {
            label: copying.busy ? "Duplicating…" : "Duplicate",
            disabled: copying.busy,
            onSelect: () =>
              void copying.run(async () => {
                const id = await duplicate({ companyId, experienceId: x.id });
                router.push(`${ROOT}/${id}`);
              }),
          },
        ]
      : []),
    // A form customers have used is archived from its Publish dialog, by the Owner.
    ...(canDraft && x.status === "draft"
      ? [
          {
            label: "Remove draft",
            danger: true,
            onSelect: () =>
              void ask({
                title: `Remove “${x.name}”?`,
                body: "It leaves this list and moves to Archived forms, where you can restore it. It was never published, so no customer is affected.",
                confirmLabel: "Remove draft",
                cancelLabel: "Keep it",
                tone: "danger",
                action: () => archive({ companyId, experienceId: x.id, archived: true }),
              }),
          },
        ]
      : []),
  ];
  return (
    <li className="group relative flex min-w-0 flex-col overflow-hidden rounded-[1.75rem] border border-border bg-card shadow-(--elevation-xs) transition-shadow hover:shadow-[0_18px_32px_-22px_rgb(43_24_102/.6)] motion-reduce:transition-none">
      <div className="flex h-60 justify-center overflow-hidden pt-7" style={{ background: `linear-gradient(150deg, color-mix(in srgb, ${x.brandColor} 16%, white), color-mix(in srgb, ${x.brandColor} 42%, white))` }}>
        <StepPhone step="location" title={x.first?.title ?? x.name} subtitle={x.first?.subtitle} button={x.first?.button} company={company} color={x.brandColor} width={208} />
      </div>
      <div className="flex flex-1 flex-col p-5">
        <div className="flex items-start justify-between gap-3">
          <Link href={`${ROOT}/${x.id}`} className="min-w-0 font-heading text-lg leading-tight font-semibold tracking-[-0.025em] text-strong after:absolute after:inset-0 after:rounded-[1.75rem] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-brand-500">
            {x.name}
          </Link>
          <Badge variant={status.variant}>{status.label}</Badge>
        </div>
        <p className="mt-0.5 text-sm text-muted-foreground">
          {x.kindLabel} · {x.mode === "instant" ? "books instantly" : "sends a request"} · {x.services} service{x.services === 1 ? "" : "s"}
        </p>
        {x.started || finished ? (
          <div className="mt-4 flex items-end gap-3.5">
            <span className="font-heading text-4xl leading-none font-semibold tracking-[-0.05em] text-strong tabular-nums">{finished}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm text-muted-foreground">
                {x.confirmed ? "booked" : ""}
                {x.confirmed && x.requests ? `, ${x.requests} as a request` : x.requests ? "requests" : x.confirmed ? "" : "finished"}, of {x.started} who started
              </span>
              <span aria-hidden className="mt-1.5 block h-2 overflow-hidden rounded-full bg-muted">
                <span className="block h-full rounded-full" style={{ width: `${finished ? Math.max(3, share) : 0}%`, background: x.brandColor }} />
              </span>
            </span>
          </div>
        ) : (
          <p className="mt-4 text-sm text-muted-foreground">{x.url ? "Nobody has started it in the last 30 days." : "Not live yet, so nobody can open it."}</p>
        )}
        {x.draftDiffers && x.publishedVersion ? <p className="mt-3 text-sm font-medium text-warning-foreground">Draft has unpublished changes</p> : null}
        <div className="relative z-10 mt-auto flex items-center gap-2 pt-5">
          {x.url ? (
            <button type="button" onClick={async () => { setCopied((await copyText(x.url!)) ? "copied" : "failed"); window.setTimeout(() => setCopied("idle"), 2000); }} className={cn(buttonVariants({ variant: "secondary" }), "flex-1")}>
              <Copy aria-hidden /> <span aria-live="polite">{copiedLabel(copied, "Copy link")}</span>
            </button>
          ) : null}
          <Link href={`${ROOT}/${x.id}`} className={cn(buttonVariants({ variant: x.url ? "outline" : "primary" }), !x.url && "flex-1")}>
            {canDraft ? (x.url ? "Edit" : "Finish it") : "Look"}
            <span className="sr-only"> {x.name}</span>
          </Link>
          {more.length ? <ActionMenu label={`More for ${x.name}`} actions={more} /> : null}
        </div>
        {copying.error ? <FormError message={`Not duplicated: ${copying.error}`} /> : null}
      </div>
      {confirmDialog}
    </li>
  );
}

/** Forms taken out of the list. A draft is anyone's who can draft; one that was published is the Owner's to bring back. */
/** People who asked to hear when their ZIP code is served, by ZIP code. Nothing is sent from here: it shows where to grow. */
function WaitlistCard() {
  const { companyId, role } = useCompany();
  const waiting = useQuery(api.bookingExperiences.waitlist, { companyId });
  const leave = useMutation(api.bookingExperiences.leaveWaitlist);
  const { busy, error, run } = useRun();
  if (!waiting?.total) return null;
  return (
    <section className="rounded-2xl border border-border bg-card p-4">
      <h2 className="font-heading text-base tracking-tight text-strong">Waitlist outside your area</h2>
      <p className="text-sm text-muted-foreground">
        {waiting.total} {waiting.total === 1 ? "person" : "people"} asked to hear if you serve their ZIP code: {waiting.areas.slice(0, 6).map((a) => `${a.postalCode} (${a.count})`).join(", ")}
        {waiting.areas.length > 6 ? ` and ${waiting.areas.length - 6} more` : ""}. They aren&apos;t customers, and this isn&apos;t permission for marketing.
      </p>
      <FormError message={error} />
      {waiting.people.length ? (
        <details className="mt-2">
          <summary className="cursor-pointer text-sm font-medium text-brand-300">See their addresses</summary>
          <ul className="mt-2 divide-y divide-border">
            {waiting.people.map((person) => (
              <li key={person.id} className="flex items-center justify-between gap-3 py-2 text-sm">
                <span className="min-w-0">
                  <span className="block truncate text-strong">{person.email}</span>
                  <span className="text-muted-foreground">{person.postalCode}</span>
                </span>
                {role === "owner" || role === "manager" ? (
                  <button type="button" disabled={busy} onClick={() => void run(() => leave({ companyId, id: person.id }))} className={buttonVariants({ variant: "ghost", size: "xs" })}>
                    Remove
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

function ArchivedForms({ rows }: { rows: Overview["archived"] }) {
  const { companyId, role } = useCompany();
  const archive = useMutation(api.bookingExperiences.archive);
  const { busy, error, run } = useRun();
  return (
    <section className="rounded-2xl border border-border bg-card p-4">
      <h2 className="font-heading text-base tracking-tight text-strong">Archived forms</h2>
      <p className="text-sm text-muted-foreground">Customers can&apos;t open these. A restored form comes back unpublished.</p>
      <FormError message={error} />
      <ul className="mt-3 divide-y divide-border">
        {rows.map((row) => (
          <li key={row.id} className="flex items-center justify-between gap-3 py-2.5">
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium text-strong">{row.name}</span>
              <span className="block text-sm text-muted-foreground">
                {row.kindLabel} · {row.everPublished ? "was published" : "draft"} · archived {new Date(row.archivedAt).toLocaleDateString([], { month: "short", day: "numeric" })}
              </span>
            </span>
            {role === "owner" || (role === "manager" && !row.everPublished) ? (
              <button type="button" disabled={busy} onClick={() => void run(() => archive({ companyId, experienceId: row.id, archived: false }))} className={buttonVariants({ variant: "outline", size: "sm" })}>
                Restore<span className="sr-only"> {row.name}</span>
              </button>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}

function NewExperience({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { companyId } = useCompany();
  const create = useMutation(api.bookingExperiences.create);
  const router = useRouter();
  const { busy, error, run } = useRun();
  return (
    <Modal open={open} onClose={onClose} title="New booking form" description="Each starts from the reference booking layout and your published services. You can change everything before publishing.">
      <div className="grid gap-2">
        {EXPERIENCE_KINDS.map((kind) => (
          <button
            key={kind}
            type="button"
            disabled={busy}
            onClick={() =>
              void run(async () => {
                const id = await create({ companyId, kind });
                router.push(`${ROOT}/${id}`);
              })
            }
            className="flex items-start gap-3 rounded-xl border border-border bg-card p-3 text-left transition-colors hover:border-brand-500/50 hover:bg-brand-500/[0.04] disabled:opacity-60"
          >
            <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-brand-500/10 text-brand-300">{KIND_ICONS[kind]}</span>
            <span>
              <span className="block text-sm font-medium text-strong">{KIND_LABELS[kind].label}</span>
              <span className="block text-sm text-muted-foreground">{KIND_LABELS[kind].blurb}</span>
            </span>
          </button>
        ))}
        <FormError message={error} />
      </div>
    </Modal>
  );
}

type Confirming = { id: Id<"bookingSessions">; name: string; asked: string; date: string; minute: number; /** The second of two visits sold together. */ followUp?: { date: string; minute: number } };
const clockValue = (minute: number) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;

/** Settles the time of a booking that is already paid: the one the customer asked for, or another they agreed to. */
function ConfirmTime({ row, onDone }: { row: Confirming; onDone: () => void }) {
  const { companyId } = useCompany();
  const confirm = useMutation(api.bookingExperiences.confirmTime);
  const { busy, error, run } = useRun();
  const [date, setDate] = useState(row.date);
  const [time, setTime] = useState(clockValue(row.minute));
  const [secondDate, setSecondDate] = useState(row.followUp?.date ?? "");
  const [secondTime, setSecondTime] = useState(row.followUp ? clockValue(row.followUp.minute) : "");
  const moved = date !== row.date || time !== clockValue(row.minute) || (row.followUp !== undefined && (secondDate !== row.followUp.date || secondTime !== clockValue(row.followUp.minute)));
  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        const [hours, minutes] = time.split(":").map(Number);
        void run(async () => {
          const [secondHours, secondMinutes] = secondTime.split(":").map(Number);
          await confirm({ companyId, sessionId: row.id, date, minute: hours! * 60 + minutes!, ...(row.followUp ? { followUp: { date: secondDate, minute: secondHours! * 60 + secondMinutes! } } : {}) });
          onDone();
        });
      }}
    >
      <p className="text-sm text-muted-foreground">{row.name} asked for {row.asked} and already paid, but that time couldn&apos;t be kept. This makes the visit, sends them the confirmation, and passes it to Dispatch to find a cleaner.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label={row.followUp ? "First visit" : "Date"}><TextInput type="date" required value={date} onChange={(event) => setDate(event.target.value)} /></Field>
        <Field label="Start time" hint="On your company's clock."><TextInput type="time" required value={time} onChange={(event) => setTime(event.target.value)} /></Field>
        {row.followUp ? (
          <>
            <Field label="Second visit"><TextInput type="date" required value={secondDate} onChange={(event) => setSecondDate(event.target.value)} /></Field>
            <Field label="Start time" hint="Both visits are made together."><TextInput type="time" required value={secondTime} onChange={(event) => setSecondTime(event.target.value)} /></Field>
          </>
        ) : null}
      </div>
      {moved ? <Notice tone="warning" title="Agree this with the customer first">It isn&apos;t the time they asked for.</Notice> : null}
      <FormError message={error} />
      <button type="submit" disabled={busy || !date || !time} className={buttonVariants({ size: "sm" })}>{busy ? "Confirming…" : "Confirm time"}</button>
    </form>
  );
}

function Sessions() {
  const { companyId, role } = useCompany();
  const rows = useQuery(api.bookingExperiences.sessions, { companyId });
  const recover = useMutation(api.bookingExperiences.sendRecovery);
  const revoke = useMutation(api.bookingExperiences.revokeLink);
  const [showTests, setShowTests] = useState(false);
  const [confirming, setConfirming] = useState<Confirming | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { error, run } = useRun();
  const canAct = role === "owner" || role === "manager";
  if (rows === undefined) return <div className="h-40 animate-pulse rounded-2xl bg-muted motion-reduce:animate-none" />;
  const shown = rows.filter((r) => r.test === showTests);
  return (
    <section className="rounded-2xl border border-border bg-card p-4">
      <header className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-heading text-base tracking-tight text-strong">Recent bookings</h2>
          <p className="text-sm text-muted-foreground">Each state is kept apart: paid isn&apos;t confirmed, and confirmed isn&apos;t a cleaner accepting.</p>
        </div>
        <label className="flex items-center gap-2 text-sm text-muted-foreground">
          <Checkbox checked={showTests} onCheckedChange={(checked) => setShowTests(checked)} /> Test bookings
        </label>
      </header>
      {notice ? <Notice tone="info" title={notice} className="mb-3">{" "}</Notice> : null}
      <FormError message={error} />
      <Modal open={confirming !== null} onClose={() => setConfirming(null)} title="Confirm the time">
        {confirming ? <ConfirmTime key={confirming.id} row={confirming} onDone={() => { setConfirming(null); setNotice("The time is confirmed and the visit is made."); }} /> : null}
      </Modal>
      {shown.length === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">No {showTests ? "test " : ""}bookings yet.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[720px] text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                <th className="py-2 pr-3 font-medium">Customer</th>
                <th className="py-2 pr-3 font-medium">Where it stands</th>
                <th className="py-2 pr-3 font-medium">Time</th>
                <th className="py-2 pr-3 font-medium">Payment</th>
                <th className="py-2 pr-3 font-medium">Source</th>
                <th className="py-2 font-medium" />
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className="border-t border-border align-top">
                  <td className="py-2 pr-3">
                    <span className="block font-medium text-strong">{r.name ?? "Not given yet"}</span>
                    {r.totalCents ? <span className="text-xs text-muted-foreground">${(r.totalCents / 100).toFixed(2)}</span> : null}
                  </td>
                  <td className="py-2 pr-3">
                    <span className={cn("inline-flex items-center gap-1 text-strong", (r.status === "needs_attention" || r.confirmTime) && "text-warning-foreground")}>
                      {r.status === "needs_attention" || r.confirmTime ? <Warning aria-hidden className="size-4" /> : null}
                      {r.status === "active" && r.states.payment === "succeeded" ? "Payment received, details needed" : r.status === "active" && r.states.payment === "processing" ? "Payment processing" : r.confirmTime ? "Paid. Needs a time" : (SESSION_WORDS[r.status] ?? r.status)}
                    </span>
                    {r.status === "active" ? <span className="block text-xs text-muted-foreground">Reached {STEP_WORDS[r.step] ?? r.step}</span> : null}
                    {r.blockers.length && r.status !== "confirmed" ? <span className="block max-w-[260px] text-xs text-muted-foreground">{r.blockers[0]}</span> : null}
                  </td>
                  <td className="py-2 pr-3 text-muted-foreground">{r.when ?? "—"}{r.pair ? <span className="block">{r.pair.when ? `Then ${r.pair.when}` : "Second visit not chosen"}</span> : null}<span className="block text-xs">{r.states.capacity === "held" ? "Held" : r.states.capacity === "committed" ? "Reserved" : r.states.capacity === "requested" ? "Preferred only" : r.states.capacity === "expired" ? "Hold ended" : ""}</span></td>
                  <td className="py-2 pr-3 text-muted-foreground">{{ not_required: "None now", pending: "Not started", started: "Started", processing: "Processing", succeeded: "Received", failed: "Didn't go through", simulated: "Simulated" }[r.states.payment] ?? r.states.payment}</td>
                  <td className="py-2 pr-3 text-muted-foreground">{r.campaign ? `${r.source ?? ""} · ${r.campaign}` : (r.source ?? "Direct")}</td>
                  <td className="py-2 text-right">
                    <span className="flex flex-wrap justify-end gap-1">
                      {canAct && r.confirmTime ? (
                        <button type="button" onClick={() => setConfirming({ id: r.id, name: r.name ?? "this customer", asked: [r.when, r.pair?.when].filter(Boolean).join(" and "), ...r.confirmTime! })} className={buttonVariants({ size: "xs" })}>
                          Confirm time
                        </button>
                      ) : null}
                      {r.jobId ? (
                        <Link href={`/app/agents/dispatch/dispatch-board?open=${r.jobId}`} className={buttonVariants({ variant: "outline", size: "xs" })}>
                          Visit
                        </Link>
                      ) : null}
                      {r.invoiceId && role === "owner" ? (
                        <Link href={`/app/finance?tab=invoices&invoice=${r.invoiceId}`} className={buttonVariants({ variant: "outline", size: "xs" })}>
                          Invoice
                        </Link>
                      ) : null}
                      {canAct && r.canRecover ? (
                        <button type="button" onClick={() => void run(async () => { const res = await recover({ companyId, sessionId: r.id }); setNotice(res.status === "queued" || res.status === "held" ? "Reminder queued." : `Not sent: ${res.problem ?? "the sending rules refused it."}`); })} className={buttonVariants({ variant: "secondary", size: "xs" })}>
                          <Sparkle aria-hidden /> Send reminder
                        </button>
                      ) : null}
                      {canAct && !r.test && (r.status === "active" || r.status === "confirmed") ? (
                        <button type="button" onClick={() => void run(async () => { await revoke({ companyId, sessionId: r.id }); setNotice("The customer's link was ended."); })} className={buttonVariants({ variant: "ghost", size: "xs" })}>
                          End link
                        </button>
                      ) : null}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
