"use client";

/** The windows that open over one service (`?open=`): check it and publish, send it back, another way to price, its words, what customers see, stop offering it, and two people changing it at once. */
import { useConvex, useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";

import { FOCUS, IconTile, PRESS, TRACE, Who } from "@/components/app/agreements/look";
import { AgentLine, HAIR, Row } from "@/components/app/buildings/look";
import { H2, Pills, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { HoldButton } from "@/components/app/hold-button";
import { BathtubIcon, CalendarIcon, CameraIcon, Clock, Footprints, Globe, HomeLineIcon, ListChecks, MapPin, Plus, PriceTagIcon, Square, Users, User, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { AssistedTextArea, organizeIntoSteps } from "@/components/ui/fields";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { InputNotice } from "@/lib/app/request-error";
import { aboutHours, beforeAfter, firstName, KIND_WORDS } from "@/lib/app/service-words";
import { changePath } from "@/lib/app/services";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { shortCents, shortPrice, usualJob } from "../../../../convex/lib/services/card";
import { quote } from "../../../../convex/lib/services/engine";
import { CATEGORIES, CATEGORY_LABELS, defaultPricing, defaultStr, PRICING_METHODS, type PricingMethod, type Spec } from "../../../../convex/lib/services/spec";
import { describeChanges, hasPrice } from "../../../../convex/lib/services/store";
import { addOnWord, scheduleLabel } from "../../../../convex/lib/services/words";
import { AssistantWindow } from "./assistant";
import { useDesk } from "./desk";
import { Big, FIG, Fold, Line, SwitchLine, Tag, Tick, Win, Words } from "./look";

export function Windows() {
  const { open, close, view, state } = useDesk();
  // Two versions to pick from opens by itself, once; closing it leaves a line on the page that opens it again.
  const clash = state?.kind === "conflict" ? state.revision : null;
  const [putOff, setPutOff] = useState<number | null>(null);
  return (
    <>
      <Two
        open={clash !== null && (open === "conflict" || putOff !== clash)}
        onClose={() => {
          setPutOff(clash);
          if (open === "conflict") close();
        }}
      />
      {view.canDraft ? (
        <>
          <Check key={`check-${open === "review"}`} open={open === "review" && view.draft !== null} onClose={close} />
          <AssistantWindow open={open === "assistant"} onClose={close} />
          <Method key={`method-${open === "method"}`} open={open === "method"} onClose={close} />
          <Back key={`back-${open === "back"}`} open={open === "back" && view.waiting !== null && view.canPublish} onClose={close} />
          <Stop key={`stop-${open === "stop"}`} open={open === "stop" && view.service.status === "active"} onClose={close} />
          <Again key={`again-${open === "restore"}`} open={open === "restore" && view.service.status === "archived"} onClose={close} />
        </>
      ) : null}
      <Named open={open === "words"} onClose={close} />
      <Seen open={open === "customers"} onClose={close} />
    </>
  );
}

const today = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
};

/** One change as the reader reads it: what it is, what it was and what it becomes. */
export function ChangeLine({ line }: { line: string }) {
  const pair = beforeAfter(line);
  return (
    <li className={cn("flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2.5", HAIR)}>
      {pair ? (
        <>
          <span className="text-strong">{pair.label}</span>
          <span className="font-semibold tracking-[-0.02em] text-strong [overflow-wrap:anywhere]">
            <span className="sr-only">was </span>
            <span className="font-normal text-muted-foreground">{pair.before}</span> to <span className={FIG}>{pair.after}</span>
          </span>
        </>
      ) : (
        <span className="text-strong">{line}</span>
      )}
    </li>
  );
}

/** A few usual jobs, with what each was and becomes. */
export function Jobs({ prices }: { prices: readonly { label: string; before: number | null; after: number | null; note: string | null }[] }) {
  if (!prices.length) return null;
  return (
    <ul aria-label="A few usual jobs" className={cn("grid gap-2", prices.length > 3 ? "grid-cols-2 @3xl/main:grid-cols-4" : prices.length === 3 ? "grid-cols-3" : prices.length === 2 ? "grid-cols-2" : "")}>
      {prices.slice(0, 4).map((row) => (
        <li key={row.label} className="rounded-2xl bg-brand-500/[.06] px-2 py-3 text-center leading-tight dark:bg-brand-500/15">
          <span className="block text-sm text-muted-foreground">{row.label}</span>
          <span className={cn("block font-semibold tracking-[-0.045em] tabular-nums", FIG, row.after === null ? "text-base" : "text-xl")}>{row.after === null ? (row.note ?? "You look first") : shortCents(row.after)}</span>
          <span className="block text-sm text-muted-foreground">{row.before === null ? "New" : row.before === row.after ? "The same" : `was ${shortCents(row.before)}`}</span>
        </li>
      ))}
    </ul>
  );
}

/** What the agents that check a change found. The ones that don't check prices yet are named in one line, never drawn as if they had. */
export function Checks({ checks }: { checks: readonly { agent: "dispatch" | "recruiter" | "sales" | "retention"; status: string; detail: string }[] }) {
  const did = checks.filter((check) => check.status !== "unavailable");
  const not = checks.filter((check) => check.status === "unavailable").map((check) => check.agent.charAt(0).toUpperCase() + check.agent.slice(1));
  if (!checks.length) return null;
  return (
    <section aria-label="Who checked it" className="grid gap-3">
      {did.map((check) => (
        <div key={check.agent} className="grid gap-1.5">
          <AgentLine agent={check.agent} size="size-10" state={check.status === "ok" ? "Checked" : "Not sure"} tone={check.status === "ok" ? "wait" : "you"} title={check.agent === "recruiter" ? (check.status === "ok" ? "Enough cleaners can do it" : "Too few cleaners can do it") : check.status === "ok" ? "It fits a day" : "It may not fit"} />
          <Small className="pl-13.5">{check.detail}</Small>
        </div>
      ))}
      {not.length ? <Small>{not.join(" and ")} {not.length === 1 ? "doesn’t" : "don’t"} check prices yet.</Small> : null}
    </section>
  );
}

// ── 9.23 ─────────────────────────────────────────────────────────────────────────────────────────

function Check({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { companyId } = useCompany();
  const { view, spec, live, gaps, dirty, revision, settle, href, go } = useDesk();
  const review = useQuery(api.services.reviewPreview, open ? { companyId, serviceId: view.service.id } : "skip");
  const submit = useMutation(api.services.submit);
  const publish = useMutation(api.services.publishDraft);
  const { busy, error, run } = useRun();
  const [reason, setReason] = useState("");
  const [starts, setStarts] = useState<{ on: boolean; day: string }>({ on: false, day: "" });
  const [notice, setNotice] = useState({ required: false, note: "" });
  const [papers, setPapers] = useState({ required: false, note: "" });
  const draft = review?.draft ?? null;
  const behind = dirty || (draft !== null && draft.revision !== revision);
  const same = draft !== null && (draft.sameAsLive || !draft.changes.length);
  const sent = review?.openChange ?? null;
  const later = starts.on && starts.day > today() ? { effectiveAt: new Date(`${starts.day}T00:00:00`).getTime() } : {};
  const ready = draft !== null && !behind && !same && !sent && gaps.length === 0 && draft.blockers.length === 0;
  const args = () => ({ companyId, serviceId: view.service.id, expectedRevision: revision!, reason: reason.trim(), customerNotice: notice, contractReview: papers, ...later });
  const check = async () => {
    if (!reason.trim()) throw new InputNotice("Say why first. It is kept with the change.");
    if (starts.on && !starts.day) throw new InputNotice("Pick the day it starts.");
    const settled = await settle();
    if (settled === null || settled !== revision) throw new InputNotice("Your last change was saved just now. Look once more, then try again.");
  };
  const owner = view.owner ?? "the Owner";
  return (
    <Win
      open={open}
      onClose={onClose}
      title={view.canPublish ? "Check it, then publish" : `Check it, then send it to ${owner}`}
      foot={
        review === undefined ? undefined : gaps.length ? (
          <Link href={href("finish")} className={buttonClasses({ variant: "primary", size: "lg", className: "flex-1" })}>
            Finish it first
          </Link>
        ) : (
          <div className="grid w-full gap-2">
            <FormError message={error} />
            {view.canPublish ? (
              <HoldButton
                label={"effectiveAt" in later ? "Hold to set the date" : "Hold to publish"}
                holdingLabel="Keep holding"
                busy={busy}
                disabled={!ready}
                onConfirm={() =>
                  void run(async () => {
                    await check();
                    await publish(args());
                    go(null);
                  })
                }
              />
            ) : (
              <Button
                variant="primary"
                size="lg"
                loading={busy}
                disabled={!ready}
                onClick={() =>
                  void run(async () => {
                    await check();
                    await submit(args());
                    go(null);
                  })
                }
              >
                Send it to {owner}
              </Button>
            )}
          </div>
        )
      }
    >
      {!draft ? (
        <Skeleton className="h-72 rounded-3xl" />
      ) : (
        <>
          {behind ? (
            <p role="status" className="text-sm text-muted-foreground">
              Saving your last change…
            </p>
          ) : null}
          {sent ? <Row icon={ListChecks} title={sent.fromThisDraft ? "This was already sent" : "An older version is still waiting"} detail="Take that one back first" href={changePath(sent.id)} /> : null}
          <Jobs prices={draft.prices} />
          <section aria-label="What is different">
            <H2>{live ? "What’s different" : "What’s in it"}</H2>
            <ul className="mt-1">{same ? <li className="text-muted-foreground">Nothing. It is the same as what’s live.</li> : draft.changes.map((line) => <ChangeLine key={line} line={line} />)}</ul>
          </section>
          {gaps.length ? <Row icon={ListChecks} title={`${gaps.length} ${gaps.length === 1 ? "thing" : "things"} left first`} detail={gaps.map((gap) => gap.label).join(", ")} href={href("finish")} /> : null}
          {draft.warnings.length ? (
            <section aria-label="Worth a look">
              <H2>Worth a look</H2>
              <ul className="mt-1 grid gap-1">
                {draft.warnings.map((line) => (
                  <li key={line} className="text-[0.95rem] leading-snug text-strong">
                    {line}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          <Checks checks={draft.checks} />
          <Fold icon={Globe} title={view.canPublish ? "What happens then" : "What happens when it’s live"} detail={review!.forms.length ? `${review!.forms.length} booking ${review!.forms.length === 1 ? "form" : "forms"}, ${draft.ownPrices ? `${draft.ownPrices} with their own price` : "booked visits stay"}` : "Booked visits stay as they are"}>
            <ul className="grid gap-1.5">
              {draft.impact.map((line) => (
                <li key={line} className="text-[0.95rem] leading-snug text-strong">
                  {line}
                </li>
              ))}
            </ul>
            {review!.forms.map((form) => (
              <Link key={form.id} href={`/app/agents/sales/booking-forms/${form.id}`} className={cn("flex min-h-11 items-center justify-between gap-3 rounded-xl px-1 font-medium text-strong", FOCUS)}>
                {form.name}
                <Tag on={form.live}>{form.live ? "Live" : "Not live"}</Tag>
              </Link>
            ))}
          </Fold>
          <Words label="Why?" value={reason} placeholder="Pay went up in January" onChange={setReason} detail={view.canPublish ? "Kept with this version." : `${owner} reads this first.`} />
          <ul>
            <SwitchLine label="Start on a date" detail="Off means right away" on={starts.on} onChange={(on) => setStarts((now) => ({ ...now, on }))}>
              {starts.on ? <Words label="It starts on" type="date" value={starts.day} onChange={(next) => setStarts({ on: true, day: next && next < today() ? today() : next })} /> : null}
            </SwitchLine>
            <SwitchLine label="Customers need to know" detail="Kept as a note. You tell them" on={notice.required} onChange={(required) => setNotice((now) => ({ ...now, required }))}>
              {notice.required ? <Words label="What to tell them" value={notice.note} placeholder="New price from March 1" onChange={(note) => setNotice({ required: true, note })} /> : null}
            </SwitchLine>
            <SwitchLine label="Look at agreements" detail="They keep their price until changed" on={papers.required} onChange={(required) => setPapers((now) => ({ ...now, required }))}>
              {papers.required ? <Words label="Which ones" value={papers.note} placeholder="Regular cleaning agreements" onChange={(note) => setPapers({ required: true, note })} /> : null}
            </SwitchLine>
          </ul>
          {spec.requirements.length ? <Small>You said you have: {spec.requirements.map((row) => row.label).join(", ")}.</Small> : null}
        </>
      )}
    </Win>
  );
}

// ── 9.22 ─────────────────────────────────────────────────────────────────────────────────────────

function Back({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { companyId } = useCompany();
  const { view } = useDesk();
  const back = useMutation(api.services.returnChange);
  const { busy, error, run } = useRun();
  const [reason, setReason] = useState("");
  const waiting = view.waiting;
  const who = !waiting || waiting.mine ? null : waiting.by.startsWith("Selestial") ? "Selestial" : firstName(waiting.by);
  return (
    <Win
      open={open}
      onClose={onClose}
      title={who ? `Send it back to ${who}` : "Send it back"}
      foot={
        <Button
          variant="primary"
          size="lg"
          className="flex-1"
          loading={busy}
          disabled={!reason.trim() || !waiting}
          onClick={() =>
            void run(async () => {
              await back({ companyId, changeId: waiting!.id, reason: reason.trim() });
              onClose();
            })
          }
        >
          Send it back
        </Button>
      }
    >
      <Words label="What should change?" rows={4} value={reason} placeholder="Keep 2 bed, 1 bath as it is. Raise only the bigger homes." onChange={setReason} />
      <Small>{waiting?.kind === "publish" ? "They see this on the change. The draft stays as it is." : "They see this. Nothing about the service changes."}</Small>
      <FormError message={error} />
    </Win>
  );
}

// ── 9.24 ─────────────────────────────────────────────────────────────────────────────────────────

/** Each way to price, by what it looks like. The amounts are made up, to show the shape. */
const WAYS: Record<PricingMethod, { icon: LucideIcon; title: string; like: string }> = {
  fixed: { icon: PriceTagIcon, title: "One set price", like: "$150 a visit" },
  bed_bath: { icon: BathtubIcon, title: "By rooms", like: "$120, then $20 a bedroom" },
  size_bands: { icon: HomeLineIcon, title: "By size", like: "$160 up to 2,000 sq ft" },
  per_area: { icon: Square, title: "A rate for each sq ft", like: "8¢ a sq ft" },
  hourly_per_cleaner: { icon: User, title: "By the hour, each cleaner", like: "$45 an hour" },
  hourly_per_crew: { icon: Users, title: "By the hour, the crew", like: "$80 an hour for 2" },
  per_unit: { icon: Plus, title: "For each one", like: "$12 a window" },
  spaces: { icon: ListChecks, title: "The rooms they pick", like: "$60 a kitchen, $25 a bedroom" },
  recurring_package: { icon: CalendarIcon, title: "By the month", like: "$480 a month" },
  custom_quote: { icon: Footprints, title: "After you look", like: "$300 and up" },
};

function Method({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { spec, edit, editing, lock, start } = useDesk();
  const { busy, error, run } = useRun();
  const now = spec.pricing.method;
  const [at, setAt] = useState<PricingMethod>(now);
  const price = shortPrice(spec);
  // The keyboard starts on the way in use, and the arrows go through them, as in any list you pick one from.
  const picked = useRef<HTMLButtonElement>(null);
  const move = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[event.key];
    if (!step || !editing) return;
    event.preventDefault();
    const next = (PRICING_METHODS.indexOf(at) + step + PRICING_METHODS.length) % PRICING_METHODS.length;
    setAt(PRICING_METHODS[next]!);
    event.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')[next]?.focus();
  };
  return (
    <Win
      open={open}
      onClose={onClose}
      title="How do you price it?"
      focus={editing ? picked : undefined}
      foot={
        <div className="grid w-full gap-2">
          <FormError message={error} />
          <Button
            variant="primary"
            size="lg"
            loading={busy}
            disabled={lock === "read" || lock === "conflict"}
            onClick={() =>
              void run(async () => {
                if (!editing) return start();
                if (at !== now) edit((s) => ({ ...s, pricing: defaultPricing(at) }));
                onClose();
              })
            }
          >
            {editing ? (at === now ? "Keep it" : "Use it") : "Change it"}
          </Button>
        </div>
      }
    >
      {at !== now ? <Small>The amounts start fresh. What’s live stays as it is.</Small> : null}
      <div role="radiogroup" aria-label="How do you price it?" className="grid gap-2" onKeyDown={move}>
        {PRICING_METHODS.map((id) => {
          const way = WAYS[id];
          const on = id === at;
          return (
            <button key={id} ref={on ? picked : undefined} type="button" role="radio" aria-checked={on} tabIndex={on ? 0 : -1} disabled={!editing} onClick={() => setAt(id)} className={cn("flex w-full cursor-pointer items-center gap-3.5 rounded-2xl px-3.5 py-2.5 text-left disabled:cursor-default", PRESS, on && TRACE)}>
              <IconTile icon={way.icon} />
              <span className="min-w-0 flex-1 leading-tight">
                <span className="block font-semibold tracking-[-0.02em] text-strong">{way.title}</span>
                <span className="block text-sm text-muted-foreground">{id === now && price.amount ? `${price.amount} ${price.unit}` : `Like ${way.like}`}</span>
              </span>
              {on ? <Tick /> : null}
            </button>
          );
        })}
      </div>
    </Win>
  );
}

// ── Its name and words ───────────────────────────────────────────────────────────────────────────

const STEPS = [{ id: "steps", label: "Organize into steps", kind: "template" as const, run: organizeIntoSteps }];

function Named({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { spec, edit, editing, lock, start, href } = useDesk();
  const { busy, error, run } = useRun();
  return (
    <Win
      open={open}
      onClose={onClose}
      title="Name and words"
      lead="Customers read these"
      foot={
        <div className="grid w-full gap-2">
          <FormError message={error} />
          {lock === "live" || lock === "waiting" ? (
            <Button variant="primary" size="lg" loading={busy} onClick={() => void run(start)}>
              Change it
            </Button>
          ) : (
            <Button variant="primary" size="lg" onClick={onClose}>
              Done
            </Button>
          )}
        </div>
      }
    >
      <Words label="Its name" value={spec.name} max={80} disabled={!editing} placeholder="Standard clean" onChange={(name) => edit((s) => ({ ...s, name }))} />
      <div className="grid gap-2">
        <p className="font-semibold tracking-[-0.02em] text-strong">What it is</p>
        <AssistedTextArea aria-label="What it is" value={spec.summary} disabled={!editing} maxLength={1000} audience={{ label: "Customers see this." }} actions={STEPS} onChange={(summary) => edit((s) => ({ ...s, summary }))} placeholder="Kitchen, bathrooms, bedrooms and living areas." />
      </div>
      <label className="grid gap-2">
        <span className="font-semibold tracking-[-0.02em] text-strong">Kind of cleaning</span>
        <Select value={spec.category} disabled={!editing} onValueChange={(next) => edit((s) => ({ ...s, category: (next ?? s.category) as Spec["category"] }))} options={CATEGORIES.map((id) => ({ value: id, label: CATEGORY_LABELS[id] }))} />
      </label>
      <div className="grid gap-2">
        <p className="font-semibold tracking-[-0.02em] text-strong">One price buys one</p>
        <Pills label="One price buys one" items={[{ id: "visit", label: "Visit" }, { id: "turnover", label: "Turnover" }, { id: "job", label: "Job" }]} at={spec.visitWord} onPick={(visitWord) => editing && edit((s) => ({ ...s, visitWord }))} />
      </div>
      <ul>
        <SwitchLine label="Between two guests" detail="Beds, linens, restocking and the time you have" on={Boolean(spec.str?.enabled)} disabled={!editing} onChange={(enabled) => edit((s) => ({ ...s, str: enabled ? { ...(s.str ?? defaultStr()), enabled: true } : s.str ? { ...s.str, enabled: false } : null }))}>
          {spec.str?.enabled ? (
            <Link href={href("guests")} className="font-medium text-brand-700 underline-offset-4 hover:underline dark:text-brand-300">
              Set the times and linens
            </Link>
          ) : null}
        </SwitchLine>
      </ul>
    </Win>
  );
}

// ── What customers see, and what the team gets ───────────────────────────────────────────────────

const Group = ({ title, children }: { title: string; children: ReactNode }) => (
  <section aria-label={title}>
    <H2>{title}</H2>
    <div className="mt-1.5">{children}</div>
  </section>
);

function Seen({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { spec: changed, live, lock, changes, view } = useDesk();
  const [who, setWho] = useState<"customers" | "team">("customers");
  // With changes that aren't live, both can be looked at. What waits for a yes starts on what customers really see today.
  const both = live !== null && view.canDraft && changes.length > 0;
  const [picked, setPicked] = useState<"now" | "next" | null>(null);
  const which = picked ?? (lock === "waiting" ? "now" : "next");
  const spec = both && which === "now" ? live : changed;
  const job = usualJob(spec);
  const result = quote(spec, job.input);
  const price = shortPrice(spec);
  const priced = hasPrice(spec);
  const rooms = [...new Set(spec.included.map((item) => item.section?.trim() || "Everywhere"))];
  return (
    <Win open={open} onClose={onClose} title={who === "customers" ? "What customers see" : "What the team gets"}>
      <div className="flex flex-wrap gap-2">
        <Pills label="Who sees it" items={[{ id: "customers", label: "Customers" }, { id: "team", label: "The team" }]} at={who} onPick={setWho} />
        {both ? <Pills label="Which version" items={[{ id: "now", label: "Today" }, { id: "next", label: "With the changes" }]} at={which} onPick={setPicked} /> : null}
      </div>
      {who === "customers" ? (
        <>
          <div>
            <p className="text-sm font-medium text-muted-foreground">{KIND_WORDS[spec.category]}</p>
            <h3 className="text-2xl leading-tight font-semibold tracking-[-0.04em] text-strong">{spec.name || "No name yet"}</h3>
            <p className="mt-1 whitespace-pre-line text-strong">{spec.summary || "Nothing written yet."}</p>
          </div>
          <div>
            <Big className={!priced || result.totalCents === null ? "text-2xl" : undefined}>{!priced ? "No price yet" : result.totalCents === null ? "You look first" : shortCents(result.totalCents)}</Big>
            <p className="mt-1 text-sm text-muted-foreground">{!priced ? "Nobody can book it until there is one." : `${job.label}. ${result.outcome === "firm" ? "They can book this online" : result.outcome === "estimate" ? "Shown as about this much" : result.outcome === "walkthrough" ? "You look before you give a price" : `Asks for ${result.missing.join(", ")} first`}.${price.amount ? ` ${price.amount} ${price.unit}.` : ""}`}</p>
          </div>
          <Group title="Included">
            <ul className="grid grid-cols-2 gap-x-4 gap-y-2">
              {spec.included.length ? spec.included.map((item) => (
                <li key={item.id} className="flex items-start gap-2 text-strong">
                  <Tick className="mt-0.5 size-5" />
                  <span className="min-w-0 leading-snug">{item.label}</span>
                </li>
              )) : <li className="col-span-2 text-muted-foreground">Nothing yet.</li>}
            </ul>
          </Group>
          {spec.excluded.length ? <Group title="Not included"><p className="text-strong">{spec.excluded.join(", ")}</p></Group> : null}
          {spec.addOns.length ? (
            <Group title="They can add">
              <ul>
                {spec.addOns.map((extra) => (
                  <Line key={extra.id} label={<span className="font-normal">{extra.label}</span>}>
                    <span className="font-semibold text-strong">{spec.included.some((item) => item.id === extra.coversItemId) ? "Included" : `${shortCents(extra.priceCents)} ${addOnWord(extra)}`}</span>
                  </Line>
                ))}
              </ul>
            </Group>
          ) : null}
          {spec.modifiers.recurring.enabled && spec.modifiers.recurring.options.length ? (
            <Group title="If they come back">
              <ul>
                {spec.modifiers.recurring.options.map((option) => (
                  <Line key={option.schedule} label={<span className="font-normal">{scheduleLabel(option.schedule)}</span>}>
                    <span className="font-semibold text-strong">{option.discount.value ? `${option.discount.kind === "percent" ? `${option.discount.value}%` : shortCents(option.discount.value)} off each visit` : "The same price"}</span>
                  </Line>
                ))}
              </ul>
            </Group>
          ) : null}
          {spec.questions.length ? (
            <Group title="What we ask them">
              <ul className="grid gap-1 text-strong">
                {spec.questions.map((q) => (
                  <li key={q.id}>
                    {q.label}
                    {q.required ? "" : " (if they like)"}
                  </li>
                ))}
              </ul>
            </Group>
          ) : null}
        </>
      ) : (
        <>
          <Row icon={Clock} title={`${result.time.crewSize} ${result.time.crewSize === 1 ? "cleaner" : "cleaners"}, ${aboutHours(result.time.elapsedMinutes).toLowerCase()}`} detail={`${job.label}. ${Math.round((result.time.laborMinutes / 60) * 100) / 100} cleaner hours in all`} />
          {spec.team.skills.length ? <Small>Only cleaners who can do {spec.team.skills.join(", ")} are asked.</Small> : null}
          {rooms.map((room) => (
            <Group key={room} title={room}>
              <ul>
                {spec.included.filter((item) => (item.section?.trim() || "Everywhere") === room).map((item) => (
                  <Line key={item.id} label={<span className="font-normal">{item.label}</span>}>
                    {item.requiresPhoto ? (
                      <span className="inline-flex items-center gap-1.5 text-sm font-semibold text-brand-700 dark:text-brand-300">
                        <CameraIcon aria-hidden className="size-4.5" /> Photo
                      </span>
                    ) : null}
                  </Line>
                ))}
              </ul>
            </Group>
          ))}
          {spec.teamNotes ? <Group title="Notes"><p className="whitespace-pre-line text-strong">{spec.teamNotes}</p></Group> : null}
          {result.str ? <Group title="Between two guests"><p className="text-strong">{result.str.linenSets} linen {result.str.linenSets === 1 ? "set" : "sets"}, {result.str.loads} laundry {result.str.loads === 1 ? "load" : "loads"}.{result.str.restock.length ? ` Restock ${result.str.restock.map((row) => `${row.quantity} ${row.label.toLowerCase()}`).join(", ")}.` : ""}</p></Group> : null}
          {spec.walkthroughNotes.length ? <Group title="Stop and call when"><p className="text-strong">{spec.walkthroughNotes.join(", ")}</p></Group> : null}
        </>
      )}
    </Win>
  );
}

// ── 9.29 and bringing it back ────────────────────────────────────────────────────────────────────

/**
 * Asks to stop (or start) offering it, and for the Owner says yes to exactly that at once, so one press is enough. The request and
 * the yes are both kept, as when a Manager asks. If the yes can't be given, the request stays waiting on the service's page.
 */
function useArchive() {
  const convex = useConvex();
  const { companyId } = useCompany();
  const { view, go } = useDesk();
  const request = useMutation(api.services.requestArchive);
  const approve = useMutation(api.services.approve);
  return async (reason: string, restore: boolean) => {
    const { changeId } = await request({ companyId, serviceId: view.service.id, reason, ...(restore ? { restore: true } : {}) });
    if (view.canPublish) {
      const change = await convex.query(api.services.change, { companyId, changeId: changeId as Id<"serviceChanges"> });
      await approve({ companyId, changeId, hash: change.hash, publish: true });
    }
    go(null);
  };
}

function Stop({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { view } = useDesk();
  const archive = useArchive();
  const { busy, error, run } = useRun();
  const [reason, setReason] = useState("");
  const live = view.forms.filter((form) => form.live);
  const owner = view.owner ?? "the Owner";
  return (
    <Win
      open={open}
      onClose={onClose}
      title="Stop offering it?"
      foot={
        <div className="grid w-full gap-2">
          <FormError message={error} />
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" size="lg" className="flex-1" loading={busy} disabled={!reason.trim()} onClick={() => void run(() => archive(reason.trim(), false))}>
              {view.canPublish ? "Stop offering it" : `Ask ${owner}`}
            </Button>
            <Button variant="outline" size="lg" onClick={onClose}>
              Keep it
            </Button>
          </div>
        </div>
      }
    >
      <div className="grid gap-2.5">
        {view.plans ? <Row icon={CalendarIcon} title={`${view.plans} regular ${view.plans === 1 ? "client uses" : "clients use"} it`} detail="They book no more until you decide on each" /> : null}
        {live.length ? <Row icon={Globe} title={`${live.length} booking ${live.length === 1 ? "form drops" : "forms drop"} it`} detail={live.map((form) => form.name).join(", ")} /> : null}
        {view.ownPrices.length ? <Row icon={MapPin} title={`${view.ownPrices.length} own ${view.ownPrices.length === 1 ? "price" : "prices"}`} detail="Kept, in case you bring it back" /> : null}
        <Row icon={ListChecks} title="Booked visits stay" detail="Same day, same price" />
      </div>
      <Words label="Why?" value={reason} placeholder="We only do deep cleans now" onChange={setReason} />
      <Small>You can bring it back any time.</Small>
    </Win>
  );
}

function Again({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { view, spec } = useDesk();
  const archive = useArchive();
  const { busy, error, run } = useRun();
  const [reason, setReason] = useState("");
  const price = shortPrice(spec);
  return (
    <Win
      open={open}
      onClose={onClose}
      title="Offer it again?"
      foot={
        <div className="grid w-full gap-2">
          <FormError message={error} />
          <Button variant="primary" size="lg" loading={busy} disabled={!reason.trim()} onClick={() => void run(() => archive(reason.trim(), true))}>
            {view.canPublish ? "Bring it back" : `Ask ${view.owner ?? "the Owner"}`}
          </Button>
        </div>
      }
    >
      <Row icon={ListChecks} title={view.live ? `Version ${view.live.version}, as it was` : "As it was"} detail={price.amount ? `${price.amount} ${price.unit}, ${spec.included.length} tasks` : undefined} />
      <Words label="Why?" value={reason} placeholder="Clients keep asking for it" onChange={setReason} />
      <Small>New visits can use it right away.</Small>
    </Win>
  );
}

// ── 9.28 ─────────────────────────────────────────────────────────────────────────────────────────

/** Two people changed it. What is different, side by side, and one press for each. */
function Two({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { state, spec, view, keepMine, loadTheirs } = useDesk();
  const both = useRef<HTMLDivElement>(null);
  const by = state?.kind === "conflict" ? state.by : "";
  const theirs = view.draft?.spec ?? null;
  const lines = open && theirs ? describeChanges(theirs, spec) : [];
  const pairs = lines.map((line) => ({ line, pair: beforeAfter(line) }));
  const who = by.startsWith("Selestial") ? "Selestial" : firstName(by);
  const choice = (mine: boolean) => (
    <button
      type="button"
      onClick={() => {
        if (mine) keepMine();
        else loadTheirs();
        onClose();
      }}
      className={cn("grid cursor-pointer gap-3 rounded-3xl p-5 text-left", PRESS, mine && TRACE)}
    >
      <span className="flex items-center gap-3">
        <Who name={mine ? "You" : by} className="size-10" />
        <span className="text-lg font-semibold tracking-[-0.03em] text-strong">Keep {mine ? "yours" : `${who}’s`}</span>
      </span>
      <span className="grid gap-1.5">
        {pairs.length ? pairs.slice(0, 6).map(({ line, pair }) =>
          pair ? (
            <span key={line} className="flex justify-between gap-3 text-strong">
              {pair.label}
              <strong className={cn("shrink-0 text-right font-semibold", FIG)}>{mine ? pair.after : pair.before}</strong>
            </span>
          ) : mine ? (
            <span key={line} className="text-strong">
              {line}
            </span>
          ) : null,
        ) : <span className="text-muted-foreground">The same words and prices.</span>}
      </span>
    </button>
  );
  return (
    <Win open={open} onClose={onClose} title={`${who} saved first`} lead="Pick which one to keep" focus={both}>
      {/* It opens by itself while someone is typing, so the next key must not pick one: the focus lands on neither. */}
      <div ref={both} tabIndex={-1} role="group" aria-label="Pick which one to keep" className="grid gap-5 outline-none">
        {choice(true)}
        {choice(false)}
      </div>
      <Small>Nothing is lost until you pick.</Small>
    </Win>
  );
}
