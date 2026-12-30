"use client";

/**
 * How the Services pages are drawn, over the plain white glass of Agreements, Clients and Buildings: a kind of cleaning's own
 * mark, Selestial's face, the steps of a change with the faces of who did each, and rows whose amount sits in a box at the end.
 * Every step comes from a record (lib/app/service-words.ts). Nothing moves to look busy.
 */
import { useContext, useId, useState, type ReactNode, type RefObject } from "react";

import { FOCUS, IconTile, PRESS, WHITE } from "@/components/app/agreements/look";
import { Agent, HAIR, pic, type Stop } from "@/components/app/buildings/look";
import { ChatContextValue } from "@/components/app/chat/chat-context";
import { FIGURE } from "@/components/app/clients/look";
import { OpenButton } from "@/components/app/open-button";
import { LogoCircle } from "@/components/brand/logo";
import { ArrowUp, BroomIcon, BuildingsIcon, Check, ChevronDown, HomeLineIcon, KeyIcon, Minus, Plus, Sparkles, UserCheckIcon, X, type LucideIcon } from "@/components/icons";
import { Switch } from "@/components/ui/selection";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import type { Step } from "@/lib/app/service-words";
import { centsFrom, dollarsText } from "@/lib/app/services";
import { cn } from "@/lib/utils";

import type { Category } from "../../../../convex/lib/services/spec";

export const FIG = FIGURE;

const KIND_ICONS: Record<Category, LucideIcon> = { residential: HomeLineIcon, short_term_rental: KeyIcon, commercial: BuildingsIcon, property_management: UserCheckIcon, post_construction: BroomIcon, specialty: Sparkles };
/** The mark of a kind of cleaning. The words beside it say which. */
export const KindTile = ({ kind, className }: { kind: Category; className?: string }) => <IconTile icon={KIND_ICONS[kind]} className={className} />;
/** Selestial's own face. */
export const Sel = ({ className }: { className?: string }) => <LogoCircle className={cn("size-9 shrink-0 rounded-full", className)} />;

export function SelLine({ title, state, tone = "you", as: Title = "p" }: { title: ReactNode; state?: string; tone?: "you" | "wait"; as?: "p" | "h2" }) {
  return (
    <div className="flex min-w-0 items-center gap-3.5">
      <Sel className="size-11" />
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm font-medium text-brand-700 dark:text-brand-300">
          Selestial
          {state ? <span className={cn("rounded-full px-2 py-0.5 text-xs font-semibold", tone === "you" ? "bg-brand-500 text-white" : "bg-brand-500/10 text-brand-700 dark:bg-brand-500/25 dark:text-brand-200")}>{state}</span> : null}
        </p>
        <Title className="mt-0.5 text-lg leading-tight font-semibold tracking-[-0.03em] text-balance text-strong">{title}</Title>
      </div>
    </div>
  );
}

const plate = "bg-white ring-4 ring-white dark:bg-[#17151f] dark:ring-[#17151f]";
const face = (step: Step): Stop["picture"] => {
  const f = step.face;
  if (f.kind === "person") return step.at === "next" ? pic.asked(f.name) : pic.person(f.name);
  if (f.kind === "yes") return pic.yourYes;
  if (f.kind === "done") return pic.done;
  if (f.kind === "ahead") return pic.ahead;
  if (f.kind === "selestial") return function Selestial(big) { return <span aria-hidden className={cn("rounded-full", plate)}><Sel className={big ? "size-13 @2xl/main:size-15" : "size-10"} /></span>; };
  const { agent, ok } = f;
  return function Checked(big) {
    return (
      <span aria-hidden className={cn("relative rounded-full", plate)}>
        <Agent agent={agent} className={big ? "size-13 @2xl/main:size-15" : "size-10"} />
        <span className={cn("absolute -right-1 -bottom-1 grid size-5 place-items-center rounded-full ring-2 ring-white dark:ring-[#17151f]", ok ? "bg-brand-500 text-white" : "bg-[#2b2050] text-xs font-bold text-white dark:bg-white dark:text-[#2b2050]")}>{ok ? <Check className="size-3" strokeWidth={3} /> : "!"}</span>
      </span>
    );
  };
};
/** The steps of a change as the pictures Flow draws. */
export const stopsOf = (steps: readonly Step[]): Stop[] => steps.map((step) => ({ key: step.key, picture: face(step), label: step.label, ...(step.under ? { under: step.under } : {}), at: step.at }));

