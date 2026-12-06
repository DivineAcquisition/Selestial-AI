"use client";

/**
 * The workspace, organized by what an owner is trying to do. Four groups; each opens to its capabilities, and
 * the one selected shows a small picture of the real screen with fictional records. One preview at a time, so
 * the section explores instead of listing every feature.
 */
import { useId, useState } from "react";

import {
  CalendarCheckIcon,
  CameraIcon,
  ChatIcon,
  CheckCircle2,
  Circle,
  CodeIcon,
  FileTextIcon,
  Hand,
  FileImage as ImageIcon,
  Link2,
  ListChecks,
  Mail,
  MapPin,
  PriceTagIcon,
  ReceiptIcon,
  StudioIcon,
  Users,
  type LucideIcon,
} from "@/components/icons";
import { panelLabel } from "@/components/marketing/agentic";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button-variants";
import { EXAMPLE_RECORDS, PLATFORM } from "@/lib/marketing/content";
import { cn } from "@/lib/utils";

type Group = (typeof PLATFORM.groups)[number];
type ItemId = Group["items"][number]["id"];

const inset = "rounded-lg border border-border bg-background";

const ICON: Record<ItemId, LucideIcon> = {
  services: PriceTagIcon,
  booking: StudioIcon,
  inbox: Mail,
  studio: ImageIcon,
  cleaners: Users,
  onboarding: ListChecks,
  links: Link2,
  checklists: CameraIcon,
  status: MapPin,
  finance: ReceiptIcon,
  chat: ChatIcon,
  approvals: Hand,
  agreements: FileTextIcon,
  developers: CodeIcon,
};

function Line({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={cn("flex justify-between gap-3 py-1 text-sm", strong && "mt-1 border-t border-border pt-2 font-semibold")}>
      <span className={strong ? "text-strong" : "text-muted-foreground"}>{label}</span>
      <span className="text-strong tabular-nums">{value}</span>
    </div>
  );
}

function Check({ done, children }: { done: boolean; children: string }) {
  return (
    <li className={cn("flex items-center gap-2 text-sm", done ? "text-strong" : "text-muted-foreground")}>
      {done ? <CheckCircle2 className="size-4 text-success" /> : <Circle className="size-4" />}
      {children}
    </li>
  );
}

