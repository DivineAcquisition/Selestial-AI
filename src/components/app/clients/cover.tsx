"use client";

/**
 * Filling an open place on a building's shift, shared by the week of buildings and a building's own page
 * (docs/commercial/04-pages.md). Who is suggested, and why, is Dispatch's own answer; a person makes each offer, and the
 * place stays open until someone accepts.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { useNow } from "@/components/app/use-now";
import { Avatar, steadyIndex } from "@/components/app/cleaners/bits";
import { Plus } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { money } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

export type Found = NonNullable<FunctionReturnType<typeof api.commercialFacilities.replacements>>;

export const initialsOf = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => Array.from(word)[0])
    .slice(0, 2)
    .join("")
    .toUpperCase();
export const firstName = (name: string) => name.trim().split(/\s+/)[0];

/** A building's own mark: a square, so it is never mistaken for a person. The same colours every time. */
const MARKS = ["linear-gradient(145deg,#9d80f8,#5a2bdc)", "linear-gradient(145deg,#4fb996,#13795c)", "linear-gradient(145deg,#5ea5f0,#2166bd)", "linear-gradient(145deg,#d670a5,#a03a76)", "linear-gradient(145deg,#c98a2e,#8f5a0c)", "linear-gradient(145deg,#7f7896,#4a4166)"];
export function BuildingMark({ name, className }: { name: string; className?: string }) {
  const at = steadyIndex(name, MARKS.length);
  return (
    <span aria-hidden className={cn("grid size-11 shrink-0 place-items-center rounded-[30%] text-sm font-semibold tracking-tight text-white", className)} style={{ background: MARKS[at] }}>
      {initialsOf(name)}
    </span>
  );
}

/** An open place: nobody yet, or somebody was asked and hasn't answered. */
export function OpenPlace({ asked = false, className }: { asked?: boolean; className?: string }) {
  return (
    <span aria-hidden data-open-place={asked ? "asked" : "open"} className={cn("grid size-9 shrink-0 place-items-center rounded-full border-2 border-dashed text-sm font-semibold", asked ? "border-brand-400 text-brand-300" : "border-destructive text-destructive-foreground", className)}>
      {asked ? "?" : <Plus className="size-4" strokeWidth={2.5} />}
    </span>
  );
}

/** Everyone on a shift and every place still open, side by side. */
export function Places({ people, open, offersOut, size = "sm", max = 4 }: { people: { name: string; stage: string }[]; open: number; offersOut: number; size?: "xs" | "sm"; max?: number }) {
  // Someone asked is a place still open: they are drawn as the "?" until they accept.
  const on = people.filter((row) => row.stage !== "offered");
  const asked = Math.min(open, offersOut);
  const shown = on.slice(0, Math.max(1, max - Math.min(open, 2)));
  const extra = on.length - shown.length;
  const place = size === "xs" ? "size-7" : undefined;
  return (
    <span className="flex items-center" aria-hidden>
      {shown.map((row, index) => (
        <Avatar key={`${row.name}-${index}`} name={row.name} initials={initialsOf(row.name)} size={size} className={cn("ring-2 ring-card", index > 0 && "-ms-2")} />
      ))}
      {extra > 0 ? <span className="ms-1 text-xs font-semibold text-muted-foreground">+{extra}</span> : null}
      {Array.from({ length: Math.min(2, asked) }, (_, index) => (
        <OpenPlace key={`asked-${index}`} asked className={cn("ms-1", place)} />
      ))}
      {Array.from({ length: Math.min(2, open - asked) }, (_, index) => (
        <OpenPlace key={`open-${index}`} className={cn("ms-1", place)} />
      ))}
      {open > 4 ? <span className="ms-1 text-xs font-semibold text-destructive-foreground">+{open - 4}</span> : null}
    </span>
  );
}

export function useFound(jobId: Id<"jobs"> | null) {
  const { companyId } = useCompany();
  const now = useNow();
  return useQuery(api.commercialFacilities.replacements, jobId && now ? { companyId, jobId, asOf: now } : "skip");
}

/** Why Dispatch suggests someone, in a few words. */
export function whyWords(row: Found["candidates"][number]): string {
  const rest = row.reasons.filter((words) => !/regular crew|a backup for/.test(words));
  const first = row.site === "regular" ? "Regular here" : row.site === "backup" ? "Backup here" : null;
  const words = [first, ...rest].filter((part): part is string => Boolean(part)).slice(0, 2).join(", ");
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : "Free then";
}

/** Who could take the open place, by Dispatch's rules, and why the building's own people can't. */
export function Offers({ jobId, found, first = 8 }: { jobId: Id<"jobs">; found: Found | null | undefined; /** How many to show before "See everyone". */ first?: number }) {
  const { companyId } = useCompany();
  const ask = useMutation(api.commercialFacilities.ask);
  const { busy, error, run } = useRun();
  const [asking, setAsking] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const [told, setTold] = useState<string | null>(null);
  if (found === undefined) return <p className="py-2 text-sm text-muted-foreground">Checking who is free…</p>;
  if (found === null) return null;
  const shown = all ? found.candidates : found.candidates.slice(0, first);
  return (
    <div className="grid gap-1">
      {found.candidates.length ? (
        <ul className="divide-y divide-border" aria-label="Who could cover">
          {shown.map((row, index) => (
            <li key={row.cleanerId} className="flex items-center gap-3 py-2.5">
              <Avatar name={row.name} initials={initialsOf(row.name)} />
              <span className="min-w-0 flex-1">
                <span className="block truncate font-semibold text-strong">{row.name}</span>
                <span className="block text-sm leading-snug text-muted-foreground">
                  {whyWords(row)}
                  {row.payCents !== null ? ` · ${money(row.payCents)}` : ""}
                </span>
                {row.hours ? <span className="block text-xs text-warning-foreground">{row.hours}</span> : null}
              </span>
              <Button
                size="sm"
                variant={index === 0 ? "primary" : "outline"}
                className="max-sm:h-11"
                loading={busy && asking === row.cleanerId}
                disabled={busy}
                aria-label={`Offer this shift to ${row.name}`}
                onClick={() => {
                  setAsking(row.cleanerId);
                  setTold(null);
                  void run(async () => setTold((await ask({ companyId, jobId, cleanerId: row.cleanerId })).needsManager));
                }}
              >
                Offer
              </Button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="py-2 text-sm text-muted-foreground">Nobody who is ready for work can take this shift.</p>
      )}
      {!all && found.candidates.length > shown.length ? (
        <Button size="sm" variant="ghost" className="justify-self-start max-sm:h-11" onClick={() => setAll(true)}>
          See everyone who’s free
        </Button>
      ) : null}
      {found.unavailable.length && (all || found.candidates.length <= first) ? <p className="text-xs text-muted-foreground">{found.unavailable.map((row) => `${row.name} ${row.reason}`).join(". ")}.</p> : null}
      {told ? (
        <p role="status" className="rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
          {told}
        </p>
      ) : null}
      <FormError message={error} />
    </div>
  );
}
