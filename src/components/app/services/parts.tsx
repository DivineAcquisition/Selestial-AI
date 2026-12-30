"use client";

/**
 * The pages of one service, one job each: its price, when the price changes, what is included, the extras, who goes, where it is
 * booked, the time between two guests, homes with their own price, what it leaves, every version, and what a draft still needs.
 * They all read and write the same desk (./desk.tsx), so nothing typed on one is lost on another.
 */
import { useMutation } from "convex/react";
import Link from "next/link";
import { useId, useMemo, useState, type ReactNode } from "react";

import { FOCUS } from "@/components/app/agreements/look";
import { Agent, AgentLine, HAIR, NEED, Row } from "@/components/app/buildings/look";
import { Box, H2, Named, Pills, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { OpenButton } from "@/components/app/open-button";
import { BathtubIcon, Bed, CameraIcon, ChevronRight, CookingPotIcon, HistoryIcon, HomeLineIcon, Plus, RollbackIcon, ScaleIcon, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { ListInput } from "@/components/ui/fields";
import { useConfirm } from "@/components/ui/fields/confirm";
import { Select } from "@/components/ui/selection";
import { aboutHours, checked, firstName, plainMoney, roundDollars } from "@/lib/app/service-words";
import { changePath, newId, SERVICES_ROOT, type PartId } from "@/lib/app/services";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { shortCents, usualJob } from "../../../../convex/lib/services/card";
import { quote } from "../../../../convex/lib/services/engine";
import { profitability } from "../../../../convex/lib/services/profit";
import { defaultStr, type Spec, type Str } from "../../../../convex/lib/services/spec";
import { hasPrice, sampleInputs } from "../../../../convex/lib/services/store";
import { useDesk } from "./desk";
import { FinishBody } from "./finish";
import { AddLine, Big, FIG, Fold, Line, Money, MoneyRow, NumberRow, Off, Sel, SelLine, StepRow, SwitchLine, Tag, Tick, typed, Win, Words } from "./look";
import { MovesBody } from "./moves";
import { ChangeBadge } from "./shared";
import { Own } from "./own";
import { Page, Problems } from "./page";
import { methodSays, PriceBody } from "./price";

const plural = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
const shortDay = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric" });
const NUMBERS = ["No", "One", "Two", "Three", "Four", "Five", "Six"];

export function PartPage({ part }: { part: PartId }) {
  switch (part) {
    case "price": return <Price />;
    case "when": return <When />;
    case "included": return <Included />;
    case "extras": return <Extras />;
    case "team": return <Team />;
    case "booking": return <Booking />;
    case "guests": return <Guests />;
    case "own": return <Own />;
    case "costs": return <CostsPart />;
    case "history": return <History />;
    case "finish": return <Finish />;
  }
}

// ── 9.1 and 9.4 ──────────────────────────────────────────────────────────────────────────────────

function Price() {
  const { spec, href } = useDesk();
  return (
    <Page
      title={methodSays(spec)}
      chips={[hasPrice(spec) ? "Is this price right?" : "Help me price it", "What do others charge near us?"]}
      action={
        <Link href={href("price", "method")} scroll={false} className={buttonClasses({ variant: "outline" })}>
          Another way
        </Link>
      }
    >
      <PriceBody />
      <Problems prefix="pricing" />
    </Page>
  );
}

const When = () => (
  <Page title="When the price changes." chips={["Charge more on Saturdays", "What does each one do?"]}>
    <MovesBody />
    <Problems prefix="modifiers" />
  </Page>
);

// ── 9.2 ──────────────────────────────────────────────────────────────────────────────────────────

const ROOMS: [RegExp, LucideIcon][] = [[/kitchen|cook|dish/i, CookingPotIcon], [/bath|toilet|shower/i, BathtubIcon], [/bed|linen|sleep/i, Bed]];
const roomIcon = (name: string) => ROOMS.find(([words]) => words.test(name))?.[1] ?? HomeLineIcon;

function Included() {
  const { spec, edit, editing, href } = useDesk();
  const rooms = [...new Set(spec.included.map((item) => item.section?.trim() || "Everywhere"))];
  const photos = spec.included.filter((item) => item.requiresPhoto).length;
  const set = (id: string, patch: Partial<Spec["included"][number]>) => edit((s) => ({ ...s, included: s.included.map((item) => (item.id === id ? { ...item, ...patch } : item)) }));
  const remove = (id: string) => edit((s) => ({ ...s, included: s.included.filter((item) => item.id !== id), addOns: s.addOns.map((a) => (a.coversItemId === id ? { ...a, coversItemId: undefined } : a)) }));
  return (
    <Page
      title={spec.included.length ? `${plural(spec.included.length, "task")} on every ${spec.visitWord}.` : "Nothing included yet."}
      chips={["What did we forget?", "Write the description"]}
      action={
        <Link href={href("included", "words")} scroll={false} className={buttonClasses({ variant: "outline" })}>
          Name and words
        </Link>
      }
    >
      <div className="grid items-start gap-4 @4xl/main:grid-cols-[minmax(0,1fr)_21rem]">
        <Box label="Tasks" className="grid gap-4">
          {rooms.map((room) => {
            const Icon = roomIcon(room);
            return (
              <section key={room} aria-label={room}>
                <h2 className="flex items-center gap-2 font-semibold tracking-[-0.02em] text-strong">
                  <Icon aria-hidden className="size-5 text-brand-300" />
                  {room}
                </h2>
                <ul className="mt-1">
                  {spec.included
                    .filter((item) => (item.section?.trim() || "Everywhere") === room)
                    .map((item) => (
                      <li key={item.id} className={cn("flex min-h-12 items-center gap-2 py-1", HAIR)}>
                        <input aria-label={`Task in ${room}`} disabled={!editing} value={item.label} maxLength={200} onChange={(event) => set(item.id, { label: event.target.value })} className={cn("h-10 min-w-0 flex-1 rounded-lg bg-transparent text-base text-strong outline-none disabled:opacity-100", editing && "-ml-2 px-2 hover:bg-brand-500/[.05] focus-visible:bg-white focus-visible:shadow-[0_0_0_2px_#6838ef] dark:focus-visible:bg-white/10")} />
                        {editing || item.requiresPhoto ? (
                          <button type="button" disabled={!editing} aria-pressed={item.requiresPhoto} aria-label={`A photo of ${item.label || "this task"}`} title={item.requiresPhoto ? "Cleaners add a photo" : "Ask for a photo"} onClick={() => set(item.id, { requiresPhoto: !item.requiresPhoto })} className={cn("inline-flex h-9 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 text-sm font-semibold disabled:cursor-default pointer-coarse:h-11", FOCUS, item.requiresPhoto ? "bg-brand-500 text-white" : "text-muted-foreground hover:bg-brand-500/[.08]")}>
                            <CameraIcon aria-hidden className="size-4.5" />
                            {item.requiresPhoto ? "Photo" : null}
                          </button>
                        ) : null}
                        <Off label={`Remove ${item.label || "this task"}`} disabled={!editing} onPress={() => remove(item.id)} />
                      </li>
                    ))}
                </ul>
              </section>
            );
          })}
          {editing ? <AddTask rooms={rooms} /> : null}
          {!editing && !spec.included.length ? <Small>No tasks yet.</Small> : null}
        </Box>
        <div className="grid gap-3">
          <Named title="Not included">
            <ul className="flex flex-wrap gap-1.5">
              {spec.excluded.map((thing) => (
                <li key={thing} className={cn("inline-flex min-h-9 items-center rounded-full bg-brand-500/[.07] text-sm text-strong dark:bg-brand-500/20", editing ? "pl-3.5" : "px-3.5")}>
                  {thing}
                  <Off label={`Remove ${thing}`} disabled={!editing} onPress={() => edit((s) => ({ ...s, excluded: s.excluded.filter((x) => x !== thing) }))} />
                </li>
              ))}
              {spec.excluded.length ? null : <li className="text-sm text-muted-foreground">Nothing listed.</li>}
            </ul>
            {editing ? <AddLine label="Something you don’t include" placeholder="Inside the oven" onAdd={(text) => edit((s) => ({ ...s, excluded: [...new Set([...s.excluded, text])] }))} /> : null}
          </Named>
          <TeamNotes />
          <Row picture={<Agent agent="quality" className="size-10" />} title={photos ? `${plural(photos, "task")} ${photos === 1 ? "needs" : "need"} a photo` : "No photos asked for"} detail={photos ? "Cleaners add them before they finish" : editing ? "Press the camera beside a task" : "Cleaners just tick each task"} />
          {spec.str?.enabled ? <Row icon={Bed} title="Between two guests" detail="The time, linens and restocking" href={href("guests")} /> : null}
        </div>
      </div>
      <Problems prefix={["included", "excluded", "name", "summary"]} />
    </Page>
  );
}

function AddTask({ rooms }: { rooms: readonly string[] }) {
  const { edit } = useDesk();
  const [label, setLabel] = useState("");
  const [room, setRoom] = useState("");
  const list = useId();
  const add = () => {
    if (!label.trim()) return;
    const section = room.trim() && room.trim() !== "Everywhere" ? room.trim() : undefined;
    edit((s) => ({ ...s, included: [...s.included, { id: newId(`${section ?? ""} ${label}`, s.included.map((item) => item.id)), label: label.trim(), ...(section ? { section } : {}), requiresPhoto: false }] }));
    setLabel("");
  };
  const onKey = (event: React.KeyboardEvent) => event.key === "Enter" && (event.preventDefault(), add());
  return (
    <div className="grid gap-2 rounded-2xl border-2 border-dashed border-[#d3c5fa] p-3 @2xl/main:grid-cols-[minmax(0,1fr)_10rem_auto] dark:border-white/20">
      <input aria-label="A new task" value={label} maxLength={200} placeholder="Add a task" onChange={(event) => setLabel(event.target.value)} onKeyDown={onKey} className={cn(typed, "h-11 px-3.5")} />
      <input aria-label="Its room" value={room} maxLength={60} list={list} placeholder="Room" onChange={(event) => setRoom(event.target.value)} onKeyDown={onKey} className={cn(typed, "h-11 px-3.5")} />
      <datalist id={list}>
        {rooms.map((name) => (
          <option key={name} value={name} />
        ))}
      </datalist>
      <Button variant="outline" size="lg" disabled={!label.trim()} onClick={add}>
        <Plus aria-hidden /> Add
      </Button>
    </div>
  );
}

function TeamNotes() {
  const { spec, edit, editing } = useDesk();
  return (
    <Box label="Only the team sees" className="grid gap-2">
      {editing ? <Words label="Only the team sees" rows={3} value={spec.teamNotes} max={4000} placeholder="Shoes off. Use the blue cloth on glass." onChange={(teamNotes) => edit((s) => ({ ...s, teamNotes }))} /> : <><H2>Only the team sees</H2><p className="whitespace-pre-line text-strong">{spec.teamNotes || <span className="text-muted-foreground">Nothing yet.</span>}</p></>}
    </Box>
  );
}

// ── 9.3 ──────────────────────────────────────────────────────────────────────────────────────────

type Extra = Spec["addOns"][number];
const perWord = (extra: Extra) => (extra.per === "hour" ? "an hour" : extra.per === "item" ? `each ${extra.itemWord?.trim() || "one"}` : "once a visit");
export const coveredBy = (spec: Spec, extra: Extra) => (extra.coversItemId ? (spec.included.find((item) => item.id === extra.coversItemId) ?? null) : null);

function Extras() {
  const { spec, live, edit, editing } = useDesk();
  const [at, setAt] = useState<string | "new" | null>(null);
  const set = (id: string, patch: Partial<Extra>) => edit((s) => ({ ...s, addOns: s.addOns.map((a) => (a.id === id ? { ...a, ...patch } : a)) }));
  const count = spec.addOns.length;
  const twice = spec.addOns.filter((extra) => coveredBy(spec, extra));
  const sold = spec.addOns.find((extra) => spec.excluded.some((thing) => thing.trim().toLowerCase() === extra.label.trim().toLowerCase()));
  const open = at && at !== "new" ? spec.addOns.find((extra) => extra.id === at) : undefined;
  return (
    <Page
      title={count ? `${plural(count, "extra")} they can add.` : "No extras yet."}
      chips={["What extras do others sell?", "Add one for pet hair"]}
      action={
        <Button variant="outline" onClick={() => setAt("new")}>
          <Plus aria-hidden /> Add an extra
        </Button>
      }
    >
      {count ? (
        <Box label="Extras">
          <ul>
            {spec.addOns.map((extra) => {
              const inside = coveredBy(spec, extra);
              const was = live?.addOns.find((row) => row.id === extra.id);
              const time = extra.laborMinutes ? `${extra.per === "visit" ? "Adds" : `${perWord(extra).charAt(0).toUpperCase()}${perWord(extra).slice(1)},`} ${extra.laborMinutes} minutes` : extra.per === "visit" ? undefined : perWord(extra);
              const detail = live && !was ? <span className={NEED}>New</span> : was && was.priceCents !== extra.priceCents ? <span className={NEED}>was {shortCents(was.priceCents)}</span> : time;
              if (inside)
                return (
                  <li key={extra.id} className={cn("flex min-h-14 items-center gap-3 py-2", HAIR)}>
                    <OpenButton onClick={() => setAt(extra.id)} className={cn("min-w-0 flex-1 cursor-pointer rounded-lg text-left leading-tight", FOCUS)}>
                      <span className="block font-semibold tracking-[-0.02em] text-strong">{extra.label}</span>
                      <span className="block text-sm text-muted-foreground">Already in the clean, as {inside.label.toLowerCase()}</span>
                    </OpenButton>
                    <Tag on>Included</Tag>
                    <Off label={`Remove ${extra.label}`} disabled={!editing} onPress={() => edit((s) => ({ ...s, addOns: s.addOns.filter((a) => a.id !== extra.id) }))} />
                  </li>
                );
              return (
                <MoneyRow key={extra.id} label={extra.label || "New extra"} detail={detail} cents={extra.priceCents} none="0" disabled={!editing} onOpen={() => setAt(extra.id)} onCents={(c) => set(extra.id, { priceCents: c ?? 0 })}>
                  <Off label={`Remove ${extra.label || "this extra"}`} disabled={!editing} onPress={() => edit((s) => ({ ...s, addOns: s.addOns.filter((a) => a.id !== extra.id) }))} />
                </MoneyRow>
              );
            })}
          </ul>
        </Box>
      ) : (
        <Box label="Extras" className="grid justify-items-start gap-1">
          <H2>Something they can add</H2>
          <Small>Inside the oven, windows, pet hair. Each has its own price.</Small>
        </Box>
      )}
      {twice.length ? <Row picture={<Sel className="size-10" />} title={`${twice[0]!.label} is already in the clean`} detail="So nobody is charged for it twice" /> : sold ? <Row picture={<Sel className="size-10" />} title={`${sold.label} isn’t in the clean`} detail="So it’s right to sell it here" /> : null}
      <Problems prefix="addOns" />
      <ExtraWindow key={at ?? "closed"} open={at !== null} extra={open} onClose={() => setAt(null)} />
    </Page>
  );
}

/** 9.25: a new extra, or everything about one there is. A new one joins the draft only when it is added. */
function ExtraWindow({ open, extra, onClose }: { open: boolean; extra?: Extra; onClose: () => void }) {
  const { spec, edit, editing } = useDesk();
  const [fresh, setFresh] = useState<Extra>(() => ({ id: newId("extra", spec.addOns.map((a) => a.id)), label: "", priceCents: 0, per: "visit", laborMinutes: 30, maxQuantity: 1 }));
  const row = extra ?? fresh;
  const off = !editing;
  const set = (patch: Partial<Extra>) => (extra ? edit((s) => ({ ...s, addOns: s.addOns.map((a) => (a.id === extra.id ? { ...a, ...patch } : a)) })) : setFresh((now) => ({ ...now, ...patch })));
  return (
    <Win
      open={open}
      onClose={onClose}
      title={extra ? extra.label || "This extra" : "Add an extra"}
      foot={
        extra ? (
          <Button variant="primary" size="lg" className="flex-1" onClick={onClose}>
            Done
          </Button>
        ) : (
          <Button
            variant="primary"
            size="lg"
            className="flex-1"
            disabled={off || !row.label.trim()}
            onClick={() => {
              edit((s) => ({ ...s, addOns: [...s.addOns, { ...fresh, label: fresh.label.trim() }] }));
              onClose();
            }}
          >
            Add it
          </Button>
        )
      }
    >
      <Words label="What is it?" value={row.label} max={80} disabled={off} placeholder="Inside the fridge" onChange={(label) => set({ label })} />
      <Pills label="How it is charged" items={[{ id: "visit", label: "Once a visit" }, { id: "item", label: "Each one" }, { id: "hour", label: "By the hour" }]} at={row.per} onPick={(per) => !off && set({ per })} />
      {row.per === "item" ? <Words label="One what?" value={row.itemWord ?? ""} max={30} disabled={off} placeholder="window" onChange={(itemWord) => set({ itemWord })} /> : null}
      <ul>
        <MoneyRow label="Price" detail={perWord(row)} cents={row.priceCents || null} none="0" disabled={off} onCents={(c) => set({ priceCents: c ?? 0 })} />
        <NumberRow label="Adds" unit="min" disabled={off} value={row.laborMinutes} onValue={(v) => set({ laborMinutes: v ?? 0 })} />
        <NumberRow label="Most in one visit" min={1} disabled={off} value={row.maxQuantity} onValue={(v) => set({ maxQuantity: Math.max(1, v ?? 1) })} />
      </ul>
      <label className="grid gap-2">
        <span className="font-semibold tracking-[-0.02em] text-strong">Is it in the clean already?</span>
        <Select value={row.coversItemId ?? ""} disabled={off} onValueChange={(next) => set({ coversItemId: next || undefined })} options={spec.included.map((item) => ({ value: item.id, label: `${item.section ? `${item.section}: ` : ""}${item.label}` }))} emptyLabel="No, charge for it" placeholder="No, charge for it" searchable="auto" />
        <span className="text-sm text-muted-foreground">Pick the task and customers see it as included.</span>
      </label>
    </Win>
  );
}

// ── 9.5 ──────────────────────────────────────────────────────────────────────────────────────────

function Team() {
  const { view, spec, edit, editing } = useDesk();
  const { companyId } = useCompany();
  const off = !editing;
  const set = (patch: Partial<Spec["team"]>) => edit((s) => ({ ...s, team: { ...s.team, ...patch } }));
  const review = useStableQuery(api.services.reviewPreview, view.draft && view.canDraft ? { companyId, serviceId: view.service.id } : "skip");
  const notes = checked(view.waiting && !view.waiting.moved ? view.waiting.checks : (review?.draft?.checks ?? []));
  const time = useMemo(() => quote(spec, usualJob(spec).input).time, [spec]);
  const { crewSize } = spec.team;
  return (
    <Page title={`${NUMBERS[time.crewSize] ?? time.crewSize} ${time.crewSize === 1 ? "cleaner" : "cleaners"}, ${aboutHours(time.elapsedMinutes).toLowerCase()}.`} chips={["How long did the last ones take?", "What if we send two?"]}>
      <div className="grid items-start gap-4 @4xl/main:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="grid gap-3">
          <Box label="Who goes" className="grid gap-2.5">
            <StepRow label="Usually" value={crewSize} min={1} max={12} disabled={off} onValue={(n) => set({ crewSize: n, maxCrew: Math.max(spec.team.maxCrew, n) })} />
            <StepRow label="At most" value={spec.team.maxCrew} min={crewSize} max={12} disabled={off} onValue={(maxCrew) => set({ maxCrew })} />
            <ul>
              <NumberRow label="Longest a visit runs" unit="hours" step={0.5} disabled={off} value={Math.round((spec.team.maxVisitMinutes / 60) * 100) / 100} onValue={(h) => set({ maxVisitMinutes: Math.max(15, Math.round((h ?? 0) * 60)) })} />
              <NumberRow label="They arrive within" detail="Of the time you gave" unit="min" disabled={off} value={spec.team.arrivalWindowMinutes} onValue={(v) => set({ arrivalWindowMinutes: v ?? 0 })} />
            </ul>
          </Box>
          <Named title="What it takes">
            <ul>
              {spec.team.skills.map((skill) => (
                <Line key={skill} label={skill.charAt(0).toUpperCase() + skill.slice(1)} detail="Dispatch only asks people who can do it">
                  <Off label={`Remove ${skill}`} disabled={off} onPress={() => set({ skills: spec.team.skills.filter((x) => x !== skill) })} />
                </Line>
              ))}
              {spec.requirements.map((need) => (
                <Line key={need.id} label={need.label} detail={need.confirmed ? "You said you have it" : "Say yes only if you have it today"}>
                  {need.confirmed ? <Tick /> : editing ? <Button variant="outline" onClick={() => edit((s) => ({ ...s, requirements: s.requirements.map((row) => (row.id === need.id ? { ...row, confirmed: true } : row)) }))}>We have it</Button> : <Tag>Not yet</Tag>}
                  <Off label={`Remove ${need.label}`} disabled={off} onPress={() => edit((s) => ({ ...s, requirements: s.requirements.filter((row) => row.id !== need.id) }))} />
                </Line>
              ))}
              {spec.team.skills.length + spec.requirements.length ? null : <li className="text-sm text-muted-foreground">Any ready cleaner can be asked.</li>}
            </ul>
            {editing ? (
              <div className="grid gap-2 @2xl/main:grid-cols-2">
                <AddLine label="A skill they need" placeholder="A skill, like windows" onAdd={(text) => set({ skills: [...new Set([...spec.team.skills, text.toLowerCase()])] })} />
                <AddLine label="Something your company needs" placeholder="Insurance, a ladder" onAdd={(text) => edit((s) => ({ ...s, requirements: [...s.requirements, { id: newId(text, s.requirements.map((row) => row.id)), label: text, confirmed: false }] }))} />
              </div>
            ) : null}
          </Named>
        </div>
        <div className="grid gap-3">
          {notes.map((note, i) => (
            <Box key={note.agent} trace={i === 0} label={note.title} className="grid gap-2">
              <AgentLine agent={note.agent} state={note.status === "ok" ? "Checked" : "Not sure"} tone={note.status === "ok" ? "wait" : "you"} title={note.agent === "recruiter" ? (note.status === "ok" ? "Enough cleaners can do it" : "Too few cleaners can do it") : note.status === "ok" ? "It fits a day" : "It may not fit"} />
              <Small>{note.detail}</Small>
            </Box>
          ))}
          {!notes.length ? <Row picture={<Agent className="size-10" />} title={`${aboutHours(time.elapsedMinutes)} there`} detail={`${usualJob(spec).label}. Your longest is ${Math.round((spec.team.maxVisitMinutes / 60) * 10) / 10} hours`} /> : null}
        </div>
      </div>
      <Problems prefix={["team", "requirements"]} />
    </Page>
  );
}

// ── 9.6 ──────────────────────────────────────────────────────────────────────────────────────────

type Question = Spec["questions"][number];
const answerWords = (q: Question) => {
  const look = q.walkthroughIf ? (q.walkthroughIf.atLeast !== undefined ? `. ${q.walkthroughIf.atLeast} or more means you look first` : q.walkthroughIf.equals ? `. “${q.walkthroughIf.equals}” means you look first` : "") : "";
  const kind = q.kind === "yes_no" ? "Yes or no" : q.kind === "number" ? "A number" : q.kind === "choice" ? q.options.join(", ") || "Pick one" : "In their words";
  return `${kind}${q.required ? "" : ", if they like"}${look}`;
};

function Booking() {
  const { view, spec, edit, editing } = useDesk();
  const [at, setAt] = useState<string | null>(null);
  const live = view.forms.filter((form) => form.live).length;
  const asks = spec.pricing.method === "custom_quote";
  const stopped = view.service.status === "archived";
  const job = usualJob(spec);
  const result = quote(spec, job.input);
  const add = () => {
    const id = newId("question", spec.questions.map((q) => q.id));
    edit((s) => ({ ...s, questions: [...s.questions, { id, label: "", kind: "yes_no", required: false, options: [], walkthroughIf: null }] }));
    setAt(id);
  };
  const title = stopped ? "Nobody can book it now." : !view.live ? "It can’t be booked yet." : live ? (asks ? "Customers ask for a price." : "Customers book it online.") : "It isn’t on a live form.";
  return (
    <Page title={title} chips={["Add a question about pets", "When should we look first?"]}>
      <div className="grid items-start gap-4 @4xl/main:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="grid gap-3">
          <Named title={asks ? "Where they ask" : "Where they book it"}>
            {view.forms.length ? (
              <ul>
                {view.forms.map((form) => (
                  <li key={form.id} className={HAIR}>
                    <Link href={`/app/agents/sales/booking-forms/${form.id}`} className={cn("flex min-h-14 items-center gap-3 rounded-lg py-2", FOCUS)}>
                      <span className="min-w-0 flex-1 leading-tight">
                        <span className="block font-semibold tracking-[-0.02em] text-strong">{form.name}</span>
                        <span className="block text-sm text-muted-foreground">{form.live ? (view.live ? (asks ? "Takes their request" : "Shows the price") : "Once this is live") : "This form isn’t live yet"}</span>
                      </span>
                      <Tag on={form.live}>{form.live ? "Live" : "Not live"}</Tag>
                      <ChevronRight aria-hidden className="size-4 shrink-0 text-brand-300" />
                    </Link>
                  </li>
                ))}
              </ul>
            ) : (
              <Row icon={Plus} title="Put it on a booking form" detail="So customers can book it themselves" href="/app/agents/sales/booking-forms" />
            )}
          </Named>
          <Named
            title="What you ask first"
            action={
              editing ? (
                <Button variant="outline" onClick={add}>
                  <Plus aria-hidden /> Add a question
                </Button>
              ) : null
            }
          >
            {spec.questions.length ? (
              <ul>
                {spec.questions.map((q) => (
                  <li key={q.id} className={cn("flex min-h-14 items-center gap-2 py-1.5", HAIR)}>
                    <OpenButton onClick={() => setAt(q.id)} className={cn("flex min-w-0 flex-1 cursor-pointer items-center gap-3 rounded-lg py-1 text-left leading-tight", FOCUS)}>
                      <span className="min-w-0 flex-1">
                        <span className="block font-semibold tracking-[-0.02em] text-strong">{q.label || "New question"}</span>
                        <span className="block text-sm text-muted-foreground">{answerWords(q)}</span>
                      </span>
                      <ChevronRight aria-hidden className="size-4 shrink-0 text-brand-300" />
                    </OpenButton>
                    <Off label={`Remove ${q.label || "this question"}`} disabled={!editing} onPress={() => edit((s) => ({ ...s, questions: s.questions.filter((x) => x.id !== q.id) }))} />
                  </li>
                ))}
              </ul>
            ) : (
              <Small>Nothing beyond what the price needs.</Small>
            )}
          </Named>
        </div>
        <div className="grid gap-3">
          <Box trace label="What they get" className="grid gap-2">
            <H2>What they get</H2>
            <Big className={result.totalCents === null || !hasPrice(spec) ? "text-2xl" : undefined}>{!hasPrice(spec) ? "No price yet" : result.totalCents === null ? "You look first" : shortCents(result.totalCents)}</Big>
            <p className="flex items-center gap-2 text-[0.95rem] text-strong">
              {hasPrice(spec) && result.outcome === "firm" ? <Tick /> : null}
              {!hasPrice(spec) ? "Set the price first" : result.outcome === "firm" ? "A firm price, right away" : result.outcome === "estimate" ? "About this much. You confirm it" : result.outcome === "walkthrough" ? "You look, then give a price" : `Asks for ${result.missing.join(", ") || "a little more"}`}
            </p>
            <Small>{job.label}</Small>
          </Box>
          <Named title="You look first when">
            <ul>
              {spec.walkthroughNotes.map((note) => (
                <Line key={note} label={<span className="font-normal">{note}</span>}>
                  <Off label={`Remove ${note}`} disabled={!editing} onPress={() => edit((s) => ({ ...s, walkthroughNotes: s.walkthroughNotes.filter((x) => x !== note) }))} />
                </Line>
              ))}
              {spec.walkthroughNotes.length ? null : <li className="text-sm text-muted-foreground">Never, right now.</li>}
            </ul>
            {editing ? <AddLine label="When you look first" placeholder="Homes over 5,000 sq ft" onAdd={(text) => edit((s) => ({ ...s, walkthroughNotes: [...new Set([...s.walkthroughNotes, text])] }))} /> : null}
          </Named>
        </div>
      </div>
      <Problems prefix={["questions", "walkthrough"]} />
      <QuestionWindow id={at} onClose={() => setAt(null)} />
    </Page>
  );
}

function QuestionWindow({ id, onClose }: { id: string | null; onClose: () => void }) {
  const { spec, edit, editing } = useDesk();
  const q = spec.questions.find((row) => row.id === id);
  const set = (patch: Partial<Question>) => edit((s) => ({ ...s, questions: s.questions.map((row) => (row.id === id ? { ...row, ...patch } : row)) }));
  const off = !editing;
  const answers = q?.kind === "yes_no" ? ["yes", "no"] : (q?.options ?? []);
  return (
    <Win
      open={Boolean(q)}
      onClose={onClose}
      title="A question for customers"
      foot={
        <Button variant="primary" size="lg" className="flex-1" onClick={onClose}>
          Done
        </Button>
      }
    >
      {q ? (
        <>
          <Words label="What do you ask?" value={q.label} max={200} disabled={off} placeholder="Any pets?" onChange={(label) => set({ label })} />
          <Pills label="How they answer" items={[{ id: "yes_no", label: "Yes or no" }, { id: "number", label: "A number" }, { id: "choice", label: "Pick one" }, { id: "text", label: "Words" }]} at={q.kind} onPick={(kind) => !off && kind !== q.kind && set({ kind, walkthroughIf: null })} />
          {q.kind === "choice" ? (
            <div className="grid gap-2">
              <p className="font-semibold tracking-[-0.02em] text-strong">What they can pick</p>
              <ListInput disabled={off} value={q.options} onChange={(options) => set({ options })} noun="choice" placeholder="Type one and press Enter" />
            </div>
          ) : null}
          <ul>
            <SwitchLine label="They have to answer" detail="No price until they do" on={q.required} disabled={off} onChange={(required) => set({ required })} />
            {q.kind === "number" ? <NumberRow label="You look first at" detail="This many, or more" none="Never" disabled={off} value={q.walkthroughIf?.atLeast ?? null} onValue={(v) => set({ walkthroughIf: v === null ? null : { atLeast: v } })} /> : null}
          </ul>
          {q.kind === "yes_no" || q.kind === "choice" ? (
            <label className="grid gap-2">
              <span className="font-semibold tracking-[-0.02em] text-strong">You look first if they say</span>
              <Select value={q.walkthroughIf?.equals ?? ""} disabled={off} onValueChange={(next) => set({ walkthroughIf: next ? { equals: next } : null })} options={answers.map((answer) => ({ value: answer, label: answer }))} emptyLabel="Never" placeholder="Never" searchable="auto" />
            </label>
          ) : null}
        </>
      ) : null}
    </Win>
  );
}

// ── 9.19 ─────────────────────────────────────────────────────────────────────────────────────────

const clock = (time: string) => {
  const [h, m] = time.split(":").map(Number);
  if (h === undefined || Number.isNaN(h)) return time;
  return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
};
const RULES = [{ value: "included", label: "In the price" }, { value: "at_cost", label: "Billed after, at cost" }, { value: "cost_plus", label: "Billed after, plus a bit" }, { value: "host_supplied", label: "The host brings it" }];

function Guests() {
  const { spec, edit, editing } = useDesk();
  const off = !editing;
  const str = spec.str;
  const set = (patch: Partial<Str>) => edit((s) => ({ ...s, str: { ...(s.str ?? defaultStr()), ...patch } }));
  const flip = (enabled: boolean) => edit((s) => ({ ...s, str: enabled ? { ...(s.str ?? defaultStr()), enabled: true } : s.str ? { ...s.str, enabled: false } : null }));
  const result = useMemo(() => quote(spec, usualJob(spec).input), [spec]);
  if (!str?.enabled)
    return (
      <Page title="Not between two guests.">
        <Box label="Between two guests">
          <ul>
            <SwitchLine label="This is a clean between guests" detail="Adds beds, linens, restocking and the time you have" on={false} disabled={off} onChange={flip} />
          </ul>
        </Box>
      </Page>
    );
  const window = result.str?.windowMinutes ?? 0;
  const takes = result.time.elapsedMinutes;
  const spare = window - takes;
  const spareWords = Math.abs(spare) < 60 ? `${Math.abs(Math.round(spare))} minutes` : aboutHours(Math.abs(spare)).replace(/^About /, "about ");
  return (
    <Page title="Between two guests." chips={["Is that enough time?", "What should we restock?"]}>
      <Box trace label="The time you have" className="grid gap-4">
        <div className="flex items-center gap-4">
          <p className="shrink-0 leading-tight">
            <span className="block text-sm text-muted-foreground">Guests leave</span>
            <span className="text-xl font-semibold tracking-[-0.04em] text-strong">{clock(str.checkoutTime)}</span>
          </p>
          <div aria-hidden className="h-9 min-w-0 flex-1 overflow-hidden rounded-xl bg-brand-500/[.1] dark:bg-brand-500/20">
            {window > 0 ? (
              <span className="grid h-full place-items-center rounded-xl bg-brand-500 px-2 text-sm font-semibold whitespace-nowrap text-white" style={{ width: `${Math.min(100, Math.max(18, (takes / window) * 100))}%` }}>
                {aboutHours(takes).replace(/^About /, "").replace(" minutes", " min")}
              </span>
            ) : null}
          </div>
          <p className="shrink-0 text-right leading-tight">
            <span className="block text-sm text-muted-foreground">Guests come</span>
            <span className="text-xl font-semibold tracking-[-0.04em] text-strong">{clock(str.checkinTime)}</span>
          </p>
        </div>
        <p className="text-lg leading-tight font-semibold tracking-[-0.03em] text-strong">{window <= 0 ? "Set the two times below" : spare >= 0 ? `It fits, with ${spareWords} to spare` : `It doesn’t fit. It’s ${spareWords} short`}</p>
      </Box>
      <div className="grid items-start gap-4 @4xl/main:grid-cols-2">
        <div className="grid gap-3">
          <Named title="Beds and linens">
            <div className="grid grid-cols-2 gap-3">
              <Words label="Guests leave" type="time" value={str.checkoutTime} disabled={off} onChange={(checkoutTime) => set({ checkoutTime })} />
              <Words label="Guests come" type="time" value={str.checkinTime} disabled={off} onChange={(checkinTime) => set({ checkinTime })} />
            </div>
            <ul>
              <NumberRow label="Sets for each bed" step={0.5} disabled={off} value={str.linenSetsPerBed} onValue={(v) => set({ linenSetsPerBed: v ?? 0 })} />
              <NumberRow label="Deep clean every" detail="Turnovers" none="Never" min={1} disabled={off} value={str.deepCleanEveryTurnovers} onValue={(v) => set({ deepCleanEveryTurnovers: v === null || v < 1 ? null : Math.round(v) })} />
            </ul>
            <H2>Laundry</H2>
            <Pills label="Where the laundry is done" items={[{ id: "on_site", label: "There" }, { id: "off_site", label: "Somewhere else" }, { id: "none", label: "Not us" }]} at={str.laundry.location} onPick={(location) => !off && set({ laundry: { ...str.laundry, location } })} />
            {str.laundry.location === "none" ? null : (
              <ul>
                <MoneyRow label="Each load" none="In the price" cents={str.laundry.loadCents || null} disabled={off} onCents={(c) => set({ laundry: { ...str.laundry, loadCents: c ?? 0 } })} />
                <NumberRow label="A load holds" unit="sets" step={0.5} disabled={off} value={str.setsPerLoad} onValue={(v) => set({ setsPerLoad: v ?? 1 })} />
                <NumberRow label="Hands-on time" detail="For each load" unit="min" disabled={off} value={str.laundry.loadMinutes} onValue={(v) => set({ laundry: { ...str.laundry, loadMinutes: v ?? 0 } })} />
                {str.laundry.location === "on_site" ? <NumberRow label="Most loads in one visit" disabled={off} value={str.laundry.maxLoads} onValue={(v) => set({ laundry: { ...str.laundry, maxLoads: v ?? 0 } })} /> : null}
              </ul>
            )}
          </Named>
        </div>
        <div className="grid gap-3">
          <Named title="Restock each time">
            <ul>
              {str.restock.map((item) => (
                <li key={item.id} className={cn("grid gap-2 py-3", HAIR)}>
                  <span className="flex items-center gap-2">
                    <input aria-label="What to restock" value={item.label} disabled={off} maxLength={80} onChange={(event) => set({ restock: str.restock.map((r) => (r.id === item.id ? { ...r, label: event.target.value } : r)) })} className={cn(typed, "h-11 min-w-0 flex-1 px-3.5")} />
                    <input aria-label={`How many ${item.label || "of them"}`} type="number" min={0} value={item.perTurnover} disabled={off} onChange={(event) => set({ restock: str.restock.map((r) => (r.id === item.id ? { ...r, perTurnover: Number(event.target.value) } : r)) })} className={cn(typed, "h-11 w-18 px-3 text-center font-semibold tabular-nums")} />
                    <Off label={`Remove ${item.label || "it"}`} disabled={off} onPress={() => set({ restock: str.restock.filter((r) => r.id !== item.id) })} />
                  </span>
                  <Select aria-label={`Who pays for ${item.label || "it"}`} value={item.rule} disabled={off} onValueChange={(next) => set({ restock: str.restock.map((r) => (r.id === item.id ? { ...r, rule: (next ?? r.rule) as typeof r.rule } : r)) })} options={RULES} />
                  {item.rule === "cost_plus" ? <NumberRow as="div" label="Plus" unit="%" disabled={off} value={item.markupPercent} onValue={(v) => set({ restock: str.restock.map((r) => (r.id === item.id ? { ...r, markupPercent: v ?? 0 } : r)) })} /> : null}
                </li>
              ))}
              {str.restock.length ? null : <li className="text-sm text-muted-foreground">Nothing to restock.</li>}
            </ul>
            {editing ? <AddLine label="Something to restock" placeholder="Toilet paper" onAdd={(label) => set({ restock: [...str.restock, { id: newId("item", str.restock.map((r) => r.id)), label, perTurnover: 1, rule: "included", markupPercent: 0 }] })} /> : null}
          </Named>
          <Named title="If it’s left a mess">
            <ul>
              {str.conditionCharges.map((charge) => (
                <MoneyRow key={charge.id} label={charge.label || "A charge"} cents={charge.amountCents || null} none="0" disabled={off} onCents={(c) => set({ conditionCharges: str.conditionCharges.map((x) => (x.id === charge.id ? { ...x, amountCents: c ?? 0 } : x)) })}>
                  <Off label={`Remove ${charge.label || "this charge"}`} disabled={off} onPress={() => set({ conditionCharges: str.conditionCharges.filter((x) => x.id !== charge.id) })} />
                </MoneyRow>
              ))}
              {str.conditionCharges.length ? null : <li className="text-sm text-muted-foreground">No extra charges.</li>}
            </ul>
            {editing ? <AddLine label="Something you charge for" placeholder="Extra trash" onAdd={(label) => set({ conditionCharges: [...str.conditionCharges, { id: newId("charge", str.conditionCharges.map((x) => x.id)), label, amountCents: 0 }] })} /> : null}
            <Small>Someone looks at the photos first. Never automatic.</Small>
          </Named>
          {editing ? (
            <Button variant="ghost" className="justify-self-start" onClick={() => flip(false)}>
              This isn’t between guests
            </Button>
          ) : null}
        </div>
      </div>
      <Problems prefix="str" />
    </Page>
  );
}

// ── 9.8 ──────────────────────────────────────────────────────────────────────────────────────────

const PARTS_OF = ["#4a1fc4", "#7c5cf0", "#a48bff", "#c9bbff", "#e0d8ff", "#8f86b8"];
/** What a cost is called on the page; the server's label otherwise. */
const COST_WORDS: Record<string, string> = { labor: "Cleaners", fees: "Card fee" };

function CostsPart() {
  const { view, spec: open, live, lock, costs } = useDesk();
  // While a change waits for a yes, this is what is live. What the change would leave is said beside it.
  const spec = lock === "waiting" && live ? live : open;
  const samples = useMemo(() => sampleInputs(spec).slice(0, 3), [spec]);
  const [at, setAt] = useState(() => String(Math.min(1, Math.max(0, samples.length - 1))));
  const sample = samples[Number(at)] ?? samples[0];
  if (!view.canPublish) return <Page plain title="Only the Owner sees this."><Small>What a service costs the company stays with the Owner.</Small></Page>;
  if (!costs?.pay)
    return (
      <Page plain title="What does it cost you?">
        <Box trace label="Your costs" className="grid justify-items-start gap-4">
          <SelLine title="Say what you pay, and see what you keep" />
          <Link href={`${SERVICES_ROOT}/setup`} className={buttonClasses({ variant: "primary" })}>
            Add your costs
          </Link>
        </Box>
      </Page>
    );
  const result = sample ? quote(spec, sample.input) : null;
  const asked = spec !== open && sample ? profitability(quote(open, sample.input), costs) : null;
  const profit = result && hasPrice(spec) ? profitability(result, costs) : null;
  if (!profit)
    return (
      <Page plain title="No price to measure yet.">
        <Row icon={ScaleIcon} title="Your costs" detail="Pay, supplies and what you want to keep" href={`${SERVICES_ROOT}/setup`} />
      </Page>
    );
  const keep = profit.contributionCents;
  const floor = costs.floorMarginPercent;
  const low = profit.contributionMarginPercent !== null && floor !== null && profit.contributionMarginPercent < floor;
  const lines = [...profit.costs, ...(profit.overheadCents ? [{ key: "overhead", label: "Rent, software, office", cents: profit.overheadCents, detail: "" }] : [])];
  const whole = Math.max(profit.revenueCents, lines.reduce((sum, line) => sum + line.cents, 0));
  const left = profit.afterOverheadCents ?? keep;
  return (
    <Page
      plain
      title={left >= 0 ? `You keep ${roundDollars(left)} of ${roundDollars(profit.revenueCents)}.` : `It costs ${shortCents(-left)} more than it brings.`}
      action={samples.length > 1 ? <Pills label="Which job" items={samples.map((row, i) => ({ id: String(i), label: row.label }))} at={at} onPick={setAt} /> : null}
      chips={["What if pay goes up $2?", "How do I keep half?"]}
    >
      <div className="grid items-start gap-4 @4xl/main:grid-cols-[minmax(0,1fr)_21rem]">
        <Box label="Where it goes" className="grid gap-4">
          <div role="img" aria-label={`Of ${shortCents(profit.revenueCents)}: ${lines.map((line) => `${COST_WORDS[line.key] ?? line.label} ${shortCents(line.cents)}`).join(", ")}, and you keep ${shortCents(Math.max(0, left))}`} className="flex h-11 w-full gap-0.5 overflow-hidden rounded-2xl">
            {lines.map((line, i) => (
              <span key={line.key} style={{ width: `${(line.cents / whole) * 100}%`, background: PARTS_OF[Math.min(i, PARTS_OF.length - 1)] }} />
            ))}
            {left > 0 ? <span className={cn("grid flex-1 place-items-center rounded-r-2xl border-2 border-brand-500 px-1 text-sm font-semibold whitespace-nowrap", FIG)}>{left / whole > 0.24 ? `You keep ${roundDollars(left)}` : ""}</span> : null}
          </div>
          <ul>
            {lines.map((line, i) => (
              <li key={line.key} className={cn("flex items-center gap-3 py-2.5", HAIR)}>
                <span aria-hidden className="size-3 shrink-0 rounded-full" style={{ background: PARTS_OF[Math.min(i, PARTS_OF.length - 1)] }} />
                <span className="min-w-0 flex-1 leading-tight">
                  <span className="block text-strong">{COST_WORDS[line.key] ?? line.label}</span>
                  {line.detail ? <span className="block text-sm text-muted-foreground">{plainMoney(line.detail)}</span> : null}
                </span>
                <span className="font-semibold text-strong tabular-nums">{shortCents(line.cents)}</span>
              </li>
            ))}
          </ul>
          <Small>
            {profit.overheadCents === null ? "Before rent, software and tax." : "Before tax."} {profit.missing.length ? `Not entered: ${profit.missing.join(", ").toLowerCase()}. ` : ""}Only you see this page.
          </Small>
          {asked && asked.contributionCents !== profit.contributionCents ? <Small>With the change that waits for your yes, it keeps {roundDollars(asked.contributionCents)} of {roundDollars(asked.revenueCents)}.</Small> : null}
        </Box>
        <div className="grid gap-3">
          <Box trace label={low ? "This price is low" : "This price is fine"} className="grid gap-3">
            <SelLine state={low ? "Look at this" : "Checked"} tone={low ? "you" : "wait"} title={floor === null ? `It keeps ${Math.round(profit.contributionMarginPercent ?? 0)}%` : low ? `It keeps ${Math.round(profit.contributionMarginPercent ?? 0)}%. You want ${floor}%` : "This price is fine"} />
            <ul>
              {profit.floorCents !== null ? <Line label="Least to charge" detail={floor !== null ? `Keeps ${floor}%` : "Your smallest job"}><Money>{roundDollars(Math.ceil(profit.floorCents / 100) * 100)}</Money></Line> : null}
              {profit.targetCents !== null ? <Line label="What you aim for" detail={`Keeps ${costs.targetMarginPercent}%`}><Money>{roundDollars(Math.ceil(profit.targetCents / 100) * 100)}</Money></Line> : null}
              {profit.perLaborHourCents !== null ? <Line label="For each cleaner hour" detail="Before costs"><Money>{roundDollars(profit.perLaborHourCents)}</Money></Line> : null}
            </ul>
          </Box>
          <Row icon={ScaleIcon} title="Your costs" detail="Pay, supplies and what you want to keep" href={`${SERVICES_ROOT}/setup`} />
        </div>
      </div>
    </Page>
  );
}

// ── 9.9 ──────────────────────────────────────────────────────────────────────────────────────────

/** A stopped or returned service is not "live" because the change that did it went through. */
const endWord = (row: { kind: string; state: string }) => (row.state !== "published" ? undefined : row.kind === "archive" ? "Stopped" : row.kind === "restore" ? "Back" : undefined);

function History() {
  const { view, href, changes } = useDesk();
  const { companyId } = useCompany();
  const back = useMutation(api.services.startRollback);
  const { ask, element } = useConfirm();
  const waiting = view.waiting;
  // A version is written when a change is sent, so one that was sent and never went live isn't part of the line.
  const went = new Set(view.changes.filter((row) => row.state === "published" && row.version !== null).map((row) => row.version));
  const versions = view.versions.filter((row) => row.live || went.has(row.version) || row.source === "settings" || !view.changes.some((change) => change.version === row.version));
  const others = view.changes.filter((row) => row.kind !== "publish" || row.state !== "published");
  const go = (version: number) =>
    void ask({
      title: `Go back to version ${version}?`,
      body: view.draft && changes.length ? "This replaces the changes you haven’t published. What is live stays until you publish." : "What is live stays until you publish this.",
      confirmLabel: "Go back to it",
      cancelLabel: "Leave it",
      action: async () => {
        await back({ companyId, serviceId: view.service.id, version, replaceDraft: view.draft !== null });
      },
    });
  return (
    <Page plain title={view.live ? `Version ${view.live.version} is ${view.service.status === "archived" ? "the last one" : "live"}.` : "Nothing has been live yet."} chips={["What changed this year?", "Who changed the price last?"]}>
      {element}
      <Box label="Every version">
        <ol className="grid">
          {waiting && waiting.kind === "publish" ? (
            <Step now label="Now" title={waiting.was && waiting.now?.amount ? `${waiting.was.amount ?? "No price"} to ${waiting.now.amount}` : (waiting.now?.amount ?? "A new version")} detail={`${waiting.mine ? "Your" : `${firstName(waiting.by)}’s`} change waits for ${view.canPublish ? "your" : "the Owner’s"} yes`} last={!versions.length}>
              <Link href={href(null)} className={buttonClasses({ variant: "primary" })}>
                Open it
              </Link>
            </Step>
          ) : null}
          {versions.map((row, i) => (
            <Step key={row.version} live={row.live} label={String(row.version)} title={plainMoney(row.summary)} detail={`${row.live ? "Live since " : ""}${shortDay(row.live && view.service.publishedAt ? view.service.publishedAt : row.createdAt)}. ${row.source === "settings" ? "From Settings" : row.source === "rollback" ? `${firstName(row.by)} went back to version ${row.basedOn}` : `${row.by.startsWith("Selestial") ? "Selestial" : firstName(row.by)} wrote it`}`} last={i === versions.length - 1}>
              {!row.live && view.canDraft && view.live ? (
                <Button variant="ghost" onClick={() => go(row.version)}>
                  <RollbackIcon aria-hidden className="@2xl/main:hidden" />
                  <span className="sr-only @2xl/main:not-sr-only">Go back to it</span>
                  <span className="sr-only">, version {row.version}</span>
                </Button>
              ) : null}
            </Step>
          ))}
          {!versions.length && !waiting ? <li className="text-sm text-muted-foreground">The first one is kept when it goes live.</li> : null}
        </ol>
      </Box>
      {others.length ? (
        <Fold icon={HistoryIcon} title="Everything else that happened" detail={plural(others.length, "change")}>
          <ul>
            {others.map((row) => (
              <li key={row.id} className={HAIR}>
                <Link href={changePath(row.id)} className={cn("flex min-h-13 items-center gap-3 rounded-lg py-2 leading-tight", FOCUS)}>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold tracking-[-0.02em] text-strong">{row.title}</span>
                    <span className="block text-sm text-muted-foreground">Sent {shortDay(row.submittedAt)}</span>
                  </span>
                  <ChangeBadge state={row.state} label={endWord(row)} />
                </Link>
              </li>
            ))}
          </ul>
        </Fold>
      ) : null}
      <Small className="px-1">Going back makes a new version. Nothing is ever lost.</Small>
    </Page>
  );
}

function Step({ label, title, detail, live, now, last, children }: { label: string; title: string; detail: string; live?: boolean; now?: boolean; last?: boolean; children?: ReactNode }) {
  return (
    <li className="relative grid grid-cols-[2.5rem_minmax(0,1fr)_auto] items-start gap-x-3 pb-5 last:pb-0">
      {last ? null : <span aria-hidden className={cn("absolute top-10 bottom-0 left-5 -ml-px border-l-2", now ? "border-dotted border-[#c3b0fb] dark:border-brand-400/50" : "border-brand-500/35")} />}
      <span aria-hidden className={cn("grid size-10 place-items-center rounded-full text-sm font-semibold tabular-nums", now ? "border-2 border-dotted border-[#a78bfa] text-xs text-[#4a20c8] dark:text-brand-200" : live ? "bg-brand-500 text-white" : "bg-[#ece6ff] text-[#4a20c8] dark:bg-[#33285c] dark:text-brand-100")}>
        {label}
      </span>
      <span className="min-w-0 pt-0.5 leading-tight">
        <span className="block font-semibold tracking-[-0.02em] text-strong">
          {now ? null : <span className="sr-only">Version {label}{live ? ", live" : ""}: </span>}
          {title}
        </span>
        <span className="mt-0.5 block text-sm text-muted-foreground">{detail}</span>
      </span>
      {children}
    </li>
  );
}

// ── 9.20 ─────────────────────────────────────────────────────────────────────────────────────────

function Finish() {
  const { spec, gaps, view, changes } = useDesk();
  const name = spec.name || "This service";
  const title = !view.draft || (view.live && !changes.length && !gaps.length) ? "Nothing to finish." : gaps.length ? `${name} needs ${plural(gaps.length, "thing")}.` : `${name} is ready.`;
  return (
    <Page title={title} chips={["Help me price it", "What do others charge near us?"]}>
      {view.draft && view.canDraft ? <FinishBody /> : <Small>There is no draft to finish.</Small>}
    </Page>
  );
}