export const Big = ({ children, className }: { children: ReactNode; className?: string }) => <span className={cn("text-[2.6rem] leading-none font-semibold tracking-[-0.06em] tabular-nums", FIG, className)}>{children}</span>;
export const Money = ({ children, className }: { children: ReactNode; className?: string }) => <span className={cn("text-xl font-semibold tracking-[-0.045em] tabular-nums", FIG, className)}>{children}</span>;
/** A small word about where something is. */
export const Tag = ({ children, on }: { children: ReactNode; on?: boolean }) => <span className={cn("shrink-0 rounded-full px-3 py-1 text-sm font-medium whitespace-nowrap", on ? "bg-brand-500/[.12] text-brand-700 dark:bg-brand-500/25 dark:text-brand-200" : "bg-[#efecf7] text-[#5b5470] dark:bg-white/10 dark:text-muted-foreground")}>{children}</span>;
export const Tick = ({ on = true, className }: { on?: boolean; className?: string }) => (
  <span aria-hidden className={cn("grid size-6 shrink-0 place-items-center rounded-full", on ? "bg-brand-500 text-white" : "border-2 border-[#cfc3f3] bg-white dark:border-white/25 dark:bg-transparent", className)}>
    {on ? <Check className="size-3.5" strokeWidth={3} /> : null}
  </span>
);

// ── Rows ─────────────────────────────────────────────────────────────────────────────────────────

const row = cn("flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1.5 py-2", HAIR);
/** What a line is, and a few words under it. With an `id` the two can be pointed at apart: a field is named by the first and described by the second. */
const Named = ({ label, detail, id }: { label: ReactNode; detail?: ReactNode; id?: string }) => (
  <>
    <span id={id} className="block font-semibold tracking-[-0.02em] text-strong [overflow-wrap:anywhere]">{label}</span>
    {detail ? <span id={id ? `${id}-d` : undefined} className="block text-sm leading-snug text-muted-foreground">{detail}</span> : null}
  </>
);
/** One line in a box: what it is, and whatever sits at its end. */
export const Line = ({ label, detail, children, as: As = "li" }: { label: ReactNode; detail?: ReactNode; children?: ReactNode; as?: "li" | "div" }) => (
  <As className={row}>
    <span className="min-w-0 flex-1 leading-tight">
      <Named label={label} detail={detail} />
    </span>
    {children}
  </As>
);

const box = (bad: boolean, lit?: boolean) => cn("inline-flex h-11 min-w-20 items-center justify-end rounded-xl bg-white text-lg font-semibold tracking-[-0.03em] tabular-nums shadow-[0_0_0_1px_rgb(33_26_53/.13)] focus-within:shadow-[0_0_0_2px_#6838ef] dark:bg-white/10 dark:shadow-[0_0_0_1px_rgb(255_255_255/.16)] dark:focus-within:shadow-[0_0_0_2px_#a88dff]", FIG, bad && "shadow-[0_0_0_2px_var(--destructive)]", lit && "shadow-[0_0_0_2px_#6838ef]");
const width = (text: string) => ({ width: `${Math.max(1, text.length) + 0.5}ch` });

