/**
 * A · Booking sheet. The whole booking in one scroll, over a softly dimmed workspace that waits behind it. A true modal:
 * the app's own Sheet keeps the keyboard inside and gives it back to the card it came from. Full screen on a phone.
 */
import { useRef, useState, type ReactNode } from "react";

import { ChevronDown } from "@/components/icons";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

import { addressWords, CloseButton, CrewList, Exception, Heading, nextOf, onSite, OpenRecord, PrimaryAction, serviceTime, showIssue, StateWord, Steps, TabBody, TaskBar, useInertBehind, windowWords, type PanelProps } from "./parts";
import type { Tab } from "./store";

const MORE: { id: Tab; label: string; hint: string }[] = [
  { id: "progress", label: "Tasks, photos and issues", hint: "Every task by room, evidence, and time records" },
  { id: "quality", label: "Quality", hint: "The review and what it asked for" },
  { id: "activity", label: "Activity", hint: "What was recorded, newest first" },
  { id: "visit", label: "Status, access and customer link", hint: "Each state on its own, and office-only notes" },
];

export function BookingSheet({ data, now, position, onClose, quiet }: PanelProps & { quiet: boolean }) {
  const [open, setOpen] = useState<Tab[]>([]);
  const [closing, setClosing] = useState(false);
  const body = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  // The sheet's own focus loop can be outrun by quick Tabs; an inert page behind it can't.
  useInertBehind(!closing);
  const visit = data.row;
  const next = nextOf(visit, now);
  const address = addressWords(data);
  // The sheet leaves the way it came before the selection clears.
  const close = () => {
    setClosing(true);
    setTimeout(onClose, matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 200);
  };
  const facts: [string, ReactNode][] = [
    ["Service", visit.serviceType],
    ["Booked for", `Tue, Jan 12 · ${serviceTime(visit)}`],
    ["Arrival window", windowWords(visit)],
    ["Property", address.map((line) => <span key={line} className="block">{line}</span>)],
    ...(visit.place.length ? ([["Size and home", visit.place.map((line) => <span key={line} className="block">{line}</span>)]] as [string, ReactNode][]) : []),
    ["Parking", data.visit.parking],
  ];
  return (
    <Sheet open={!closing} onOpenChange={(shown) => (shown ? undefined : close())}>
      <SheetPopup
        side="right"
        showCloseButton={false}
        initialFocus={quiet ? false : title}
        className="w-full max-w-full bg-card shadow-[-28px_0_60px_-24px_rgb(39_19_86/0.38)] duration-[220ms] ease-enter data-ending-style:translate-x-full data-ending-style:opacity-100 data-starting-style:translate-x-full data-starting-style:opacity-100 motion-reduce:transition-none sm:max-w-[35rem]"
      >
        <header className="z-10 border-b border-line bg-card/90 px-4 pt-3 pb-4 shadow-[0_10px_24px_-22px_rgb(39_19_86/0.5)] backdrop-blur-xl sm:px-6">
          <div className="-mx-2 flex items-center justify-between">
            <Steps position={position} />
            <CloseButton onClose={close} />
          </div>
          <SheetTitle ref={title} tabIndex={-1} className="mt-1 outline-none text-[1.375rem] leading-7 font-semibold tracking-tight text-strong">{visit.customer}</SheetTitle>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-fg-secondary tabular-nums">
            <span>
              {visit.serviceType}, {serviceTime(visit)}
            </span>
            <StateWord visit={visit} />
          </p>
        </header>

        <div ref={body} data-panel-scroll className="relative min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6" key={visit.jobId}>
          <div className="grid gap-6">
            <div className="grid gap-3">
              <Exception visit={visit} />
              <p className="text-sm text-strong">
                <span className="font-semibold">Next:</span> <span className="tabular-nums">{next.sentence}</span>
              </p>
            </div>

            <dl className="grid grid-cols-2 gap-x-6 gap-y-4 rounded-2xl bg-surface-canvas px-4 py-4">
              {facts
                .filter(([, value]) => value)
                .map(([label, value]) => (
                  <div key={label} className="min-w-0">
                    <dt className="text-xs text-muted-foreground">{label}</dt>
                    <dd className="mt-0.5 text-sm font-medium text-strong tabular-nums">{value}</dd>
                  </div>
                ))}
            </dl>

            <section className="grid gap-1.5">
              <Heading aside={`${visit.acceptedCrew} of ${visit.requiredCrew} accepted · ${onSite(visit)}`}>Crew</Heading>
              <CrewList visit={visit} now={now} />
            </section>

            <section className="grid gap-3">
              <Heading>Checklist</Heading>
              <TaskBar visit={visit} />
              <Rooms data={data} />
            </section>

            <div className="divide-y divide-line border-y border-line">
              {MORE.map((section) => {
                const shown = open.includes(section.id);
                return (
                  <section key={section.id}>
                    <h3>
                      <button type="button" aria-expanded={shown} onClick={() => setOpen(shown ? open.filter((id) => id !== section.id) : [...open, section.id])} className="flex w-full items-center gap-3 py-3 text-left focus-visible:outline-2 focus-visible:outline-brand-500">
                        <span className="min-w-0 flex-1">
                          <span className="block text-sm font-semibold text-strong">{section.label}</span>
                          <span className="block text-xs font-normal text-muted-foreground">{section.hint}</span>
                        </span>
                        <ChevronDown aria-hidden className={cn("size-4 shrink-0 text-muted-foreground transition-transform duration-(--duration-fast) motion-reduce:transition-none", shown && "rotate-180")} />
                      </button>
                    </h3>
                    {shown ? (
                      <div className="pt-1 pb-5">
                        <TabBody tab={section.id} data={data} now={now} />
                      </div>
                    ) : null}
                  </section>
                );
              })}
            </div>
          </div>
        </div>

        <footer className="z-10 flex flex-wrap items-center gap-2 border-t border-line bg-card/90 px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] backdrop-blur-xl sm:px-6" key={`${visit.jobId}-actions`}>
          <PrimaryAction
            visit={visit}
            size="default"
            onSection={(tab, focus) => {
              setOpen((now) => (now.includes(tab) ? now : [...now, tab]));
              if (focus) showIssue(body.current);
              else requestAnimationFrame(() => body.current?.querySelector('[aria-expanded="true"]')?.scrollIntoView({ block: "start" }));
            }}
          />
          <OpenRecord visit={visit} size="default" />
        </footer>
      </SheetPopup>
    </Sheet>
  );
}

/** How far each room is, so the count above has a place to point to. */
export function Rooms({ data }: { data: PanelProps["data"] }) {
  const rooms = new Map<string, { done: number; total: number }>();
  for (const item of data.progress.checklist) {
    const room = rooms.get(item.section ?? "General") ?? { done: 0, total: 0 };
    rooms.set(item.section ?? "General", { done: room.done + (item.state === "pending" ? 0 : 1), total: room.total + 1 });
  }
  return (
    <ul className="grid grid-cols-1 gap-x-6 gap-y-1.5 text-sm sm:grid-cols-2">
      {[...rooms].map(([name, room]) => (
        <li key={name} className="flex items-baseline justify-between gap-3">
          <span className="truncate text-fg-secondary">{name}</span>
          <span className={cn("shrink-0 tabular-nums", room.done === room.total ? "font-semibold text-success-foreground" : "text-strong")}>{room.done === room.total ? "All done" : `${room.done} of ${room.total}`}</span>
        </li>
      ))}
    </ul>
  );
}
