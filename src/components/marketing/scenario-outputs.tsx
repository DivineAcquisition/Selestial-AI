"use client";

/**
 * What each demonstration scenario leaves behind: a quote, an assignment, an applicant record, a moved visit,
 * a quality review, a campaign package or a follow-up record. The quote is the product's own QuotePreview with
 * fictional data. Nothing here links anywhere or calls anything.
 */
import { useSyncExternalStore } from "react";

import { CalendarCheckIcon, CameraIcon as Camera, CheckCircle2, Circle, Hand, Megaphone, ShieldCheck, UserCheckIcon } from "@/components/icons";
import { QuotePreview, type QuoteView } from "@/components/sales/quote-preview";
import { Badge } from "@/components/ui/badge";
import type { OutputSpec } from "@/lib/marketing/scenarios";
import { cn } from "@/lib/utils";

const DAY = 86_400_000;
const subscribe = () => () => {};

/**
 * Today's date in the visitor's browser, or null while the page is being drawn on the server and hydrated, so a
 * date in an example is never stale and never differs between server and browser.
 */
export function useClientToday(): number | null {
  return useSyncExternalStore(
    subscribe,
    () => Math.floor(Date.now() / DAY) * DAY,
    () => null,
  );
}

/** The demo's quote, in the exact shape the product's quote card reads. Valid for seven days from today. */
export function exampleQuote(today: number): QuoteView {
  return {
    _id: "example",
    kind: "one_time",
    status: "sent",
    service: "Standard clean",
    scope: ["Kitchen counters and appliances wiped", "Bathrooms cleaned and sanitized", "Floors vacuumed and mopped", "Beds made, trash taken out"],
    lines: [
      { label: "Base price", amountCents: 12000 },
      { label: "2 more bedrooms", amountCents: 4000 },
      { label: "1 more bathroom", amountCents: 2500 },
    ],
    first: null,
    firstNote: null,
    cadence: null,
    per: "visit",
    outcome: "price",
    visitCents: 18500,
    firstCents: null,
    totalCents: 18500,
    depositCents: null,
    terms: { payment: "Payment is due when the service is complete.", cancellation: "Tell us at least 24 hours before your appointment if you need to cancel or move it." },
    agreementRequired: false,
    durationMinutes: 210,
    expiresAt: today + 7 * DAY,
    sentAt: null,
    acceptance: null,
    declined: null,
    question: null,
    hash: null,
    createdAt: today,
  } as unknown as QuoteView;
}

const card = "grid gap-3 rounded-2xl border border-border bg-card p-4";
const head = "flex items-center gap-2 text-sm font-semibold text-strong";

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3 border-b border-border py-1.5 text-sm last:border-b-0">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="text-right font-medium text-strong">{value}</dd>
    </div>
  );
}

