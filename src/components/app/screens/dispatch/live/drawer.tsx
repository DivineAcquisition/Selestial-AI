"use client";

import { InputNotice } from "@/lib/app/request-error";

/**
 * One visit's drawer on Live Jobs: Visit, Progress, Quality and Activity. Everything here comes from
 * api.fieldOps.visit, which already applies permissions (the way in, time records and money are for Owners
 * and Managers; pay amounts for the Owner). Each action names what it does and what it does not.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useId, useState, type ReactNode } from "react";

import { canManage, useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { FormError, TextInput, useRun } from "@/components/app/form";
import { useNow } from "@/components/app/use-now";
import { AreaHeader, ProgressSummary, StateMark } from "@/components/checklists/areas";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { clock, dayName, durationLabel, localDate, zonedInstant } from "@/lib/app/format";
import { groupAreas, OUTCOME_WORDS, reviewedWords, totalsOf } from "@/lib/app/areas";
import { cn } from "@/lib/utils";

import { api } from "../../../../../../convex/_generated/api";
import type { Id } from "../../../../../../convex/_generated/dataModel";
import { arrivalLabel } from "../shared";
import { CrewMember } from "./crew";
import { MessageHistory } from "./messages";
import { ASSIGNMENT_WORDS, CLEANER_PAY_WORDS, CUSTOMER_WORDS, EXECUTION_WORDS, OWNER_WORDS, PAYMENT_WORDS, QUALITY_LOOK, type Owner, type Tone } from "./logic";
import { copiedLabel, useCopy } from "@/lib/app/clipboard";

export type VisitData = FunctionReturnType<typeof api.fieldOps.visit>;
type Tab = "visit" | "progress" | "quality" | "activity";
const TABS: { id: Tab; label: string }[] = [
  { id: "visit", label: "Visit" },
  { id: "progress", label: "Progress" },
  { id: "quality", label: "Quality" },
  { id: "activity", label: "Activity" },
];

const TONE_BADGE: Record<Tone, "outline" | "info" | "success" | "warning" | "error"> = { neutral: "outline", info: "info", success: "success", warning: "warning", danger: "error" };

export function QualityBadge({ state }: { state: keyof typeof QUALITY_LOOK }) {
  const look = QUALITY_LOOK[state];
  return (
    <Badge variant={TONE_BADGE[look.tone]} size="sm">
      Quality: {look.label}
    </Badge>
  );
}

export function OwnerChip({ owner }: { owner: string }) {
  return <span className="inline-flex h-5 items-center rounded-md border border-brand-500/30 bg-brand-950 px-1.5 text-2xs font-semibold text-brand-300">{OWNER_WORDS[owner as Owner] ?? owner}</span>;
}

/** How many are required, and of whom: the crew together, or each cleaner. */
const needed = (count: number, each: boolean | undefined) => (count === 0 ? "" : each ? ` (${count} required from each cleaner)` : ` of ${count} required`);

function CopyLinkButton({ url }: { url: string }) {
  const { state, copy } = useCopy();
  return (
    <Button variant="outline" size="xs" onClick={() => void copy(url)}>
      {copiedLabel(state, "Copy")}
    </Button>
  );
}

function Section({ title, children, aside }: { title: string; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="grid gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <h3 className="text-xs font-semibold text-muted-foreground">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-lg bg-muted px-2.5 py-1.5">
      <dt className="text-2xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-medium text-strong">{children}</dd>
    </div>
  );
}

