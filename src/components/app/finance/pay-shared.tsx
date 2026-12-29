"use client";

import type { FunctionReturnType } from "convex/server";
import type { ReactNode } from "react";

import { Avatar, steadyIndex } from "@/components/app/cleaners/bits";
import { initialsOf } from "@/components/app/clients/bits";
import { FACES } from "@/components/app/glass";
import { Sheet, SheetPanel, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { calendarDate } from "@/lib/app/finance";
import { cn } from "@/lib/utils";

import type { api } from "../../../../convex/_generated/api";
import type { Tone } from "./ach-parts";

/** What the Pay run's parts share: the shape of its answer, a face in the page's own colours, and the sheet a part opens in. */
export type PayView = FunctionReturnType<typeof api.payRelease.view>;
export type Worker = PayView["contractors"][number];
export type Period = { from: string; to: string };

export const addDays = (date: string, days: number) => {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days, 12)).toISOString().slice(0, 10);
};
export const jobs = (n: number) => `${n} job${n === 1 ? "" : "s"}`;
export const periodWords = (p: Period) => `${calendarDate(p.from, false)} to ${calendarDate(p.to, false)}`;

export const JOB_STATE: Record<string, { label: string; tone: Tone }> = {
  ready: { label: "Ready", tone: "success" },
  held: { label: "Paused", tone: "warning" },
  review: { label: "Waiting for approval", tone: "info" },
  in_flight: { label: "Payment started", tone: "progress" },
  paid: { label: "Paid", tone: "muted" },
  excluded: { label: "Can't be paid yet", tone: "danger" },
};

/** Someone's initials in the violet family, the same one for the same name every time. */
export const PayFace = ({ name, size = "sm", className }: { name: string; size?: "sm" | "md"; className?: string }) => <Avatar name={name} initials={initialsOf(name)} size={size} className={cn(FACES[steadyIndex(name, FACES.length)], className)} />;

export const quiet = "rounded font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500";

/** One part of the Pay run, opened over it. */
export function PaySheet({ title, over, wide, onClose, children }: { title: ReactNode; over?: ReactNode; wide?: boolean; onClose: () => void; children: ReactNode }) {
  return (
    <Sheet open onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetPopup side="right" className={cn("bg-background max-sm:w-full", wide && "sm:max-w-2xl")}>
        <SheetPanel className="grid grid-cols-[minmax(0,1fr)] content-start gap-4 pt-5 max-sm:px-4">
          <div className="pr-10">
            {over ? <div className="mb-1 flex flex-wrap items-center gap-2 text-[13px] font-medium text-muted-foreground">{over}</div> : null}
            <SheetTitle className="font-heading text-2xl leading-tight font-semibold tracking-[-0.03em] text-strong tabular-nums">{title}</SheetTitle>
          </div>
          {children}
        </SheetPanel>
      </SheetPopup>
    </Sheet>
  );
}
