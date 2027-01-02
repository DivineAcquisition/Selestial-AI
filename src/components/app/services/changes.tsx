"use client";

/** 9.17: every change to a service, what waits and what happened; and one change with what it changes, who checked it and whose yes it needs. */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useMemo, useState } from "react";

import { Answer, FOCUS } from "@/components/app/agreements/look";
import { Flow, HAIR, Row } from "@/components/app/buildings/look";
import { Box, H2, Pills, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { HoldButton } from "@/components/app/hold-button";
import { useNow } from "@/components/app/use-now";
import { ChevronRight, Globe, HomeLineIcon, MapPin, Search } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { useConfirm } from "@/components/ui/fields/confirm";
import { Skeleton } from "@/components/ui/skeleton";
import { changeSteps, concernOf, firstName, type Waiting } from "@/lib/app/service-words";
import { briefPath, changePath, partPath, SERVICES_ROOT, servicePath } from "@/lib/app/services";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { shortCents, shortPrice, usualJob } from "../../../../convex/lib/services/card";
import { quote } from "../../../../convex/lib/services/engine";
import { minutesWords } from "../../../../convex/lib/services/words";
import { Big, Fold, Line, stopsOf, TellSelestial, Win, Words } from "./look";
import { ChangeBadge } from "./shared";
import { ChangeLine, Checks, Jobs } from "./windows";

type All = NonNullable<ReturnType<typeof useQuery<typeof api.services.changes>>>["changes"];
type One = NonNullable<ReturnType<typeof useQuery<typeof api.services.change>>>;
const HOME = { href: SERVICES_ROOT, label: "Services" };
const EVERY = { href: `${SERVICES_ROOT}/changes`, label: "Every change" };
const shortDay = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const who = (by: string) => (by.startsWith("Selestial") ? "Selestial" : firstName(by));

const Loading = ({ label }: { label: string }) => (
  <div className="grid gap-4" role="status" aria-label={label}>
    <Skeleton className="h-10 w-72 rounded-2xl" />
    <Skeleton className="h-80 rounded-3xl" />
  </div>
);

const ended = (row: All[number]) => (row.state !== "published" ? undefined : row.kind === "archive" ? "Stopped" : row.kind === "restore" ? "Back" : undefined);
/** "Standard clean", "Stop offering Gutter cleaning", "Lake Cottage's own price": what the change was about. */
const about = (row: Pick<All[number], "kind" | "title" | "serviceName">) => (row.kind === "archive" ? `Stop offering ${row.serviceName.toLowerCase()}` : row.kind === "restore" ? `Offer ${row.serviceName.toLowerCase()} again` : row.kind === "property_price" ? `${row.title.replace(/^Own price for /, "")}’s own price` : row.serviceName);
const when = (row: All[number]) => (row.effectiveAt && row.state === "scheduled" ? `Starts ${shortDay(row.effectiveAt)}` : row.publishedAt ? `${shortDay(row.publishedAt)}, ${who(row.by)} asked for it` : `${who(row.by)}, ${shortDay(row.submittedAt)}`);

export function ChangesList() {
  const { companyId } = useCompany();
  const data = useQuery(api.services.changes, { companyId });
  const [picked, setPicked] = useState<"waiting" | "soon" | "done" | null>(null);
  if (!data) return <Loading label="Opening every change" />;
  const groups = {
    waiting: data.changes.filter((row) => row.state === "in_review" || row.state === "approved"),
    soon: data.changes.filter((row) => row.state === "scheduled"),
    done: data.changes.filter((row) => !["in_review", "approved", "scheduled"].includes(row.state)),
  };
  const at = picked ?? (groups.waiting.length ? "waiting" : groups.soon.length ? "soon" : "done");
  const count = groups.waiting.length;
  const rows = groups[at];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      <Answer back={HOME} title={count ? `${count} ${count === 1 ? "change waits" : "changes wait"} for ${data.canPublish ? "your" : "the Owner’s"} yes.` : "Nothing is waiting."} actions={<Pills label="Which changes" items={[{ id: "waiting", label: "Waiting", count }, { id: "soon", label: "Coming up", count: groups.soon.length }, { id: "done", label: "Done", count: groups.done.length }]} at={at} onPick={setPicked} />} />
      {at === "waiting" && rows.length ? (
        <ul className="grid gap-2.5">
          {rows.map((row, i) => (
            <li key={row.id}>
              <Row
                trace={i === 0}
                stack
                icon={row.kind === "property_price" ? MapPin : HomeLineIcon}
                title={about(row)}
                detail={`${who(row.by)}, ${shortDay(row.submittedAt)}${row.concerns ? ". An agent isn’t sure" : ""}`}
                right={
                  <Link href={changePath(row.id)} className={buttonClasses({ variant: i === 0 ? "primary" : "outline" })}>
                    Open it<span className="sr-only">: {about(row)}</span>
                  </Link>
                }
              />
            </li>
          ))}
        </ul>
      ) : rows.length ? (
        <Box label={at === "soon" ? "Coming up" : "Done"}>
          <ul>
            {rows.map((row) => (
              <li key={row.id} className={HAIR}>
                <Link href={changePath(row.id)} className={cn("flex min-h-15 items-center gap-3 rounded-lg py-2 leading-tight", FOCUS)}>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold tracking-[-0.02em] text-strong">{about(row)}</span>
                    <span className="block text-sm text-muted-foreground">{when(row)}</span>
                  </span>
                  <ChangeBadge state={row.state} label={ended(row)} />
                  <ChevronRight aria-hidden className="size-4 shrink-0 text-brand-300" />
                </Link>
              </li>
            ))}
          </ul>
        </Box>
      ) : (
        <Small className="px-1">{at === "waiting" ? "When a price is sent, it waits here." : at === "soon" ? "A change with a start date shows here." : "Nothing has changed yet."}</Small>
      )}
      <TellSelestial chips={["What changed this year?", "Who changed the most?"]} />
    </div>
  );
}

