"use client";

import Link from "next/link";

import { BookOpen, CircleHelp, KeyIcon, LifeBuoy } from "@/components/icons";
import { cn } from "@/lib/utils";

import type { Area } from "../../../../convex/lib/support/requestCatalog";
import { useOptionalTutorials } from "../tutorials/host";
import { useHelp } from "./context";

/**
 * "Need help?" beside a step that can go wrong: email connections, texting registration, imports, billing,
 * agent activation. It opens Help & Support on Report a problem with the area already chosen, and the page
 * stays where it is. Where there's no panel (setup, a support session) it links to the full page instead.
 * Where a published help guide answers the same area, it is offered first. "Get answers" opens the guide search and
 * the support assistant without asking anything; a report never has to go through it.
 *
 * Beside business texting, trouble with a sign-in code goes to account access: it isn't the carriers' registration.
 */
export function NeedHelp({ area, words = "Stuck on this? Our team can look.", className }: { area: Area; words?: string; className?: string }) {
  const help = useHelp();
  const tutorials = useOptionalTutorials();
  const guide = tutorials?.published?.find((tutorial) => tutorial.library?.area === area);
  const classes = "inline-flex items-center gap-1.5 font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500";
  return (
    <p className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground", className)}>
      <span>{words}</span>
      {guide && tutorials ? (
        <button type="button" className={classes} onClick={() => tutorials.open(guide.id, "help")}>
          <BookOpen className="size-4" aria-hidden /> {guide.title}
        </button>
      ) : null}
      {help ? (
        <button type="button" className={classes} onClick={() => help.openHelp({ name: "answers" })}>
          <CircleHelp className="size-4" aria-hidden /> Get answers
        </button>
      ) : (
        <Link href="/app/help?tab=answers" className={classes}>
          <CircleHelp className="size-4" aria-hidden /> Get answers
        </Link>
      )}
      <ReportLink area={area} className={classes}>
        <LifeBuoy className="size-4" aria-hidden /> Report a problem
      </ReportLink>
      {area === "phone_texting" ? (
        <ReportLink area="team_access" className={classes}>
          <KeyIcon className="size-4" aria-hidden /> Sign-in code trouble
        </ReportLink>
      ) : null}
    </p>
  );
}

function ReportLink({ area, className, children }: { area: Area; className: string; children: React.ReactNode }) {
  const help = useHelp();
  return help ? (
    <button type="button" className={className} onClick={() => help.openHelp({ name: "report", area })}>
      {children}
    </button>
  ) : (
    <Link href={`/app/help?tab=report&area=${area}`} className={className}>
      {children}
    </Link>
  );
}