/** One small picture per capability. Every name, figure and time is made up. */
function Preview({ id }: { id: ItemId }) {
  switch (id) {
    case "services":
      return (
        <div className={cn(inset, "p-4")}>
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold text-strong">Standard clean</p>
            <Badge variant="success" size="sm">
              Published
            </Badge>
          </div>
          <div className="mt-3">
            <Line label="Base price" value="$120.00" />
            <Line label="2 more bedrooms" value="$40.00" />
            <Line label="1 more bathroom" value="$25.00" />
            <Line label="Per visit" value="$185.00" strong />
          </div>
        </div>
      );
    case "booking":
      return (
        <div className={cn(inset, "grid gap-3 p-4")}>
          <p className="text-sm font-semibold text-strong">Book a Standard clean</p>
          <div className="grid grid-cols-2 gap-2">
            {[
              ["Bedrooms", "3"],
              ["Bathrooms", "2"],
            ].map(([label, value]) => (
              <div key={label} className="rounded-md border border-border bg-card px-2.5 py-1.5">
                <p className="text-[11px] text-muted-foreground">{label}</p>
                <p className="text-sm font-medium text-strong">{value}</p>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">Times shown only where a cleaner is free.</p>
          <div className="flex items-center justify-between gap-3">
            <p className="font-heading text-xl tracking-tight text-strong tabular-nums">$185.00</p>
            <span className={cn(buttonVariants({ variant: "gradient", size: "sm" }), "pointer-events-none")}>Book Friday 9:00</span>
          </div>
        </div>
      );
    case "inbox":
      return (
        <div className="grid gap-2">
          {[
            { who: "Maria L.", what: "Can you do Friday instead?", tag: "Care" },
            { who: "Priya S.", what: "Running 10 minutes late", tag: "Dispatch" },
            { who: "Dana K.", what: "Question about the interview", tag: "Recruiter" },
          ].map((row) => (
            <div key={row.who} className={cn(inset, "flex items-center justify-between gap-3 px-3 py-2")}>
              <span className="min-w-0">
                <span className="block text-sm font-medium text-strong">{row.who}</span>
                <span className="block truncate text-xs text-muted-foreground">{row.what}</span>
              </span>
              <Badge variant="outline" size="sm">
                {row.tag}
              </Badge>
            </div>
          ))}
          <div className={cn(inset, "flex items-center gap-2 px-3 py-2 text-xs text-muted-foreground")}>
            <CalendarCheckIcon className="size-4 text-[#5126c7]" />
            Calendar: 9 visits, 1 interview, 2 people off today
          </div>
        </div>
      );
    case "studio":
      return (
        <div className={cn(inset, "grid gap-3 p-4")}>
          <div className="grid grid-cols-3 gap-2">
            {["Your photo", "Your photo", "Generated"].map((label, index) => (
              <div key={index} className={cn("grid aspect-square place-items-center rounded-md text-[11px] font-medium", index < 2 ? "bg-[#eee8ff] text-[#3f1d9e]" : "border border-dashed border-border text-muted-foreground")}>
                {label}
              </div>
            ))}
          </div>
          <p className="text-xs text-muted-foreground">Your real work and generated images are labelled apart, so nothing generated passes as a real job.</p>
        </div>
      );
    case "cleaners":
      return (
        <ul className="grid gap-1.5">
          {[
            ["Priya S.", "Available", "bg-success"],
            ["Maria R.", "On a job", "bg-[#6838ef]"],
            ["Jo T.", "Off tomorrow", "bg-muted-foreground/50"],
            ["Crew B · Sam + Lee", "Available from 1:00", "bg-success"],
          ].map(([name, state, tone]) => (
            <li key={name} className={cn(inset, "flex items-center justify-between gap-3 px-3 py-2")}>
              <span className="text-sm font-medium text-strong">{name}</span>
              <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
                <span className={cn("size-1.5 rounded-full", tone)} />
                {state}
              </span>
            </li>
          ))}
        </ul>
      );
    case "onboarding":
      return (
        <div className={cn(inset, "p-4")}>
          <p className="text-sm font-semibold text-strong">Onboarding · Dana K.</p>
          <ul className="mt-3 grid gap-1.5">
            <Check done>Agreement signed</Check>
            <Check done>Supplies confirmed</Check>
            <Check done>How jobs work</Check>
            <Check done={false}>Pay method</Check>
            <Check done={false}>Readiness: your approval</Check>
          </ul>
        </div>
      );
    case "links":
      return (
        <div className="mx-auto w-full max-w-[16rem] rounded-2xl border border-border bg-background p-3">
          <p className="text-[11px] text-muted-foreground">Text from Alpha Cleaning</p>
          <p className="mt-1 rounded-xl bg-card px-3 py-2 text-sm text-strong">Standard clean tomorrow 9:00, 6 miles away. Can you take it?</p>
          <div className="mt-2 grid grid-cols-2 gap-1.5">
            <span className="inline-flex h-9 items-center justify-center rounded-lg bg-[#6838ef] text-sm font-medium text-white">Accept</span>
            <span className="inline-flex h-9 items-center justify-center rounded-lg border border-border bg-card text-sm font-medium text-strong">Decline</span>
          </div>
          <p className="mt-2 text-center text-[11px] text-muted-foreground">No app to install</p>
        </div>
      );
    case "checklists":
      return (
        <div className={cn(inset, "p-4")}>
          <p className="text-sm font-semibold text-strong">12 Elm St · checklist</p>
          <ul className="mt-3 grid gap-1.5">
            <Check done>Kitchen counters and appliances</Check>
            <Check done>Bathrooms cleaned and sanitized</Check>
            <Check done={false}>Bathroom after photo</Check>
          </ul>
          <div className="mt-3 grid grid-cols-3 gap-2">
            {["Kitchen", "Living room", "Bathroom"].map((label, index) => (
              <div key={label} className={cn("grid aspect-[4/3] place-items-center rounded-md text-[11px]", index < 2 ? "bg-[#eee8ff] text-[#3f1d9e]" : "border border-dashed border-warning/60 text-warning-foreground")}>
                {label}
              </div>
            ))}
          </div>
        </div>
      );
    case "status":
      return (
        <div className="grid gap-2">
          {[
            { visit: "9:00 · 214 Oak St", scheduled: "Scheduled", reported: "Checked in 8:56", location: "Check-in location recorded" },
            { visit: "10:30 · 12 Elm St", scheduled: "Scheduled", reported: "Submitted 12:40", location: "No location: phone didn’t share it" },
            { visit: "1:00 · 8 Pine Rd", scheduled: "Scheduled", reported: "Not started", location: "—" },
          ].map((row) => (
            <div key={row.visit} className={cn(inset, "grid gap-1 px-3 py-2")}>
              <p className="text-sm font-medium text-strong">{row.visit}</p>
              <dl className="grid grid-cols-3 gap-2 text-[11px]">
                <div>
                  <dt className="text-muted-foreground">Scheduled at</dt>
                  <dd className="text-strong">The address</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Cleaner reported</dt>
                  <dd className="text-strong">{row.reported}</dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Verified location</dt>
                  <dd className="text-strong">{row.location}</dd>
                </div>
              </dl>
            </div>
          ))}
        </div>
      );
    case "finance":
      return (
        <div className="grid gap-2">
          {[
            ["Invoice 1042 · Maria L.", "$185.00", "Paid"],
            ["Invoice 1043 · Dana R.", "$240.00", "Sent"],
          ].map(([name, amount, state]) => (
            <div key={name} className={cn(inset, "flex items-center justify-between gap-3 px-3 py-2.5")}>
              <span>
                <span className="block text-xs text-muted-foreground">{name}</span>
                <span className="block font-heading text-lg tracking-tight text-strong tabular-nums">{amount}</span>
              </span>
              <Badge variant={state === "Paid" ? "success" : "info"} size="sm">
                {state}
              </Badge>
            </div>
          ))}
          <p className="text-xs text-muted-foreground">Pay records for your team are kept here; Selestial doesn’t send money to cleaners.</p>
        </div>
      );
    case "chat":
      return (
        <div className="grid gap-2">
          <p className="ml-auto max-w-[85%] rounded-2xl rounded-br-md bg-[#eee8ff] px-3 py-2 text-sm text-strong">Who can cover Friday morning?</p>
          <p className="max-w-[90%] rounded-2xl rounded-bl-md border border-border bg-background px-3 py-2 text-sm text-strong">Priya and Maria are free from 9:00, and both are cleared for deep cleans.</p>
        </div>
      );
    case "approvals":
      return (
        <div className={cn(inset, "p-4")}>
          <p className="text-sm text-strong">Discount above your 10% band</p>
          <p className="mt-1 text-xs text-muted-foreground">Sales · Maria L. asked for 20% off a recurring plan</p>
          <div className="mt-3 flex gap-2">
            <span className={cn(buttonVariants({ variant: "primary", size: "sm" }), "pointer-events-none")}>Approve</span>
            <span className={cn(buttonVariants({ variant: "outline", size: "sm" }), "pointer-events-none")}>Decline</span>
          </div>
        </div>
      );
    case "agreements":
      return (
        <div className={cn(inset, "flex items-center justify-between gap-3 p-4")}>
          <span className="flex min-w-0 items-center gap-2 text-sm text-strong">
            <FileTextIcon className="size-4 shrink-0 text-[#5126c7]" />
            <span className="truncate">Service agreement · Maria Lopez</span>
          </span>
          <Badge variant="success" size="sm">
            Signed
          </Badge>
        </div>
      );
    case "developers":
      return (
        <pre className="overflow-hidden rounded-lg border border-border bg-[#211a35] p-4 font-mono text-[12px] leading-relaxed text-[#eee8ff]">
          {`POST /v1/inquiries
{ "service_type": "residential",
  "contact": { "name": "Maria L." },
  "postal_code": "78704" }

webhook → inquiry.status_changed`}
        </pre>
      );
  }
}

export function PlatformExplorer() {
  const [groupIndex, setGroupIndex] = useState(0);
  const [itemIndex, setItemIndex] = useState(0);
  const base = useId();
  const group = PLATFORM.groups[groupIndex];
  const item = group.items[Math.min(itemIndex, group.items.length - 1)];

  return (
    <div className="grid gap-4 lg:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
      <div className="grid content-start gap-2">
        {PLATFORM.groups.map((entry, index) => {
          const open = index === groupIndex;
          return (
            <div key={entry.id} className={cn("rounded-2xl border transition-colors", open ? "border-[#6838ef]/40 bg-card" : "border-border bg-card/60")}>
              <h3>
                <button
                  type="button"
                  id={`${base}-${entry.id}`}
                  aria-expanded={open}
                  aria-controls={`${base}-${entry.id}-items`}
                  onClick={() => {
                    setGroupIndex(index);
                    setItemIndex(0);
                  }}
                  className="flex w-full flex-col items-start gap-0.5 rounded-2xl px-4 py-3 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef]"
                >
                  <span className="font-heading text-base tracking-tight text-strong sm:text-lg">{entry.title}</span>
                  <span className="text-sm text-muted-foreground">{entry.body}</span>
                </button>
              </h3>
              {open ? (
                <ul id={`${base}-${entry.id}-items`} className="grid gap-1 px-2 pb-2">
                  {entry.items.map((capability, position) => {
                    const Icon = ICON[capability.id];
                    const selected = position === itemIndex;
                    return (
                      <li key={capability.id}>
                        <button
                          type="button"
                          aria-pressed={selected}
                          onClick={() => setItemIndex(position)}
                          className={cn(
                            "flex w-full items-start gap-3 rounded-xl px-2.5 py-2 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[#6838ef]",
                            selected ? "bg-[#eee8ff]" : "hover:bg-muted",
                          )}
                        >
                          <span className={cn("mt-0.5 grid size-8 shrink-0 place-items-center rounded-lg", selected ? "bg-[#6838ef] text-white" : "bg-muted text-[#5126c7]")} aria-hidden>
                            <Icon className="size-4" />
                          </span>
                          <span className="min-w-0">
                            <span className="block text-sm font-semibold text-strong">{capability.title}</span>
                            <span className="block text-sm leading-snug text-muted-foreground">{capability.body}</span>
                          </span>
                        </button>
                        {/* On phones the picture sits right under the chosen item, so nobody scrolls past the list to find it. */}
                        {selected ? (
                          <div className="px-1 pt-2 pb-1 lg:hidden" aria-hidden>
                            <Preview id={capability.id} />
                          </div>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              ) : null}
            </div>
          );
        })}
      </div>

      <div className="hidden self-start rounded-2xl border border-border bg-card p-5 lg:sticky lg:top-24 lg:block" aria-live="polite">
        <div className="flex items-center justify-between gap-3">
          <p className={panelLabel}>{item.title}</p>
          <Badge variant="outline" size="sm">
            {EXAMPLE_RECORDS}
          </Badge>
        </div>
        <div className="mt-4 min-h-[17rem]" aria-hidden>
          <Preview id={item.id} />
        </div>
        <p className="mt-4 text-sm leading-relaxed text-muted-foreground">{item.body}</p>
        {group.id === "deliver" ? <p className="mt-3 rounded-lg border border-border bg-background px-3 py-2 text-xs leading-relaxed text-muted-foreground">{PLATFORM.location}</p> : null}
      </div>
      {group.id === "deliver" ? <p className="text-xs leading-relaxed text-muted-foreground lg:hidden">{PLATFORM.location}</p> : null}
    </div>
  );
}