/** One output. `cursor` is how many steps have finished, so a record can fill in as the work moves. */
export function ScenarioOutput({ output, cursor }: { output: OutputSpec; cursor: number }) {
  const today = useClientToday();

  switch (output.kind) {
    case "quote":
      return today === null ? <div className="h-[26rem] rounded-2xl border border-border bg-card" aria-hidden /> : <QuotePreview quote={exampleQuote(today)} company="Alpha Cleaning" timezone="America/Chicago" />;

    case "assignment": {
      const covered = cursor >= 5;
      return (
        <div className={card}>
          <p className={head}>
            <CalendarCheckIcon className={cn("size-4", covered ? "text-success" : "text-warning-foreground")} aria-hidden />
            {output.visit} · {output.address}
          </p>
          <ol className="grid gap-2">
            {output.candidates.map((candidate, index) => {
              const state = index === 0 && covered ? "Accepted" : index === 0 && cursor < 3 ? "First choice" : candidate.state;
              return (
                <li key={candidate.name} className={cn("flex items-center justify-between gap-3 rounded-lg border px-3 py-2", index === 0 && covered ? "border-success/40 bg-success/[0.06]" : "border-border bg-background")}>
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-strong">
                      {index + 1}. {candidate.name}
                    </span>
                    <span className="block truncate text-xs text-muted-foreground">{candidate.detail}</span>
                  </span>
                  <Badge variant={state === "Accepted" ? "success" : state === "Offered" ? "info" : "outline"} size="sm">
                    {state}
                  </Badge>
                </li>
              );
            })}
          </ol>
          <p className={cn("text-sm", covered ? "text-strong" : "text-muted-foreground")}>{covered ? output.accepted : "Waiting for an acceptance"}</p>
        </div>
      );
    }

    case "applicant": {
      // Stages fill in as the steps they belong to finish: application (2), requirements (3), interview (4), decision (5), onboarding (6).
      const reached = [cursor >= 2, cursor >= 3, cursor >= 4, cursor >= 5, cursor >= 6];
      return (
        <div className={card}>
          <div className="flex items-center justify-between gap-3">
            <p className={head}>
              <UserCheckIcon className="size-4 text-[#5126c7]" aria-hidden />
              {output.name}
            </p>
            <span className="text-xs text-muted-foreground">{output.role}</span>
          </div>
          <ol className="grid gap-1.5">
            {output.stages.map((stage, index) => {
              const decision = index === 3;
              const done = reached[index];
              const label = decision && done ? output.decision : stage;
              return (
                <li key={stage} className={cn("flex items-center gap-2 text-sm", done ? "text-strong" : "text-muted-foreground")}>
                  {done ? <CheckCircle2 className="size-4 text-success" aria-hidden /> : decision ? <Hand className="size-4 text-warning-foreground" aria-hidden /> : <Circle className="size-4" aria-hidden />}
                  {label}
                </li>
              );
            })}
          </ol>
        </div>
      );
    }

    case "reschedule": {
      const moved = cursor >= 5;
      return (
        <div className={card}>
          <p className={head}>
            <CalendarCheckIcon className={cn("size-4", moved ? "text-success" : "text-[#5126c7]")} aria-hidden />
            {output.client} · {output.service}
          </p>
          <div className="grid grid-cols-2 gap-2">
            <div className="rounded-lg border border-border bg-background px-3 py-2">
              <p className="text-[11px] text-muted-foreground">Was</p>
              <p className={cn("text-sm font-medium", moved ? "text-muted-foreground line-through" : "text-strong")}>{output.from}</p>
            </div>
            <div className={cn("rounded-lg border px-3 py-2", moved ? "border-success/40 bg-success/[0.06]" : "border-dashed border-border")}>
              <p className="text-[11px] text-muted-foreground">Now</p>
              <p className="text-sm font-medium text-strong">{moved ? output.to : "Choosing a time"}</p>
            </div>
          </div>
          <ul className="grid gap-1 text-sm">
            {output.unchanged.map((line) => (
              <li key={line} className="flex items-center gap-2 text-strong">
                <CheckCircle2 className="size-4 text-success" aria-hidden />
                {line}
              </li>
            ))}
          </ul>
        </div>
      );
    }

    case "quality": {
      return (
        <div className={card}>
          <p className={head}>
            <ShieldCheck className="size-4 text-[#5126c7]" aria-hidden />
            {output.visit}
          </p>
          <dl>
            <Row label="Checklist" value={output.checklist} />
            <Row label="Required photos" value={`${output.photos.filter((photo) => cursor > photo.arrivesAt).length} of ${output.photos.length}`} />
          </dl>
          <ul className="grid grid-cols-2 gap-2">
            {output.photos.map((photo) => {
              const has = cursor > photo.arrivesAt;
              return (
                <li key={photo.label} className={cn("grid aspect-[4/3] place-items-center rounded-lg border text-center text-xs", has ? "border-success/40 bg-success/[0.06] text-strong" : "border-dashed border-warning/60 bg-warning/[0.06] text-warning-foreground")}>
                  <span className="grid justify-items-center gap-1 px-2">
                    <Camera className="size-5" aria-hidden />
                    {photo.label}
                    <span className="font-medium">{has ? "Received" : "Missing"}</span>
                  </span>
                </li>
              );
            })}
          </ul>
          <p className="rounded-lg border border-border bg-background px-3 py-2 text-xs leading-relaxed text-muted-foreground">{output.note}</p>
        </div>
      );
    }

    case "campaign":
      return (
        <div className={card}>
          <p className={head}>
            <Megaphone className="size-4 text-[#5126c7]" aria-hidden />
            {output.name}
          </p>
          <dl>
            {output.rows.map((row) => (
              <Row key={row.label} label={row.label} value={row.value} />
            ))}
          </dl>
          <ul className="grid gap-1 text-sm">
            {output.checks.map((check, index) => (
              <li key={check} className={cn("flex items-center gap-2", cursor >= 3 + Math.min(index, 1) ? "text-strong" : "text-muted-foreground")}>
                {cursor >= 3 + Math.min(index, 1) ? <CheckCircle2 className="size-4 text-success" aria-hidden /> : <Circle className="size-4" aria-hidden />}
                {check}
              </li>
            ))}
          </ul>
          <p className="rounded-lg border border-border bg-background px-3 py-2 text-xs font-medium text-strong">{output.never}</p>
        </div>
      );

    case "reactivation":
      return (
        <div className={card}>
          <p className={head}>
            <UserCheckIcon className="size-4 text-[#5126c7]" aria-hidden />
            {output.customer}
          </p>
          <dl>
            {output.rows.map((row) => (
              <Row key={row.label} label={row.label} value={row.value} />
            ))}
            <Row label="Return offer" value={output.offer} />
          </dl>
          <p className={cn("text-sm", cursor >= 5 ? "text-strong" : "text-muted-foreground")}>{cursor >= 5 ? "Replied yes · recurring plan to book" : cursor >= 4 ? "Offer sent · waiting for a reply" : "Offer prepared"}</p>
        </div>
      );
  }
}