/** An amount of money in a box at the end of its line. Kept as typed until it is a valid amount, so "12." is never rounded away. */
export function MoneyRow({ label, detail, cents, onCents, disabled, none = "None", as: As = "li", lit, onOpen, children }: { label: string; detail?: ReactNode; cents: number | null; onCents: (cents: number | null) => void; disabled?: boolean; /** What an empty box says. */ none?: string; as?: "li" | "div"; lit?: boolean; /** Its name opens the rest of it. */ onOpen?: () => void; children?: ReactNode }) {
  const id = useId();
  const [text, setText] = useState<string | null>(null);
  const plain = cents === null ? "" : dollarsText(cents).replace(/\.00$/, "");
  const shown = text ?? plain;
  const bad = text !== null && text.trim() !== "" && centsFrom(text) === null;
  return (
    <As className={row}>
      {onOpen ? (
        <OpenButton onClick={onOpen} className={cn("min-w-0 flex-1 cursor-pointer rounded-lg text-left leading-tight", FOCUS)}>
          <Named id={`${id}-n`} label={label} detail={detail} />
        </OpenButton>
      ) : (
        <label htmlFor={id} className="min-w-0 flex-1 leading-tight">
          <Named id={`${id}-n`} label={label} detail={detail} />
        </label>
      )}
      <span className={cn(box(bad, lit), "px-3", disabled && "bg-transparent shadow-none dark:bg-transparent dark:shadow-none")}>
        {shown || (!disabled && none === "0") ? <span aria-hidden className={cn(!shown && "font-normal text-muted-foreground")}>$</span> : null}
        <input
          id={id}
          aria-label={onOpen ? `Price for ${label}` : undefined}
          aria-labelledby={onOpen ? undefined : `${id}-n`}
          inputMode="decimal"
          disabled={disabled}
          value={disabled && !shown ? none : shown}
          placeholder={none}
          aria-invalid={bad || undefined}
          aria-describedby={detail ? `${id}-n-d` : undefined}
          style={width(disabled && !shown ? none : shown || none)}
          onChange={(event) => {
            setText(event.target.value);
            const value = event.target.value.trim();
            if (value === "") onCents(null);
            else {
              const parsed = centsFrom(value);
              if (parsed !== null) onCents(parsed);
            }
          }}
          onBlur={() => setText(null)}
          className="h-full bg-transparent text-right outline-none placeholder:font-normal placeholder:text-muted-foreground disabled:opacity-100"
        />
      </span>
      {children}
      {bad ? <span role="alert" className="basis-full text-right text-sm text-destructive-foreground">Write it like 120 or 120.50.</span> : null}
    </As>
  );
}

/** A number and its unit in a box at the end of its line. */
export function NumberRow({ label, detail, value, onValue, unit, min = 0, max, step = 1, disabled, none = "None", as: As = "li" }: { label: string; detail?: ReactNode; value: number | null; onValue: (value: number | null) => void; unit?: string; min?: number; max?: number; step?: number; disabled?: boolean; none?: string; as?: "li" | "div" }) {
  const id = useId();
  const shown = value === null ? "" : String(value);
  return (
    <As className={row}>
      <label htmlFor={id} className="min-w-0 flex-1 leading-tight">
        <Named id={`${id}-n`} label={label} detail={detail} />
      </label>
      <span className={cn(box(false), "gap-1 px-3", disabled && "bg-transparent shadow-none dark:bg-transparent dark:shadow-none")}>
        <input id={id} aria-labelledby={`${id}-n`} type="number" inputMode="decimal" min={min} max={max} step={step} disabled={disabled} value={shown} placeholder={none} aria-describedby={detail ? `${id}-n-d` : undefined} style={width(shown || none)} onChange={(event) => onValue(event.target.value === "" ? null : Number(event.target.value))} className="h-full [appearance:textfield] bg-transparent text-right outline-none placeholder:font-normal placeholder:text-muted-foreground disabled:opacity-100 [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" />
        {unit && (shown || !disabled) ? <span className="text-sm font-medium tracking-normal text-muted-foreground">{unit}</span> : null}
      </span>
    </As>
  );
}

const round = cn("grid size-9 shrink-0 cursor-pointer place-items-center rounded-full bg-white text-brand-700 shadow-[0_1px_2px_rgb(33_26_53/.12)] disabled:cursor-default disabled:opacity-40 pointer-coarse:size-11 dark:bg-white/12 dark:text-brand-200", FOCUS);
/** Fewer and more, for a small count. */
export function StepRow({ label, value, onValue, min = 0, max = 99, disabled }: { label: string; value: number; onValue: (value: number) => void; min?: number; max?: number; disabled?: boolean }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="flex items-center justify-between gap-2 rounded-2xl bg-brand-500/[.06] py-1.5 pr-1.5 pl-3.5 dark:bg-brand-500/15">
      <span id={id} className="min-w-0 text-[0.95rem] text-strong">{label}</span>
      <span className="flex items-center gap-1.5">
        <button type="button" aria-label={`Fewer: ${label}`} disabled={disabled || value <= min} onClick={() => onValue(Math.max(min, value - 1))} className={round}>
          <Minus className="size-3.5" aria-hidden />
        </button>
        <output aria-live="polite" className="min-w-7 text-center font-semibold text-strong tabular-nums">{value}</output>
        <button type="button" aria-label={`More: ${label}`} disabled={disabled || value >= max} onClick={() => onValue(Math.min(max, value + 1))} className={round}>
          <Plus className="size-3.5" aria-hidden />
        </button>
      </span>
    </div>
  );
}

