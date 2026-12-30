"use client";

/** The frame every page of a service sits in: its answer, the press that goes with it, why it can't be typed in, and Selestial at the foot. */
import Link from "next/link";
import { useMemo, type ReactNode } from "react";

import { BIG, WHITE } from "@/components/app/agreements/look";
import { Row } from "@/components/app/buildings/look";
import { Small } from "@/components/app/clients/look";
import { FormError, useRun } from "@/components/app/form";
import { HistoryIcon, PenLine, Users } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { firstName } from "@/lib/app/service-words";
import { cn } from "@/lib/utils";

import { checkSpec } from "../../../../convex/lib/services/engine";
import { Saved, useDesk } from "./desk";
import { TellSelestial } from "./look";

/** One page: its answer, the press that goes with it, the page itself, and Selestial at the foot. */
export function Page({ title, action, chips, children, plain }: { title: string; action?: ReactNode; chips?: readonly string[]; children: ReactNode; /** Nothing on it is part of the draft. */ plain?: boolean }) {
  const desk = useDesk();
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
        <h1 className={cn(BIG, "min-w-0 flex-1 basis-56")}>{title}</h1>
        <div className="flex flex-wrap items-center gap-2">
          {plain || desk.lock === "waiting" ? null : <Saved className="@xl/main:hidden" />}
          {desk.editing ? action : plain ? action : <Start />}
        </div>
      </div>
      {plain ? null : <Held />}
      <div data-service-part className="grid grid-cols-[minmax(0,1fr)] gap-4">
        {children}
      </div>
      {chips && desk.view.canDraft ? <TellSelestial chips={chips} onSay={(words) => desk.go(desk.part, "assistant", words)} /> : null}
    </>
  );
}

/** One press before anything can be typed on a live service, so nothing about it changes by accident. */
export function Start() {
  const { lock, start } = useDesk();
  const { busy, error, run } = useRun();
  if (lock !== "live") return null;
  return (
    <>
      <Button variant="primary" loading={busy} onClick={() => void run(start)}>
        <PenLine aria-hidden /> Change it
      </Button>
      <FormError message={error} />
    </>
  );
}

/** Why the page can't be typed in, when it isn't just waiting for a press. */
function Held() {
  const { lock, state, start, view, part, href, go } = useDesk();
  if (lock === "conflict" && state?.kind === "conflict")
    return (
      <Row
        icon={Users}
        stack
        trace
        title={`${firstName(state.by)} saved this too`}
        detail="Pick which one to keep"
        right={
          <Button variant="primary" onClick={() => go(part, "conflict")}>
            Pick one
          </Button>
        }
      />
    );
  if (lock === "read") return <Small>An Owner or Manager changes this.</Small>;
  if (lock !== "waiting" || !view.waiting) return null;
  const who = view.waiting.mine ? "Your change" : view.waiting.by.startsWith("Selestial") ? "Selestial’s change" : `${firstName(view.waiting.by)}’s change`;
  return (
    <Row
      icon={HistoryIcon}
      stack
      title={`${who} waits for ${view.canPublish ? "your" : `${view.owner ?? "the Owner"}’s`} yes`}
      detail="Changing anything here takes it back"
      right={
        <span className="flex gap-2">
          <Link href={href(null)} className={buttonClasses({ variant: view.canPublish ? "primary" : "outline" })}>
            Look at it
          </Link>
          <Button variant="ghost" onClick={() => void start()}>
            Change it
          </Button>
        </span>
      }
    />
  );
}
/** What a check found on this page. What stops it going live says so; the rest is worth a look. */
export function Problems({ prefix }: { prefix: string | readonly string[] }) {
  const { spec, editing } = useDesk();
  const found = useMemo(() => checkSpec(spec).filter((p) => (typeof prefix === "string" ? [prefix] : prefix).some((start) => p.field.startsWith(start))), [prefix, spec]);
  if (!editing || !found.length) return null;
  return (
    <ul aria-label="To look at" className="grid gap-2">
      {found.map((p, i) => (
        <li key={`${p.field}-${i}`} className={cn("flex items-start gap-3 rounded-2xl px-4 py-3 text-[0.95rem] text-strong", WHITE)}>
          <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-[#2b2050] text-sm font-bold text-white dark:bg-white dark:text-[#2b2050]">!</span>
          <span className="min-w-0 pt-0.5 leading-snug">
            {p.severity === "blocker" ? <span className="font-semibold">Before it can go live: </span> : null}
            {p.message}
          </span>
        </li>
      ))}
    </ul>
  );
}