// ── One change ───────────────────────────────────────────────────────────────────────────────────

/** The change as the steps read it. */
const asWaiting = (change: One): Pick<Waiting, "kind" | "by" | "mine" | "was" | "state" | "checks" | "effectiveAt"> => ({ kind: change.kind, state: change.state as Waiting["state"], by: change.submittedBy, mine: false, was: change.changesInWords.length && change.prices.some((row) => row.before !== null) ? { amount: null, unit: "" } : null, effectiveAt: change.effectiveAt, checks: change.agentNotes.map((note) => ({ ...note, suggestion: note.suggestion ?? null })) });

function says(change: One, open: boolean): string {
  if (!open) return change.state === "published" ? (change.kind === "archive" ? "You stopped offering it." : "This is live.") : change.state === "returned" ? "This was sent back." : change.state === "withdrawn" ? "This was taken back." : "Something newer replaced this.";
  const own = change.propertyPrice;
  if (own) return `${shortCents(own.baseCents)} for ${own.property?.name ?? "this home"}?`;
  if (change.kind === "archive") return `Stop offering ${change.service.name.toLowerCase()}?`;
  if (change.kind === "restore") return `Offer ${change.service.name.toLowerCase()} again?`;
  if (change.state === "scheduled") return "It has a date.";
  const moved = change.prices.find((row, i) => (i === 1 || change.prices.length === 1) && row.before !== null && row.after !== null && row.before !== row.after);
  return moved ? `${shortCents(moved.before!)} becomes ${shortCents(moved.after!)}?` : `${change.service.name}, changed.`;
}

