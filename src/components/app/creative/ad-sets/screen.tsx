"use client";

/**
 * Creative Studio › Ad creative sets. Which set and which step are in the address, so a refresh, the back button and a link
 * from Launch ads all open the same draft.
 */
import { useQuery } from "convex/react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect } from "react";

import { useCompany } from "@/components/app/company";
import { Headline } from "@/components/app/one-answer";
import { ArrowLeft, Check } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { LAUNCH_PATH } from "../../marketing/launch-ads/parts";
import { AdsScreen } from "./ads";
import { ChooseScreen } from "./choose";
import { card, focusRing, useSet } from "./shared";
import { UseScreen } from "./use";

const STEPS = [
  { id: "choose", label: "Choose" },
  { id: "ads", label: "The ads" },
  { id: "use", label: "Use them" },
] as const;
type Step = (typeof STEPS)[number]["id"];

export function CreativeSets() {
  const { companyId } = useCompany();
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const setId = params.get("set") as Id<"marketingCreativeSets"> | null;
  const launchId = params.get("launch") as Id<"marketingLaunches"> | null;
  const studio = useQuery(api.marketingCreativeSets.studio, { companyId, ...(launchId ? { launchId } : {}) });
  const changing = useSet(setId);
  const { set } = changing;
  const drafted = Boolean(set?.items.length && set.items.every((i) => i.content));
  const raw = params.get("step");
  const wanted: Step = raw === "ads" || raw === "use" ? raw : "choose";
  const step: Step = !set || !drafted ? "choose" : wanted;
  const go = (next: { set?: string | null; step?: Step }) => {
    const query = new URLSearchParams({ view: "sets" });
    const id = next.set === undefined ? setId : next.set;
    if (id) query.set("set", id);
    if (next.step && next.step !== "choose") query.set("step", next.step);
    if (launchId) query.set("launch", launchId);
    router.replace(`${pathname}?${query}`, { scroll: next.step !== undefined });
  };
  // An ad added while choosing gets its words when the ads are opened, wherever they are opened from.
  const needsWords = Boolean(set && wanted !== "choose" && set.items.length && !drafted && set.can.edit);
  const { change, busy } = changing;
  useEffect(() => {
    if (needsWords && !busy) void change([{ op: "draft" }]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once for each time words are missing, not for each render
  }, [needsWords]);

  const pending = Boolean(setId && set === undefined);
  // The picker stays as it is while a set it just started is read: what was opened in it stays open.
  if (studio === undefined || (pending && wanted !== "choose"))
    return (
      <div className="grid gap-5" aria-busy="true" aria-label="Loading your ads">
        <Skeleton className="h-14 rounded-2xl" />
        <div className="grid gap-4 sm:grid-cols-3">
          <Skeleton className="h-96 rounded-[1.75rem]" />
          <Skeleton className="h-96 rounded-[1.75rem]" />
          <Skeleton className="h-96 rounded-[1.75rem]" />
        </div>
      </div>
    );
  if (setId && set === null)
    return (
      <div className={cn(card, "grid justify-items-start gap-3")}>
        <p className="text-base font-semibold text-strong">That set isn&apos;t here.</p>
        <p className="text-sm text-muted-foreground">It may belong to another company.</p>
        <Button variant="outline" onClick={() => go({ set: null })}>
          Start a new one
        </Button>
      </div>
    );
  const launch = set?.launch ?? studio.launch;
  return (
    <div className="grid min-w-0 gap-6">
      {launch ? (
        <Link href={`${LAUNCH_PATH}/${launch.id}?step=plan`} className={cn("inline-flex min-h-11 items-center gap-2 justify-self-start rounded-xl text-sm font-medium text-brand-300 underline-offset-2 hover:underline", focusRing)}>
          <ArrowLeft className="size-4" aria-hidden /> Back to {launch.name}
        </Link>
      ) : null}
      <Headline heading="h2" over={set?.name ?? "Ad creative sets"} title={step === "choose" ? "What kind of ads do you want to make?" : step === "ads" ? (set!.ready === set!.items.length ? "All approved." : `${set!.items.length === 1 ? "One ad" : `${set!.items.length} ads`} to look at.`) : "Put them to work."} className="mb-0" />
      {set ? (
        <nav aria-label="Steps">
          <ol className="flex gap-1.5">
            {STEPS.map((s, i) => {
              const at = STEPS.findIndex((x) => x.id === step);
              const open = s.id === "choose" || (s.id === "ads" ? set.items.length > 0 : set.ready > 0);
              return (
                <li key={s.id} className="min-w-0 max-sm:flex-1">
                  <button type="button" aria-current={s.id === step ? "step" : undefined} disabled={!open} onClick={() => go({ step: s.id })} className={cn("flex min-h-11 w-full items-center gap-2 rounded-xl px-2.5 text-sm font-medium disabled:opacity-55 sm:px-3.5", s.id === step ? "bg-brand-soft text-brand-300" : "text-muted-foreground hover:text-strong", focusRing)}>
                    <span aria-hidden className={cn("grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold", s.id === step ? "bg-brand-500 text-white" : i < at ? "bg-success/15 text-success-foreground" : "ring-1 ring-line-strong ring-inset")}>
                      {i < at ? <Check className="size-3.5" /> : i + 1}
                    </span>
                    <span className={cn("truncate", s.id === "use" && "max-sm:hidden")}>{s.label}</span>
                    {s.id === "use" ? <span className="sm:hidden">Use</span> : null}
                  </button>
                </li>
              );
            })}
          </ol>
        </nav>
      ) : null}
      {studio.reason ? <p className={cn(card, "text-sm text-strong")}>{studio.reason}</p> : null}
      {step === "choose" ? <ChooseScreen studio={studio} changing={changing} pending={pending} launchId={launchId} onSet={(id, next) => go({ set: id, ...(next ? { step: next } : {}) })} onNext={() => go({ step: "ads" })} /> : step === "ads" ? <AdsScreen set={set!} changing={changing} onStep={(next) => go({ step: next })} /> : <UseScreen set={set!} launchId={launchId} onStep={(next) => go({ step: next })} />}
    </div>
  );
}