export function SwitchLine({ label, detail, on, onChange, disabled, children }: { label: string; detail?: ReactNode; on: boolean; onChange: (on: boolean) => void; disabled?: boolean; children?: ReactNode }) {
  const id = useId();
  return (
    <li className={row}>
      <span className="min-w-0 flex-1 leading-tight">
        <Named id={id} label={label} detail={detail} />
      </span>
      <Switch checked={on} onChange={onChange} disabled={disabled} labelledBy={id} describedBy={detail ? `${id}-d` : undefined} />
      {children ? <div className="basis-full pb-2">{children}</div> : null}
    </li>
  );
}

/** Take something off a list. */
export const Off = ({ label, onPress, disabled }: { label: string; onPress: () => void; disabled?: boolean }) =>
  disabled ? null : (
    <button type="button" aria-label={label} onClick={onPress} className={cn("grid size-9 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-brand-500/[.08] hover:text-strong pointer-coarse:size-11", FOCUS)}>
      <X className="size-4" aria-hidden />
    </button>
  );

/** Something a person types and adds to a list. Enter adds it too. */
export function AddLine({ label, placeholder, onAdd, press = "Add" }: { label: string; placeholder: string; onAdd: (text: string) => void; press?: string }) {
  const [text, setText] = useState("");
  const add = () => {
    if (!text.trim()) return;
    onAdd(text.trim());
    setText("");
  };
  return (
    <div className="flex gap-2">
      <input aria-label={label} value={text} placeholder={placeholder} maxLength={200} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => event.key === "Enter" && (event.preventDefault(), add())} className={cn(typed, "h-11 min-w-0 flex-1 px-3.5")} />
      <button type="button" disabled={!text.trim()} onClick={add} className={cn("h-11 shrink-0 cursor-pointer rounded-xl bg-brand-500/[.1] px-4 text-sm font-semibold text-brand-700 disabled:cursor-default disabled:opacity-50 dark:bg-brand-500/25 dark:text-brand-200", FOCUS)}>
        {press}
      </button>
    </div>
  );
}
/** A box to type words in. */
export const typed = "w-full rounded-xl bg-white text-base text-strong shadow-[0_0_0_1px_rgb(33_26_53/.13)] outline-none placeholder:text-muted-foreground focus-visible:shadow-[0_0_0_2px_#6838ef] disabled:opacity-70 dark:bg-white/10 dark:shadow-[0_0_0_1px_rgb(255_255_255/.16)] dark:focus-visible:shadow-[0_0_0_2px_#a88dff]";

/** The rest of something, folded until it is wanted, with what it holds in a few words. */
export function Fold({ icon, title, detail, children, open }: { icon: LucideIcon; title: string; detail?: ReactNode; children: ReactNode; open?: boolean }) {
  return (
    <details open={open} className={cn("group rounded-2xl", WHITE)}>
      <summary className={cn("flex cursor-pointer list-none items-center gap-3.5 rounded-2xl px-4 py-3 [&::-webkit-details-marker]:hidden", FOCUS)}>
        <IconTile icon={icon} />
        <span className="min-w-0 flex-1 leading-tight">
          <Named label={title} detail={detail} />
        </span>
        <ChevronDown aria-hidden className="size-4 shrink-0 text-brand-300 transition-transform group-open:rotate-180 motion-reduce:transition-none" />
      </summary>
      <div className="grid gap-3 px-4 pb-4">{children}</div>
    </details>
  );
}