export function ChangeReview({ changeId }: { changeId: string }) {
  const { companyId } = useCompany();
  const change = useQuery(api.services.change, { companyId, changeId: changeId as Id<"serviceChanges"> });
  const approve = useMutation(api.services.approve);
  const publish = useMutation(api.services.publish);
  const sendBack = useMutation(api.services.returnChange);
  const withdraw = useMutation(api.services.withdraw);
  const apply = useMutation(api.services.applySuggestion);
  const { busy, error, run } = useRun();
  const { ask, element } = useConfirm();
  const [note, setNote] = useState("");
  const [back, setBack] = useState(false);
  const [reason, setReason] = useState("");
  const now = useNow();
  if (!change) return <Loading label="Opening the change" />;
  const open = change.state === "in_review" || change.state === "approved" || change.state === "scheduled";
  const own = change.propertyPrice;
  const stuck = open && (change.draftMoved ? "What it was made from changed after it was sent. Send it again." : change.liveMoved ? "Something else went live after this was sent. Look at that first." : own?.moved ? `${own.moved} Send it back, and give the price again.` : null);
  const later = change.effectiveAt !== null && change.effectiveAt > now;
  const verb = own ? "say yes" : change.kind === "archive" ? "stop it" : change.kind === "restore" ? "bring it back" : later ? `publish on ${shortDay(change.effectiveAt!)}` : "publish";
  const concern = open && change.state === "in_review" ? concernOf(asWaiting(change).checks) : null;
  const suggestion = concern?.suggestion ?? null;
  const by = who(change.submittedBy);
  const say = () => void run(async () => (change.state === "approved" ? publish({ companyId, changeId: change.id, hash: change.hash }) : approve({ companyId, changeId: change.id, hash: change.hash, note: note.trim() || undefined, publish: true })));
  const takeBack = () => void ask({ title: "Take it back?", body: own ? "The home keeps the price it has now." : "The draft stays, so it can be changed and sent again.", confirmLabel: "Take it back", cancelLabel: "Leave it", action: () => withdraw({ companyId, changeId: change.id }) });
  const facts = [change.effectiveAt ? `Starts ${shortDay(change.effectiveAt)}` : null, change.customerNotice.required ? `Tell customers${change.customerNotice.note ? `: ${change.customerNotice.note}` : ""}` : null, change.contractReview.required ? `Look at agreements${change.contractReview.note ? `: ${change.contractReview.note}` : ""}` : null].filter((line): line is string => line !== null);
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {element}
      <Answer
        back={EVERY}
        over={
          <Link href={own ? partPath(change.service.id, "own") : servicePath(change.service.id)} className={cn("rounded underline decoration-brand-500/40 underline-offset-4 hover:text-strong", FOCUS)}>
            {own ? `${change.service.name}, one home` : change.service.name}
          </Link>
        }
        title={says(change, open)}
      />
      {open ? (
        <Box trace label="Where it is" className="grid gap-5">
          <Flow stops={stopsOf(changeSteps(asWaiting(change) as Waiting, { canPublish: change.canPublish, owner: null }, shortDay))} className="mx-auto w-full max-w-2xl" />
          {stuck ? <p className="text-strong">{stuck}</p> : null}
          {change.canPublish ? (
            <div className="grid gap-3">
              {change.state === "in_review" && !stuck ? <Words label="A note, if you like" value={note} max={500} onChange={setNote} /> : null}
              <div className="flex flex-wrap items-center gap-2">
                {suggestion && change.canWithdraw ? (
                  <Button variant="primary" loading={busy} onClick={() => void run(async () => apply({ companyId, serviceId: change.service.id, field: suggestion.field as "team.crewSize", value: suggestion.value }))}>
                    {suggestion.field === "team.crewSize" ? `Send ${suggestion.value} ${suggestion.value === 1 ? "cleaner" : "cleaners"}` : suggestion.label}
                  </Button>
                ) : null}
                {change.state === "scheduled" ? null : <HoldButton label={`Hold to ${verb}`} holdingLabel="Keep holding" busy={busy} disabled={Boolean(stuck)} className="min-w-56 flex-1 @2xl/main:flex-none" onConfirm={say} />}
                <Button variant="outline" onClick={() => setBack(true)}>
                  {change.state === "scheduled" ? "Stop it" : "Send it back"}
                </Button>
                {change.state === "in_review" && !own && !stuck ? (
                  <Button variant="ghost" disabled={busy} onClick={() => void run(async () => approve({ companyId, changeId: change.id, hash: change.hash, note: note.trim() || undefined, publish: false }))}>
                    Say yes, publish later
                  </Button>
                ) : null}
              </div>
              <Small>
                {change.state === "scheduled" ? `It goes live ${shortDay(change.effectiveAt!)}. It is checked again then, and you’re told if it can’t.` : suggestion ? `${suggestion.field === "team.crewSize" ? "Changing the cleaners" : "That"} takes this back, so check it again after.` : own ? "New visits there use it. Booked visits keep their price." : change.kind === "publish" ? "Your yes is for exactly this. Booked visits and signed agreements keep their price." : "Booked visits stay as they are."}
              </Small>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <Small>Only the Owner can publish it.</Small>
              {change.canWithdraw ? (
                <Button variant="outline" disabled={busy} onClick={takeBack}>
                  Take it back
                </Button>
              ) : null}
            </div>
          )}
          <FormError message={error} />
        </Box>
      ) : (
        <Row icon={HomeLineIcon} title={change.closedReason || (change.publishedAt ? `Live since ${shortDay(change.publishedAt)}` : "It’s closed")} detail={`${by} sent it ${shortDay(change.submittedAt)}${change.approval ? `. ${who(change.approval.by)} said yes ${shortDay(change.approval.at)}${change.approval.note ? `: “${change.approval.note}”` : ""}` : ""}`} />
      )}

      <div className="grid items-start gap-4 @4xl/main:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
        <div className="grid gap-3">
          {own ? <OwnPrice price={own} /> : null}
          {change.prices.length || change.changesInWords.length ? (
            <Box label="What’s different" className="grid gap-4">
              <H2>What’s different</H2>
              <Jobs prices={change.prices.map((row) => ({ ...row, note: row.note ?? null }))} />
              {change.changesInWords.length ? <ul>{change.changesInWords.map((line) => <ChangeLine key={line} line={line} />)}</ul> : null}
            </Box>
          ) : null}
          <Box label="Why" className="grid gap-1.5">
            <H2>Why</H2>
            <p className="whitespace-pre-line text-strong">{change.reason}</p>
            <Small>
              {by}, {shortDay(change.submittedAt)}
            </Small>
          </Box>
        </div>
        <div className="grid gap-3">
          {change.agentNotes.length ? (
            <Box label="Who checked it" className="grid gap-3">
              <Checks checks={change.agentNotes} />
              <Small>They check your own records. You decide.</Small>
            </Box>
          ) : null}
          {facts.length ? (
            <Box label="Also" className="grid gap-1.5">
              {facts.map((line) => (
                <p key={line} className="text-strong">
                  {line}
                </p>
              ))}
            </Box>
          ) : null}
          {change.ownPrices.length ? (
            <Fold icon={MapPin} title={`${change.ownPrices.length} keep their own price`} detail={change.ownPrices.map((row) => row.property).slice(0, 3).join(", ")}>
              <ul>
                {change.ownPrices.map((row) => (
                  <Line key={row.id} label={row.property} detail={[row.customer, row.untilWords].filter(Boolean).join(". ")}>
                    <span className="font-semibold text-strong tabular-nums">{shortCents(row.baseCents)}</span>
                  </Line>
                ))}
              </ul>
              <Small>Their extras and discounts follow the new version.</Small>
            </Fold>
          ) : null}
          {change.impact.length ? (
            <Fold icon={Globe} title="What happens then" detail={`${change.impact.length} ${change.impact.length === 1 ? "thing" : "things"}`} open={change.kind !== "publish"}>
              <ul className="grid gap-1.5">
                {change.impact.map((line) => (
                  <li key={line} className="text-[0.95rem] leading-snug text-strong">
                    {line}
                  </li>
                ))}
              </ul>
            </Fold>
          ) : null}
          {change.evidence.length ? (
            <Fold icon={Search} title="What it was based on" detail={`${change.evidence.length} ${change.evidence.length === 1 ? "thing" : "things"}`}>
              <ul>
                {change.evidence.map((row, i) => (
                  <Line key={i} label={row.label} detail={row.detail}>
                    {row.kind === "research" && row.ref ? (
                      <Link href={briefPath(row.ref)} className={buttonClasses({ variant: "ghost" })}>
                        Open it
                      </Link>
                    ) : null}
                  </Line>
                ))}
              </ul>
            </Fold>
          ) : null}
        </div>
      </div>
      <Win
        open={back}
        onClose={() => setBack(false)}
        title={change.state === "scheduled" ? "Stop it?" : `Send it back to ${by}`}
        foot={
          <Button
            variant="primary"
            size="lg"
            className="flex-1"
            loading={busy}
            disabled={!reason.trim()}
            onClick={() =>
              void run(async () => {
                await sendBack({ companyId, changeId: change.id, reason: reason.trim() });
                setBack(false);
              })
            }
          >
            {change.state === "scheduled" ? "Stop it" : "Send it back"}
          </Button>
        }
      >
        <Words label={change.state === "scheduled" ? "Why?" : "What should change?"} rows={4} value={reason} onChange={setReason} />
        <Small>{own ? "The home keeps the price it has now." : "The draft stays as it is."}</Small>
        <FormError message={error} />
      </Win>
    </div>
  );
}