export function VisitDrawer({ jobId, onClose, className }: { jobId: Id<"jobs">; onClose: () => void; className?: string }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const data = useQuery(api.fieldOps.visit, now ? { companyId, jobId, asOf: now } : "skip");
  const [tab, setTab] = useState<Tab>("visit");
  const base = useId();

  if (data === undefined) {
    return (
      <div className={cn("grid gap-3 p-4", className)}>
        <Skeleton className="h-6 w-2/3" />
        <Skeleton className="h-40" />
      </div>
    );
  }
  const row = data.row;
  return (
    <div className={cn("flex min-h-0 flex-col", className)}>
      <header className="grid gap-1 border-b border-border px-4 pt-4 pb-3">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h2 className="truncate text-base font-semibold text-strong">
              {row.customer ?? "Unknown customer"} · {row.serviceType}
            </h2>
            <p className="text-xs text-muted-foreground">
              {dayName(row.startsAt, timezone)} · {arrivalLabel(row, timezone)} · ends {clock(row.endsAt, timezone)}
            </p>
          </div>
          <Button variant="ghost" size="xs" onClick={onClose} aria-label="Close the visit">
            Close
          </Button>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Badge variant="outline" size="sm">
            {EXECUTION_WORDS[row.field.dims.execution]}
          </Badge>
          <QualityBadge state={row.field.dims.quality.state} />
          {row.field.attention.length ? (
            <Badge variant="warning" size="sm">
              Needs attention
            </Badge>
          ) : null}
        </div>
      </header>
      <div role="tablist" aria-label="Visit details" className="flex gap-1 border-b border-border px-3">
        {TABS.map((t) => (
          <button
            key={t.id}
            id={`${base}-${t.id}`}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            aria-controls={`${base}-${t.id}-panel`}
            onClick={() => setTab(t.id)}
            onKeyDown={(event) => {
              const i = TABS.findIndex((x) => x.id === tab);
              if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
                const next = TABS[(i + (event.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length]!;
                setTab(next.id);
                document.getElementById(`${base}-${next.id}`)?.focus();
              }
            }}
            tabIndex={tab === t.id ? 0 : -1}
            className={cn("-mb-px border-b-2 px-2.5 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-brand-500", tab === t.id ? "border-brand-500 text-strong" : "border-transparent text-muted-foreground hover:text-strong")}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`${base}-${tab}-panel`} aria-labelledby={`${base}-${tab}`} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        {tab === "visit" ? <VisitTab data={data} now={now} timezone={timezone} /> : null}
        {tab === "progress" ? <ProgressTab data={data} timezone={timezone} /> : null}
        {tab === "quality" ? <QualityTab data={data} timezone={timezone} /> : null}
        {tab === "activity" ? <ActivityTab data={data} now={now} timezone={timezone} /> : null}
      </div>
    </div>
  );
}

// ── Visit ───────────────────────────────────────────────────────────────────────────────────────────

function VisitTab({ data, now, timezone }: { data: VisitData; now: number; timezone: string }) {
  const { companyId, role } = useCompany();
  const manager = canManage(role);
  const open = useDetail();
  const locate = useMutation(api.fieldOps.locate);
  const share = useMutation(api.fieldOps.shareVisitLink);
  const { busy, error, run } = useRun();
  const [link, setLink] = useState<{ url: string; expiresAt: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const row = data.row;
  const f = row.field;
  const d = f.dims;
  return (
    <div className="grid gap-5">
      {f.attention.length ? (
        <Section title="Needs attention">
          <ul className="grid gap-1.5">
            {f.attention.map((a) => (
              <li key={a.code + a.words} className="rounded-lg border border-warning/40 bg-warning/5 px-3 py-1.5 text-sm text-strong">
                {a.words}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {data.waiting.length ? (
        <Section title="Waiting on a person">
          <ul className="grid gap-1.5">
            {data.waiting.map((task) => (
              <li key={task.taskId}>
                <button type="button" onClick={() => open({ kind: "task", id: task.taskId })} className="grid w-full gap-0.5 rounded-lg border border-border bg-background px-3 py-2 text-left text-sm hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500">
                  <span className="font-medium text-strong">{task.title}</span>
                  {task.question ? <span className="text-xs leading-relaxed text-muted-foreground">{task.question}</span> : null}
                </button>
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      <Section title="Next">
        {f.next ? (
          <p className="flex flex-wrap items-center gap-2 text-sm text-strong">
            <OwnerChip owner={f.next.owner} />
            {f.next.words}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground">Nothing is waiting on anyone.</p>
        )}
      </Section>
      <Section title="Where it stands">
        <dl className="grid grid-cols-2 gap-2">
          <Fact label="Assignment">{ASSIGNMENT_WORDS[d.assignment] ?? d.assignment}</Fact>
          <Fact label="Execution">{EXECUTION_WORDS[d.execution]}</Fact>
          <Fact label="Quality">{QUALITY_LOOK[d.quality.state].label}</Fact>
          <Fact label="Customer">{CUSTOMER_WORDS[d.customer] ?? d.customer}</Fact>
          {d.payment ? <Fact label="Payment">{PAYMENT_WORDS[d.payment] ?? d.payment}</Fact> : null}
          {d.cleanerPay ? <Fact label="Cleaner pay">{CLEANER_PAY_WORDS[d.cleanerPay] ?? d.cleanerPay}</Fact> : null}
        </dl>
        <p className="text-xs text-muted-foreground">Each is its own record. Completing a visit approves no pay, and a paid invoice says nothing about Quality.</p>
      </Section>
      <Section title={`Crew · ${row.acceptedCrew} of ${row.requiredCrew} accepted`}>
        {row.crew.length === 0 ? (
          <p className="text-sm text-destructive-foreground">
            Nobody is accepted yet{row.offersOut > 0 ? `; ${row.offersOut} ${row.offersOut === 1 ? "offer is" : "offers are"} out` : ""}.
          </p>
        ) : (
          <ul className="grid gap-2">
            {row.crew.map((member) => (
              <CrewMember key={member.assignmentId} job={row} member={member} now={now} timezone={timezone} hold={data.hold} review={data.review.find((entry) => entry.assignmentId === member.assignmentId) ?? null} />
            ))}
          </ul>
        )}
        {row.noShows.length + row.drops.length > 0 ? (
          <p className="text-xs text-muted-foreground">Came off this visit: {[...row.noShows.map((r) => `${r.name} (no-show)`), ...row.drops.map((r) => `${r.name} (could not attend)`)].join(", ")}.</p>
        ) : null}
      </Section>
      <Section title="Property">
        <p className="text-sm text-strong">
          {data.visit.address ? `${data.visit.address.line1}${data.visit.address.line2 ? `, ${data.visit.address.line2}` : ""}, ${data.visit.address.city}, ${data.visit.address.region} ${data.visit.address.postalCode}` : "No address"}
        </p>
        {f.point ? (
          <p className="text-xs text-muted-foreground">On the map from {f.point.source === "census" ? "the US Census address lookup" : "Google address search when the address was entered"}. It is the property’s location, not anyone’s position.</p>
        ) : f.unmapped ? (
          <div className="flex flex-wrap items-center gap-2 text-xs text-warning-foreground">
            <span>Not on the map: {f.unmapped.words}</span>
            {manager && f.unmapped.why !== "address_incomplete" ? (
              <Button
                variant="outline"
                size="xs"
                loading={busy}
                onClick={() =>
                  void run(async () => {
                    const out = await locate({ companyId, propertyIds: [f.propertyId] });
                    setNote(out.queued ? "Looking it up now. The map updates when it is found." : "Nothing to look up right now: it was tried recently or the address is incomplete.");
                  })
                }
              >
                Locate
              </Button>
            ) : null}
          </div>
        ) : null}
        <p className="text-xs text-muted-foreground">Coverage: {f.coverageState === "in" ? `inside ${f.area.label}` : f.coverageState === "out" ? "outside the configured service area" : f.area.label}.</p>
        {data.visit.parking ? <p className="text-sm">Parking: {data.visit.parking}</p> : null}
      </Section>
      {manager ? (
        <Section title="Office only">
          {data.visit.instructions ? <p className="text-sm whitespace-pre-line">Instructions: {data.visit.instructions}</p> : null}
          {data.visit.accessInstructions ? <p className="text-sm whitespace-pre-line">Access: {data.visit.accessInstructions}</p> : null}
          {data.visit.customerAccess ? (
            <p className="text-sm whitespace-pre-line">
              From the customer ({dayName(data.visit.customerAccess.at, timezone)}, {clock(data.visit.customerAccess.at, timezone)}): {data.visit.customerAccess.text}
            </p>
          ) : null}
          {!data.visit.instructions && !data.visit.accessInstructions && !data.visit.customerAccess ? <p className="text-sm text-muted-foreground">No instructions or access details.</p> : null}
          <p className="text-xs text-muted-foreground">Never shown on the map, in previews, or to anyone without Owner or Manager access.</p>
        </Section>
      ) : null}
      {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
      <FormError message={error} />
      {link ? (
        <div className="grid gap-1.5 rounded-lg border border-border bg-muted p-2.5 text-xs">
          <p className="font-medium text-strong">The customer’s visit link</p>
          <TextInput readOnly value={link.url} onFocus={(event) => event.currentTarget.select()} aria-label="The customer's visit link" className="text-xs" />
          <p className="text-muted-foreground">
            Nothing was sent. Share it with the customer yourself. It works until {dayName(link.expiresAt, timezone)} and shows the arrival window, status, prep, a way to send access details, a reschedule request, payment and feedback; nothing internal.
          </p>
          <CopyLinkButton url={link.url} />
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" size="xs" onClick={() => open({ kind: "job", id: row.jobId })}>
          Open the full visit
        </Button>
        {manager && row.status !== "cancelled" ? (
          <Button variant="outline" size="xs" loading={busy} onClick={() => void run(async () => setLink(await share({ companyId, jobId: row.jobId })))}>
            Get the customer’s visit link
          </Button>
        ) : null}
      </div>
    </div>
  );
}

// ── Progress ────────────────────────────────────────────────────────────────────────────────────────

function ProgressTab({ data, timezone }: { data: VisitData; timezone: string }) {
  const p = data.progress;
  const row = data.row;
  const clockWords = (at: number) => clock(at, p.timezone ?? timezone);
  const areas = groupAreas(p.checklist);
  const rules = p.areas ?? [];
  // Asked for and not there yet. A skipped task is an answer, so it is never counted here.
  const missing = p.checklist.filter((item) => item.requiresPhoto && item.state !== "skipped" && !p.photos.some((photo) => photo.itemId === item.id));
  const areaMissing = rules.filter((area) => area.missing);
  const unresolved = rules.filter((area) => area.confirm && !area.outcome);
  const kinds = ["before", "after", "issue"] as const;
  return (
    <div className="grid gap-5">
      <Section title="Checklist" aside={p.checklistVersion ? <span className="text-2xs text-muted-foreground">{p.customized ? `Started from version ${p.checklistVersion.version}, then changed for this visit${p.customized.by ? ` by ${p.customized.by}` : ""}` : `Version ${p.checklistVersion.version}, kept as it was when the visit was booked`}</span> : p.customized ? <span className="text-2xs text-muted-foreground">Changed for this visit{p.customized.by ? ` by ${p.customized.by}` : ""}</span> : null}>
        {p.checklist.length === 0 ? (
          <p className="text-sm text-muted-foreground">No checklist on this visit.</p>
        ) : (
          <div className="grid gap-3">
            <ProgressSummary totals={totalsOf(p.checklist)} testId="office-progress" />
            {unresolved.length ? (
              <p className="rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-sm text-strong" data-testid="areas-unresolved">
                Not confirmed by the crew lead yet: {unresolved.map((area) => area.name).join(", ")}.
              </p>
            ) : null}
            {missing.length || areaMissing.length ? (
              <div className="rounded-lg border border-border bg-muted px-3 py-2 text-sm" data-testid="evidence-missing">
                <p className="font-medium text-strong">Photos still missing</p>
                <ul className="mt-0.5 list-disc pl-4 text-xs text-muted-foreground">
                  {missing.slice(0, 12).map((item) => (
                    <li key={item.id}>{item.label}</li>
                  ))}
                  {missing.length > 12 ? <li>{missing.length - 12} more</li> : null}
                  {areaMissing.map((area) => (
                    <li key={area.key}>
                      {area.name}: {area.missing}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            {areas.map((area, at) => {
              const totals = totalsOf(area.rows.map(({ row: item }) => item));
              const rule = area.id ? rules.find((entry) => entry.key === area.id) : undefined;
              return (
                <section key={area.key} aria-labelledby={`office-area-${at}`} className="overflow-hidden rounded-2xl border border-border bg-card" data-testid="office-area">
                  <AreaHeader id={`office-area-${at}`} name={area.name} over={totals.left === 0 ? "All reviewed" : `${totals.left} left`} count={`${totals.reviewed} of ${totals.total}`} countLabel={reviewedWords(totals)} heading="h4" className="px-3 py-2.5" />
                  <ul className="divide-y divide-border">
                    {area.rows.map(({ row: item }) => (
                      <li key={item.id} data-item={item.id} className="flex items-start gap-2.5 px-3 py-2.5 text-sm">
                        <StateMark state={item.state} />
                        <span className="grid min-w-0 flex-1 gap-0.5">
                          <span className="break-words text-strong">{item.label}</span>
                          <span className="text-xs text-muted-foreground">
                            {item.state === "done" ? "Done" : item.state === "skipped" ? "Skipped" : "Not done yet"}
                            {item.by && item.at ? ` by ${item.by}, ${clockWords(item.at)}` : ""}
                            {item.requiresPhoto ? " · photo required" : ""}
                          </span>
                          {item.skipReason ? <span className="text-xs break-words text-warning-foreground">Reason: {item.skipReason}</span> : null}
                          <Thumbs photos={p.photos.filter((photo) => photo.itemId === item.id)} of={item.label} clockWords={clockWords} />
                        </span>
                      </li>
                    ))}
                  </ul>
                  {rule ? (
                    <div className="grid gap-1.5 border-t border-border bg-muted/50 px-3 py-2.5 text-sm">
                      {rule.confirm ? (
                        <p>
                          <span className="font-medium text-strong">{rule.outcome ? OUTCOME_WORDS[rule.outcome.status] : "Not confirmed yet"}</span>
                          {rule.outcome ? <span className="text-xs text-muted-foreground">{` · ${rule.outcome.by}, ${clockWords(rule.outcome.at)}${rule.outcome.note ? `: ${rule.outcome.note}` : ""}`}</span> : null}
                        </p>
                      ) : null}
                      <p className="text-xs text-muted-foreground">
                        This area&apos;s own photos: {rule.before} before, {rule.after} after
                      </p>
                      <Thumbs photos={p.photos.filter((photo) => photo.areaKey === rule.key)} of={rule.name} clockWords={clockWords} />
                    </div>
                  ) : null}
                </section>
              );
            })}
          </div>
        )}
      </Section>
      <Section title="Photos">
        <p className="text-xs text-muted-foreground">
          Before {row.photos.before}
          {needed(row.photos.requiredBefore, row.photos.perCleaner)} · After {row.photos.after}
          {needed(row.photos.requiredAfter, row.photos.perCleaner)}. Only photos the server received are counted.
        </p>
        {kinds.map((kind) => {
          // A task's and an area's own photos are beside them above.
          const these = p.photos.filter((photo) => photo.kind === kind && !photo.areaKey);
          if (!these.length) return null;
          return (
            <div key={kind} className="grid gap-1">
              <p className="text-xs font-medium text-strong capitalize">{kind === "issue" ? "Issue photos" : `${kind} photos`}</p>
              <Thumbs photos={these} of={null} clockWords={clockWords} />
            </div>
          );
        })}
      </Section>
      <Section title="Issues from the crew">
        {p.reports.length === 0 ? <p className="text-sm text-muted-foreground">None reported.</p> : <Reports data={data} timezone={timezone} />}
      </Section>
      {p.time ? (
        <Section title="Time records">
          <TimeRecords data={data} timezone={timezone} />
        </Section>
      ) : null}
    </div>
  );
}

/** Photos as the crew sent them, each opening in full. */
function Thumbs({ photos, of, clockWords }: { photos: VisitData["progress"]["photos"]; of: string | null; clockWords: (at: number) => string }) {
  if (!photos.length) return null;
  return (
    <ul className="grid grid-cols-3 gap-1.5">
      {photos.map((photo) => (
        <li key={photo.id}>
          {photo.url ? (
            <a href={photo.url} target="_blank" rel="noreferrer" className="block focus-visible:outline-2 focus-visible:outline-brand-500">
              {/* eslint-disable-next-line @next/next/no-img-element -- signed, short-lived storage URLs */}
              <img src={photo.url} alt={`${of ? `${of}: ` : ""}${photo.kind === "item" ? "task" : photo.kind} photo by ${photo.by}, ${clockWords(photo.uploadedAt)}`} className="aspect-square w-full rounded-md object-cover" loading="lazy" />
            </a>
          ) : (
            <span className="grid aspect-square place-items-center rounded-md bg-muted text-2xs text-muted-foreground">Unavailable</span>
          )}
        </li>
      ))}
    </ul>
  );
}

function Reports({ data, timezone }: { data: VisitData; timezone: string }) {
  const { companyId, role } = useCompany();
  const decide = useMutation(api.dispatchOps.decideReport);
  const { busy, error, run } = useRun();
  return (
    <ul className="grid gap-2">
      {data.progress.reports.map((r) => (
        <li key={r.id} className={cn("grid gap-1 rounded-lg border px-3 py-2 text-sm", r.status === "awaiting_decision" ? "border-warning/50 bg-warning/5" : "border-border")}>
          <p className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="font-medium text-strong">{r.label}</span>
            {r.urgency === "urgent" ? (
              <Badge variant="error" size="sm">
                Urgent
              </Badge>
            ) : null}
            {r.canContinue === false ? (
              <Badge variant="warning" size="sm">
                Work stopped
              </Badge>
            ) : null}
            {r.afterSubmission ? <span className="text-muted-foreground">after submission</span> : null}
            <span className="text-muted-foreground">
              · {r.by}, {clock(r.at, timezone)}
            </span>
          </p>
          <p className="leading-relaxed text-strong">{r.text}</p>
          <p className="text-xs text-muted-foreground">
            {r.owner ? `Owner: ${r.owner}. ` : ""}
            {r.statusWords}
            {r.decisionNote ? ` Note: ${r.decisionNote}` : ""}
          </p>
          {canManage(role) && r.status === "awaiting_decision" ? (
            <div className="flex flex-wrap gap-2">
              {r.kind === "addon_request" ? (
                <>
                  <Button variant="outline" size="xs" disabled={busy} onClick={() => void run(() => decide({ companyId, reportId: r.id, decision: "approved" }))}>
                    Approve the request
                  </Button>
                  <Button variant="ghost" size="xs" disabled={busy} onClick={() => void run(() => decide({ companyId, reportId: r.id, decision: "declined" }))}>
                    Decline
                  </Button>
                </>
              ) : (
                <Button variant="outline" size="xs" disabled={busy} onClick={() => void run(() => decide({ companyId, reportId: r.id, decision: "acknowledged" }))}>
                  Acknowledge (not a resolution)
                </Button>
              )}
            </div>
          ) : null}
        </li>
      ))}
      <FormError message={error} />
    </ul>
  );
}

function TimeRecords({ data, timezone }: { data: VisitData; timezone: string }) {
  const { companyId } = useCompany();
  const decide = useMutation(api.fieldTime.decide);
  const correct = useMutation(api.fieldTime.correct);
  const { busy, error, run } = useRun();
  const [fixing, setFixing] = useState<{ assignmentId: Id<"assignments">; entryId: Id<"timeEntries">; startedAt: number } | null>(null);
  const [end, setEnd] = useState("");
  const [reason, setReason] = useState("");
  // A decline needs a reason the cleaner reads (lib/field/time.ts decideCorrection refuses one without).
  const [declining, setDeclining] = useState<Id<"timeCorrections"> | null>(null);
  const [why, setWhy] = useState("");
  const time = data.progress.time ?? [];
  if (time.length === 0) return <p className="text-sm text-muted-foreground">No time recorded yet.</p>;
  return (
    <div className="grid gap-3">
      <p className="text-xs text-muted-foreground">Time records are kept apart from approved cleaner pay. Nothing is deducted on its own, and a check-in position is never proof of work.</p>
      {time.map((member) => (
        <div key={member.assignmentId} className="grid gap-1.5 rounded-lg border border-border p-2.5">
          <p className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
            <span className="font-medium text-strong">{member.name}</span>
            <span className="text-xs text-muted-foreground tabular-nums">
              Worked {durationLabel(member.workMinutes * 60_000)} · breaks {durationLabel(member.breakMinutes * 60_000)} · net {durationLabel(member.netMinutes * 60_000)}
            </span>
          </p>
          <ul className="grid gap-1 text-xs">
            {member.entries.map((e) => (
              <li key={e.id} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-medium text-strong">{e.kind === "work" ? "On site" : "Break"}</span>
                <span className="tabular-nums">
                  {clock(e.startedAt, timezone)} – {e.endedAt ? clock(e.endedAt, timezone) : "open"}
                </span>
                <span className="text-muted-foreground">via {e.startVia === "my_work" ? "My Work" : e.startVia}</span>
                {e.flag === "checkout_missing" ? (
                  <Badge variant="warning" size="sm">
                    Check-out missing
                  </Badge>
                ) : null}
                {e.kind === "work" && e.endedAt === null && e.flag === "checkout_missing" ? (
                  <Button variant="outline" size="xs" onClick={() => setFixing({ assignmentId: member.assignmentId, entryId: e.id, startedAt: e.startedAt })}>
                    Record the check-out
                  </Button>
                ) : null}
              </li>
            ))}
          </ul>
          {member.corrections.map((c) => (
            <div key={c.id} className="grid gap-1 rounded-md bg-muted px-2.5 py-1.5 text-xs">
              <p>
                <span className="font-medium text-strong">Correction asked: </span>
                {c.kind === "work" ? "on site" : "break"} {c.requested.startedAt ? clock(c.requested.startedAt, timezone) : "?"} – {c.requested.endedAt ? clock(c.requested.endedAt, timezone) : "?"}. “{c.reason}”
              </p>
              <div className="flex gap-2">
                <Button variant="outline" size="xs" disabled={busy} onClick={() => void run(() => decide({ companyId, correctionId: c.id, approve: true }))}>
                  Approve
                </Button>
                <Button
                  variant="ghost"
                  size="xs"
                  disabled={busy}
                  aria-expanded={declining === c.id}
                  onClick={() => {
                    setDeclining(c.id);
                    setWhy("");
                  }}
                >
                  Decline
                </Button>
              </div>
              {declining === c.id ? (
                <form
                  className="grid gap-2 rounded-md border border-border bg-card p-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void run(async () => {
                      await decide({ companyId, correctionId: c.id, approve: false, note: why.trim() });
                      setDeclining(null);
                      setWhy("");
                    });
                  }}
                >
                  <p className="text-muted-foreground">The cleaner reads your reason with the decision. Their time stays as it was.</p>
                  <TextInput required minLength={3} maxLength={500} value={why} onChange={(event) => setWhy(event.target.value)} placeholder="Why you are declining it (what you checked)" aria-label="Reason for declining" className="text-xs" />
                  <div className="flex gap-2">
                    <Button type="submit" size="xs" loading={busy}>
                      Decline it
                    </Button>
                    <Button variant="ghost" size="xs" onClick={() => setDeclining(null)}>
                      Never mind
                    </Button>
                  </div>
                </form>
              ) : null}
            </div>
          ))}
        </div>
      ))}
      {fixing ? (
        <form
          className="grid gap-2 rounded-lg border border-border bg-muted p-2.5"
          onSubmit={(event) => {
            event.preventDefault();
            const endedAt = zonedInstant(localDate(fixing.startedAt, timezone), end, timezone);
            void run(async () => {
              if (endedAt === null || endedAt <= fixing.startedAt) throw new InputNotice("Choose a check-out time after the check-in.");
              await correct({ companyId, assignmentId: fixing.assignmentId, entryId: fixing.entryId, kind: "work", startedAt: fixing.startedAt, endedAt, reason: reason.trim() });
              setFixing(null);
              setReason("");
            });
          }}
        >
          <p className="text-xs text-muted-foreground">Checked in at {clock(fixing.startedAt, timezone)}. Recorded as your correction, with your reason, in the audit trail.</p>
          <div className="grid grid-cols-[7rem_1fr] gap-2">
            <TextInput type="time" required value={end} onChange={(event) => setEnd(event.target.value)} aria-label="Check-out time" />
            <TextInput required minLength={5} maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} placeholder="How you know (who told you, what you checked)" aria-label="Reason" />
          </div>
          <div className="flex gap-2">
            <Button type="submit" size="xs" loading={busy}>
              Record it
            </Button>
            <Button variant="ghost" size="xs" onClick={() => setFixing(null)}>
              Never mind
            </Button>
          </div>
        </form>
      ) : null}
      <FormError message={error} />
    </div>
  );
}

// ── Quality ─────────────────────────────────────────────────────────────────────────────────────────

const RECOMMENDATION_WORDS: Record<string, string> = { approve: "Approve", request_information: "Ask for more information", correct: "Correct the work", investigate: "Investigate" };

function QualityTab({ data, timezone }: { data: VisitData; timezone: string }) {
  const { companyId, role } = useCompany();
  const manager = canManage(role);
  const retry = useMutation(api.fieldOps.retryReview);
  const reviewNow = useMutation(api.quality.reviewNow);
  const { busy, error, run } = useRun();
  const [note, setNote] = useState<string | null>(null);
  const q = data.quality;
  const state = q.state.state;
  const notReviewed = state === "blocked" || state === "failed";
  return (
    <div className="grid gap-5">
      <Section title="Quality">
        <QualityBadge state={state} />
        {q.state.why ? <p className="text-sm">{q.state.why}</p> : null}
        {notReviewed ? <p className="text-sm font-medium text-destructive-foreground">This visit has not been reviewed. It does not count as passed until a review finishes or a person reviews it.</p> : null}
        {q.paused ? (
          <p className="rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-sm">
            Quality’s agent work is paused, so new submissions wait.{" "}
            {role === "owner" ? (
              <Link href="/app/agents/quality" className="font-medium text-brand-700 underline-offset-4 hover:underline">
                Resume Quality
              </Link>
            ) : (
              "Ask the Owner to resume it in Agents › Quality."
            )}
          </p>
        ) : null}
        {manager ? (
          <div className="flex flex-wrap gap-2">
            {q.state.retryable ? (
              <Button
                variant="primary"
                size="xs"
                loading={busy}
                onClick={() =>
                  void run(async () => {
                    const out = await retry({ companyId, jobId: data.row.jobId });
                    setNote(out.queued ? "Quality will review it again shortly." : "A retry was already asked for in the last minute.");
                  })
                }
              >
                Retry Quality’s review
              </Button>
            ) : null}
            {notReviewed || state === "pending" ? (
              <Button
                variant="outline"
                size="xs"
                loading={busy}
                onClick={() =>
                  void run(async () => {
                    await reviewNow({ companyId, jobId: data.row.jobId });
                    setNote("Reviewed now at your request. Nothing was sent and no case was opened on its own.");
                  })
                }
              >
                Review it now
              </Button>
            ) : null}
            {q.review ? (
              <Link href={`/app/agents/quality/reviews?review=${q.review.id}`} className="inline-flex h-7 items-center rounded-md border border-border px-2.5 text-xs font-medium text-strong hover:bg-muted focus-visible:outline-2 focus-visible:outline-brand-500">
                Open in Quality
              </Link>
            ) : null}
          </div>
        ) : null}
        {note ? <p className="text-xs text-muted-foreground">{note}</p> : null}
        <FormError message={error} />
      </Section>
      {q.review ? (
        <Section title={`Review · round ${q.review.round}`} aside={<span className="text-2xs text-muted-foreground">Standard as of {dayName(q.review.standardAsOf, timezone)} · {q.review.requirements} requirements</span>}>
          <p className="text-sm text-strong">{q.review.summary}</p>
          <dl className="grid grid-cols-3 gap-2">
            <Fact label="Met">{q.review.completeness.met}</Fact>
            <Fact label="Missing">{q.review.completeness.missing}</Fact>
            <Fact label="Can’t verify">{q.review.completeness.unverifiable}</Fact>
          </dl>
          {q.review.recommendation ? <p className="text-sm">Recommendation: {RECOMMENDATION_WORDS[q.review.recommendation] ?? q.review.recommendation}. A person decides.</p> : null}
          {(
            [
              ["What it checked", q.review.checked],
              ["What it found", q.review.found],
              ["What happens next", q.review.next],
            ] as const
          ).map(([label, lines]) =>
            lines.length ? (
              <div key={label}>
                <p className="text-xs font-medium text-strong">{label}</p>
                <ul className="list-disc pl-5 text-sm">
                  {lines.map((line, i) => (
                    <li key={i}>{line}</li>
                  ))}
                </ul>
              </div>
            ) : null,
          )}
          {q.review.decided ? <p className="text-xs text-muted-foreground">Decided by a person: {q.review.decided.outcome === "approved" ? "approved" : "no action"}, {dayName(q.review.decided.at, timezone)}.</p> : null}
          {q.review.reopened ? <p className="text-xs text-warning-foreground">Reopened {dayName(q.review.reopened.at, timezone)}: {q.review.reopened.reason}</p> : null}
        </Section>
      ) : (
        <p className="text-sm text-muted-foreground">No review yet. Quality reviews every visit once the crew submits it.</p>
      )}
      {q.requests.length ? (
        <Section title="Evidence requested">
          <ul className="grid gap-1 text-sm">
            {q.requests.map((r) => (
              <li key={r.id}>
                {r.purpose} · to the {r.recipient === "cleaner" ? "cleaner" : r.recipient} · {r.status}
                {r.dueAt ? `, due ${dayName(r.dueAt, timezone)} ${clock(r.dueAt, timezone)}` : ""}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
      {q.cases.length ? (
        <Section title="Cases">
          <ul className="grid gap-1 text-sm">
            {q.cases.map((c) => (
              <li key={c.id}>
                {c.title} · {c.stage.replace(/_/g, " ")}
                {c.serious ? " · serious" : ""}
              </li>
            ))}
          </ul>
        </Section>
      ) : null}
    </div>
  );
}

// ── Activity ────────────────────────────────────────────────────────────────────────────────────────

function ActivityTab({ data, now, timezone }: { data: VisitData; now: number; timezone: string }) {
  return (
    <div className="grid gap-5">
      <Section title="Messages">
        <MessageHistory said={data.said} now={now} timezone={timezone} />
      </Section>
      <Section title="What happened">
        <Recorded data={data} timezone={timezone} />
      </Section>
    </div>
  );
}

function Recorded({ data, timezone }: { data: VisitData; timezone: string }) {
  if (data.activity.length === 0) return <p className="text-sm text-muted-foreground">Nothing recorded yet.</p>;
  return (
    <div className="grid gap-2">
      <p className="text-xs text-muted-foreground">What was recorded on this visit, newest first. Agents appear only for work they actually did.</p>
      <ol className="grid gap-2">
        {data.activity.map((e) => (
          <li key={e.id} className="grid grid-cols-[4.5rem_1fr] gap-2 text-sm">
            <span className="text-xs text-muted-foreground tabular-nums">{clock(e.at, timezone)}</span>
            <span>
              <span className={cn("font-medium", e.actor.kind === "agent" ? "text-brand-700" : "text-strong")}>{e.actor.label}</span> {e.text}
              <span className="block text-2xs text-muted-foreground">{dayName(e.at, timezone)}</span>
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
