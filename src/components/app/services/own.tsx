"use client";

/** Homes that pay their own price for one service: what each pays and until when, the ones waiting for the Owner, and the ones that ended. */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { FOCUS, IconTile, Who } from "@/components/app/agreements/look";
import { HAIR, NEED, Row } from "@/components/app/buildings/look";
import { Box, H2, Pills, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { OpenButton } from "@/components/app/open-button";
import { useReasonPrompt } from "@/components/app/reason-prompt";
import { ChevronRight, HistoryIcon, Plus } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { changePath } from "@/lib/app/services";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { shortCents, shortPrice, usualJob } from "../../../../convex/lib/services/card";
import { quote, type PropertyExtra } from "../../../../convex/lib/services/engine";
import type { Spec } from "../../../../convex/lib/services/spec";
import { addOnWord } from "../../../../convex/lib/services/words";
import { useDesk } from "./desk";
import { AddLine, Fold, Line, Money, MoneyRow, NumberRow, Off, Win, Words } from "./look";
import { Page } from "./page";

type Data = NonNullable<ReturnType<typeof useQuery<typeof api.propertyPrices.forService>>>;
type Active = Data["active"][number];
type Start = { row: Active | null };
const day = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

const WORDS: Partial<Record<Spec["category"], [string, string]>> = { commercial: ["office", "offices"], short_term_rental: ["rental", "rentals"] };
/** What this service is done in: a home, a rental or an office. */
export const placeWord = (spec: Pick<Spec, "category">, count = 1) => (WORDS[spec.category] ?? ["home", "homes"])[count === 1 ? 0 : 1];

/** What is different at this home besides its price. */
function differs(row: Active): string {
  const parts = [row.untilWords ?? "No end date", row.addedTasks.length ? `${row.addedTasks.length} more ${row.addedTasks.length === 1 ? "task" : "tasks"}` : "", row.extras.length ? `${row.extras.length} ${row.extras.length === 1 ? "extra" : "extras"} of its own` : "", row.laborMinutes ? "its own time" : ""];
  return [row.customer, ...parts].filter(Boolean).join(". ");
}

/** 9.7 */
export function Own() {
  const { view, live, open: window, close } = useDesk();
  const { companyId } = useCompany();
  const data = useQuery(api.propertyPrices.forService, { companyId, serviceId: view.service.id });
  const [start, setStart] = useState<Start | null>(null);
  const [at, setAt] = useState<string | null>(null);
  const spec = live;
  const shown = start ?? (window === "own" ? { row: null } : null);
  const give = () => setStart({ row: null });
  const shut = () => {
    setStart(null);
    if (window === "own") close();
  };
  if (!spec) return <Page plain title="Not until it’s live."><Small>A {placeWord(view.service)} can have its own price once the service is live.</Small></Page>;
  if (data === undefined) return <Page plain title="Own prices."><Skeleton className="h-48 rounded-3xl" /></Page>;
  const count = data.active.length;
  const due = data.active.filter((row) => row.dueSoon);
  const base = shortPrice(spec);
  const open = data.active.find((row) => row.id === at) ?? null;
  return (
    <Page
      plain
      title={count ? `${count} ${placeWord(spec, count)} ${count === 1 ? "has its" : "have their"} own price.` : `Every ${placeWord(spec)} pays the same.`}
      chips={["Which ones end soon?", "Who pays less than the service?"]}
      action={
        data.canPropose && data.live ? (
          <Button variant="outline" onClick={give}>
            <Plus aria-hidden /> Give a {placeWord(spec)} its own
          </Button>
        ) : null
      }
    >
      {due.slice(0, 1).map((row) => (
        <Row
          key={row.id}
          trace
          icon={HistoryIcon}
          stack
          title={`${row.property}, look at its price`}
          detail={`${shortCents(row.baseCents)}. ${row.untilWords ?? ""}`}
          right={
            <Button variant="primary" onClick={() => setAt(row.id)}>
              Look at it
            </Button>
          }
        />
      ))}
      {count || data.waiting.length ? (
        <Box label="Own prices">
          <ul>
            {data.waiting.map((row) => (
              <li key={row.changeId} className={HAIR}>
                <Link href={changePath(row.changeId)} className={cn("flex min-h-15 items-center gap-3 rounded-lg py-2 leading-tight", FOCUS)}>
                  <Who name={row.customer} className="size-10" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold tracking-[-0.02em] text-strong">{row.property}</span>
                    <span className={cn("block text-sm", NEED)}>Waits for {data.canEnd ? "your" : `${view.owner ?? "the Owner"}’s`} yes</span>
                  </span>
                  <Money>{shortCents(row.baseCents)}</Money>
                  <ChevronRight aria-hidden className="size-4 shrink-0 text-brand-300" />
                </Link>
              </li>
            ))}
            {data.active.map((row) => (
              <li key={row.id} className={HAIR}>
                <OpenButton onClick={() => setAt(row.id)} className={cn("flex min-h-15 w-full cursor-pointer items-center gap-3 rounded-lg py-2 text-left leading-tight", FOCUS)}>
                  <Who name={row.customer} className="size-10" />
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold tracking-[-0.02em] text-strong">{row.property}</span>
                    <span className="block text-sm text-muted-foreground">{differs(row)}</span>
                  </span>
                  <Money>{shortCents(row.baseCents)}</Money>
                  <ChevronRight aria-hidden className="size-4 shrink-0 text-brand-300" />
                </OpenButton>
              </li>
            ))}
          </ul>
        </Box>
      ) : (
        <Box label="Own prices" className="flex items-center gap-3.5">
          <IconTile icon={Plus} />
          <span className="leading-tight">
            <span className="block font-semibold tracking-[-0.02em] text-strong">Give one its own price</span>
            <span className="block text-sm text-muted-foreground">After you’ve looked at it, or for a long-time client</span>
          </span>
        </Box>
      )}
      {base.amount ? <Small className="px-1">Everyone else pays {base.amount} {base.unit}. Extras stay the same unless you say so.</Small> : null}
      {data.past.length ? (
        <Fold icon={HistoryIcon} title="Not any more" detail={`${data.past.length} ended or changed`}>
          <ul>
            {data.past.map((row) => (
              <Line key={row.id} label={row.property} detail={`${row.state === "replaced" ? "Changed" : "Ended"}${row.endedAt ? ` ${day(row.endedAt)}` : ""}${row.endedReason && row.state === "ended" ? `. ${row.endedReason}` : ""}`}>
                <span className="font-semibold text-muted-foreground tabular-nums">{shortCents(row.baseCents)}</span>
              </Line>
            ))}
          </ul>
        </Fold>
      ) : null}
      <OneHome row={open} data={data} onClose={() => setAt(null)} onChange={(row) => { setAt(null); setStart({ row }); }} />
      {shown ? <Give key={shown.row?.id ?? "new"} start={shown} spec={spec} today={data.today} onClose={shut} /> : null}
    </Page>
  );
}

/** One home's own price, everything about it, and the way to change or end it. */
function OneHome({ row, data, onClose, onChange }: { row: Active | null; data: Data; onClose: () => void; onChange: (row: Active) => void }) {
  const { companyId } = useCompany();
  const end = useMutation(api.propertyPrices.end);
  const reasons = useReasonPrompt();
  const { busy, error, run } = useRun();
  const stop = async () => {
    if (!row) return;
    const reason = await reasons.ask({ title: `End ${row.property}’s own price?`, description: "Its next visits pay the usual price. Booked visits keep theirs.", label: "Why?", confirmLabel: "End it" });
    if (!reason) return;
    await run(async () => {
      await end({ companyId, priceId: row.id, reason });
      onClose();
    });
  };
  return (
    <>
      {reasons.element}
      <Win
        open={row !== null}
        onClose={onClose}
        title={row?.property ?? ""}
        lead={row?.customer}
        foot={
          row && (data.canPropose || data.canEnd) ? (
            <>
              {data.canPropose && data.live ? (
                <Button variant="primary" size="lg" className="flex-1" disabled={busy} onClick={() => onChange(row)}>
                  Change it
                </Button>
              ) : null}
              {data.canEnd ? (
                <Button variant="outline" size="lg" loading={busy} onClick={() => void stop()}>
                  End it
                </Button>
              ) : null}
            </>
          ) : undefined
        }
      >
        {row ? (
          <>
            <p className="flex items-baseline gap-3">
              <Money className="text-[2.6rem] leading-none">{shortCents(row.baseCents)}</Money>
              <span className="text-muted-foreground">to start</span>
            </p>
            <ul>
              <Line label="Until" detail={`Said yes by ${row.approvedBy}, ${day(row.approvedAt)}`}>
                <span className="text-right text-strong">{row.untilWords ?? "No end date"}</span>
              </Line>
              {row.laborMinutes ? <Line label="Takes"><span className="text-strong">{Math.round((row.laborMinutes / 60) * 100) / 100} cleaner hours</span></Line> : null}
              {row.addedTasks.map((task) => <Line key={task} label={task} detail="Also done here" />)}
              {row.extras.map((extra) => (
                <Line key={extra.id} label={extra.label}>
                  <span className="font-semibold text-strong">{extra.included ? "Included" : `${shortCents(extra.priceCents ?? 0)} ${extra.unit}`}</span>
                </Line>
              ))}
            </ul>
            {row.catalogMoved ? <Small>It kept its price when the service changed.</Small> : null}
            <FormError message={error} />
          </>
        ) : null}
      </Win>
    </>
  );
}

const nextDay = (today: string) => {
  const [y, m, d] = today.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d! + 1)).toISOString().slice(0, 10);
};