/** One home's own price against what it pays now, and a usual job priced both ways by the engine visits use. */
function OwnPrice({ price }: { price: NonNullable<One["propertyPrice"]> }) {
  const spec = price.catalog?.spec ?? null;
  const job = useMemo(() => {
    if (!spec) return null;
    const usual = usualJob(spec);
    const here = quote(spec, { ...usual.input, propertyPrice: { baseCents: price.baseCents, laborMinutes: price.laborMinutes, extras: price.extras.map((e) => ({ id: e.id, included: e.included, priceCents: e.priceCents })) } }).totalCents;
    return { label: usual.label, here, elsewhere: quote(spec, usual.input).totalCents };
  }, [price, spec]);
  const base = spec ? shortPrice(spec) : null;
  return (
    <Box label="Its own price" className="grid gap-3">
      <Row icon={MapPin} title={price.property?.name ?? "A home that was removed"} detail={[price.customer?.name, price.property?.address].filter(Boolean).join(". ")} className="p-0 shadow-none border-0 bg-transparent backdrop-blur-none dark:bg-transparent" />
      <p className="flex flex-wrap items-baseline gap-x-3">
        <Big>{shortCents(price.baseCents)}</Big>
        <span className="text-muted-foreground">{price.current ? `was ${shortCents(price.current.baseCents)}` : base?.amount ? `the usual is ${base.amount} ${base.unit}` : ""}</span>
      </p>
      <ul>
        <Line label="Until">
          <span className="text-strong">{price.untilWords ?? "No end date"}</span>
        </Line>
        {price.laborMinutes ? (
          <Line label="Takes">
            <span className="text-strong">{minutesWords(price.laborMinutes)} of cleaning</span>
          </Line>
        ) : null}
        {price.addedTasks.map((task) => (
          <Line key={task} label={task} detail="Also done here, every visit" />
        ))}
        {price.extras.map((extra) => (
          <Line key={extra.id} label={extra.label} detail={extra.serviceCents !== null ? `Usually ${shortCents(extra.serviceCents)}` : undefined}>
            <span className="font-semibold text-strong">{extra.included ? "Included" : `${shortCents(extra.priceCents ?? 0)} ${extra.unit}`}</span>
          </Line>
        ))}
      </ul>
      {job && job.here !== null ? (
        <Small>
          {job.label} is {shortCents(job.here)} here{job.elsewhere !== null ? `, and ${shortCents(job.elsewhere)} everywhere else` : ""}.
        </Small>
      ) : null}
    </Box>
  );
}