/** A window at the side: its title, what is in it, and the one press at its foot. */
export function Win({ open, onClose, title, lead, foot, children, wide, focus }: { /** What gets the focus when it opens; otherwise the first thing in it. */ focus?: RefObject<HTMLElement | null>; open: boolean; onClose: () => void; title: string; lead?: ReactNode; foot?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetPopup side="right" initialFocus={focus} className={cn("w-full bg-background", wide ? "max-w-2xl" : "max-w-lg")}>
        <div className="flex min-h-0 flex-1 flex-col">
          <header className="shrink-0 border-b border-border px-5 pt-5 pr-14 pb-4 sm:px-6">
            <SheetTitle className="text-xl leading-tight font-semibold tracking-[-0.035em] text-strong">{title}</SheetTitle>
            {lead ? <p className="mt-1 text-sm text-muted-foreground">{lead}</p> : null}
          </header>
          <div className="grid min-h-0 flex-1 auto-rows-max grid-cols-[minmax(0,1fr)] content-start gap-5 overflow-y-auto overscroll-contain px-5 py-5 sm:px-6">{children}</div>
          {foot ? <footer className="flex shrink-0 flex-wrap gap-2 border-t border-border px-5 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">{foot}</footer> : null}
        </div>
      </SheetPopup>
    </Sheet>
  );
}

/** One line of words, or several, under its name. */
export function Words({ label, value, onChange, rows, placeholder, disabled, detail, max = 1000, type = "text", autoFocus }: { label: string; value: string; onChange: (value: string) => void; rows?: number; placeholder?: string; disabled?: boolean; detail?: ReactNode; max?: number; type?: "text" | "date" | "time" | "url"; autoFocus?: boolean }) {
  const id = useId();
  const shared = { id, value, disabled, maxLength: max, placeholder, autoFocus, "aria-describedby": detail ? `${id}-d` : undefined };
  return (
    <div className="grid gap-2">
      <label htmlFor={id} className="font-semibold tracking-[-0.02em] text-strong">
        {label}
      </label>
      {rows ? <textarea {...shared} rows={rows} onChange={(event) => onChange(event.target.value)} className={cn(typed, "resize-y p-3.5 leading-relaxed")} /> : <input {...shared} type={type} onChange={(event) => onChange(event.target.value)} className={cn(typed, "h-12 px-3.5")} />}
      {detail ? <p id={`${id}-d`} className="text-sm text-muted-foreground">{detail}</p> : null}
    </div>
  );
}

// ── Ask or tell Selestial ────────────────────────────────────────────────────────────────────────

/** The bar at the foot of a page. On a service it opens Selestial beside it; everywhere else it opens Chat. Nothing is sent by pressing it. */
export function TellSelestial({ chips, onSay }: { chips: readonly string[]; onSay?: (words: string) => void }) {
  const chat = useContext(ChatContextValue);
  const [words, setWords] = useState("");
  const id = useId();
  if (!onSay && !chat) return null;
  const say = (text: string) => {
    if (onSay) onSay(text.trim());
    else chat!.openChat(text.trim() ? { text: text.trim() } : {});
    setWords("");
  };
  return (
    <form
      aria-label="Ask or tell Selestial"
      className="mt-2 grid gap-2.5"
      onSubmit={(event) => {
        event.preventDefault();
        say(words);
      }}
    >
      <div className="flex gap-2 overflow-x-auto px-0.5 py-1 [scrollbar-width:none] @2xl/main:justify-center">
        {chips.map((chip) => (
          <button key={chip} type="button" onClick={() => say(chip)} className={cn("shrink-0 cursor-pointer rounded-full px-3.5 py-1.5 text-sm font-medium text-strong pointer-coarse:min-h-11", PRESS)}>
            {chip}
          </button>
        ))}
      </div>
      <div className={cn("mx-auto flex h-14 w-full max-w-2xl items-center gap-3 rounded-full pr-2 pl-2.5 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-brand-500", WHITE, "bg-white/95 dark:bg-[#1d1a2a]/95")}>
        <Sel />
        <label htmlFor={id} className="sr-only">
          Ask or tell Selestial
        </label>
        <input id={id} value={words} onChange={(event) => setWords(event.target.value)} maxLength={1000} autoComplete="off" placeholder="Ask or tell Selestial" className="h-full min-w-0 flex-1 bg-transparent text-base text-strong outline-none placeholder:text-muted-foreground" />
        <button type="submit" aria-label={onSay ? "Open Selestial with these words" : "Open Chat with Selestial"} title="You send it there." className={cn("grid size-10 shrink-0 cursor-pointer place-items-center rounded-full bg-brand-500 text-white pointer-coarse:size-11", FOCUS)}>
          <ArrowUp className="size-4.5" aria-hidden />
        </button>
      </div>
    </form>
  );
}