/** 9.27: a home's own price. It goes to the Owner; no visit uses it until they say yes. */
function Give({ start, spec, today, onClose }: { start: Start; spec: Spec; today: string; onClose: () => void }) {
  const { view } = useDesk();
  const { companyId } = useCompany();
  const router = useRouter();
  const propose = useMutation(api.propertyPrices.propose);
  const customers = useQuery(api.customers.list, start.row ? "skip" : { companyId });
  const { row } = start;
  const [customerId, setCustomerId] = useState<string>(row?.customerId ?? "");
  const [propertyId, setPropertyId] = useState<string>(row?.propertyId ?? "");
  const [baseCents, setBaseCents] = useState<number | null>(row?.baseCents ?? null);
  const [minutes, setMinutes] = useState<number | null>(row?.laborMinutes ?? null);
  const [kind, setKind] = useState<"none" | "review" | "end">("none");
  const [date, setDate] = useState("");
  const [reason, setReason] = useState("");
  const [tasks, setTasks] = useState<string[]>(row?.addedTasks ?? []);
  const [extras, setExtras] = useState<PropertyExtra[]>(() => (row?.extras ?? []).map((extra) => ({ id: extra.id, included: extra.included, priceCents: extra.priceCents })));
  const { busy, error, run, setError } = useRun();
  const sellable = spec.addOns.filter((a) => !a.coversItemId || !spec.included.some((item) => item.id === a.coversItemId));
  const usual = useMemo(() => usualJob(spec), [spec]);
  const elsewhere = useMemo(() => quote(spec, usual.input).totalCents, [spec, usual]);
  const here = useMemo(() => (baseCents ? quote(spec, { ...usual.input, propertyPrice: { baseCents, laborMinutes: minutes, extras } }).totalCents : null), [baseCents, extras, minutes, spec, usual]);
  const base = shortPrice(spec);
  const send = () => {
    if (!propertyId) return setError(`Pick the ${placeWord(spec)}.`);
    if (!baseCents) return setError("Put in its price.");
    if (kind !== "none" && !date) return setError("Pick the day.");
    if (!reason.trim()) return setError("Say why.");
    const open = extras.find((extra) => !extra.included && extra.priceCents === null);
    if (open) return setError(`Put in the price for ${spec.addOns.find((a) => a.id === open.id)?.label ?? "the extra"}.`);
    void run(async () => {
      const { changeId } = await propose({ companyId, serviceId: view.service.id, propertyId: propertyId as Id<"properties">, baseCents, laborMinutes: minutes === null ? null : Math.round(minutes), until: kind === "none" ? null : { date, kind }, reason: reason.trim(), addedTasks: tasks, extras });
      router.push(changePath(changeId));
    });
  };
  return (
    <Win
      open
      onClose={onClose}
      title={row ? `A new price for ${row.property}` : `Give a ${placeWord(spec)} its own price`}
      lead={row?.customer}
      foot={
        <Button variant="primary" size="lg" className="flex-1" loading={busy} onClick={send}>
          {view.canPublish ? "Next, check it" : `Send it to ${view.owner ?? "the Owner"}`}
        </Button>
      }
    >
      <FormError message={error} />
      {row ? null : (
        <div className="grid gap-3">
          <label className="grid gap-2">
            <span className="font-semibold tracking-[-0.02em] text-strong">Whose?</span>
            <Select
              value={customerId}
              onValueChange={(next) => {
                setCustomerId(next ?? "");
                setPropertyId("");
              }}
              options={(customers ?? []).map((customer) => ({ value: customer._id, label: customer.name }))}
              emptyLabel={customers ? "Pick a client" : "Loading…"}
              placeholder={customers ? "Pick a client" : "Loading…"}
              disabled={!customers}
              searchable="auto"
            />
          </label>
          {customerId ? <Homes customerId={customerId as Id<"customers">} value={propertyId} onChange={setPropertyId} word={placeWord(spec)} /> : null}
        </div>
      )}
      <ul>
        <MoneyRow label="Its price" detail={base.amount ? `The usual is ${base.amount} ${base.unit}` : undefined} cents={baseCents} none="0" lit onCents={setBaseCents} />
        <NumberRow label="Its cleaning time" detail="Every cleaner’s time, added up" none="Usual" unit={minutes === null ? undefined : "min"} min={15} step={15} value={minutes} onValue={setMinutes} />
      </ul>
      {here !== null && elsewhere !== null ? <Small>{usual.label} is {shortCents(here)} here, and {shortCents(elsewhere)} everywhere else.</Small> : null}
      <Words label="Why?" rows={2} value={reason} placeholder="Two big glass doors, looked at Dec 10" onChange={setReason} />
      <div className="grid gap-2">
        <H2>For how long?</H2>
        <Pills label="For how long" items={[{ id: "none", label: "No end" }, { id: "review", label: "Remind me" }, { id: "end", label: "Ends on" }]} at={kind} onPick={setKind} />
        {kind === "none" ? null : <Words label={kind === "end" ? "Its last day" : "Look at it again on"} type="date" value={date} onChange={(next) => setDate(next && next < nextDay(today) ? nextDay(today) : next)} />}
      </div>
      <Fold icon={Plus} title="Anything else different here?" detail={tasks.length || extras.length ? [tasks.length ? `${tasks.length} more ${tasks.length === 1 ? "task" : "tasks"}` : "", extras.length ? `${extras.length} ${extras.length === 1 ? "extra" : "extras"}` : ""].filter(Boolean).join(", ") : "More tasks, or its own extras"} open={tasks.length > 0 || extras.length > 0}>
        <ul>
          {tasks.map((task) => (
            <Line key={task} label={task} detail="Also done here">
              <Off label={`Remove ${task}`} onPress={() => setTasks((now) => now.filter((x) => x !== task))} />
            </Line>
          ))}
        </ul>
        <AddLine label="Also done here" placeholder="Water the plants" onAdd={(text) => setTasks((now) => [...new Set([...now, text])])} />
        {sellable.length ? (
          <ul>
            {sellable.map((addOn) => {
              const own = extras.find((extra) => extra.id === addOn.id);
              const mode = !own ? "usual" : own.included ? "included" : "own";
              const put = (next: PropertyExtra | null) => setExtras((now) => [...now.filter((extra) => extra.id !== addOn.id), ...(next ? [next] : [])]);
              return (
                <Line key={addOn.id} label={addOn.label} detail={`${shortCents(addOn.priceCents)} ${addOnWord(addOn)}`}>
                  <Select aria-label={`${addOn.label} here`} value={mode} onValueChange={(next) => put(next === "included" ? { id: addOn.id, included: true, priceCents: null } : next === "own" ? { id: addOn.id, included: false, priceCents: addOn.priceCents } : null)} options={[{ value: "usual", label: "The usual" }, { value: "included", label: "Included" }, { value: "own", label: "Its own price" }]} />
                  {own && !own.included ? <div className="basis-full"><MoneyRow as="div" label={`${addOn.label} here`} cents={own.priceCents} none="0" onCents={(cents) => put({ id: addOn.id, included: false, priceCents: cents })} /></div> : null}
                </Line>
              );
            })}
          </ul>
        ) : null}
      </Fold>
      <Small>Booked visits keep their price.</Small>
    </Win>
  );
}

function Homes({ customerId, value, onChange, word }: { customerId: Id<"customers">; value: string; onChange: (value: string) => void; word: string }) {
  const { companyId } = useCompany();
  const found = useQuery(api.customers.get, { companyId, customerId });
  const active = found?.properties.filter((property) => property.status === "active") ?? [];
  const empty = found ? (active.length ? `Pick the ${word}` : "No address yet") : "Loading…";
  return (
    <label className="grid gap-2">
      <span className="font-semibold tracking-[-0.02em] text-strong">Which {word}?</span>
      <Select value={value} onValueChange={(next) => onChange(next ?? "")} options={active.map((property) => ({ value: property._id, label: property.label ?? `${property.address.line1}, ${property.address.city}` }))} emptyLabel={empty} placeholder={empty} disabled={!found} searchable="auto" />
    </label>
  );
}

