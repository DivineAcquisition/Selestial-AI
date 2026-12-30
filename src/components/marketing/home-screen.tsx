/**
 * The hero: one early evening, told as a street, near white in the brand's violets. Jo's text goes up to Dispatch, Dispatch asks Priya, she says yes,
 * and the owner hears once it's settled, at dinner. The walkthrough below opens on the same visit.
 *
 * The words are drawn on the server and read in order without JavaScript. The scene plays once (src/app/evening.css); with
 * reduced motion it is simply there. Every name is made up, and the scene says so.
 */
import Image from "next/image";
import type { ReactNode } from "react";

import { Star } from "@/components/app/billing/paywall-art";
import { agentPortrait } from "@/components/app/agent";
import { CalendarCheckIcon, CheckCircle2, Phone } from "@/components/icons";
import { EveningPaths, EveningStreet } from "@/components/marketing/evening-street";
import { HERO_JOB } from "@/lib/marketing/content";
import { cn } from "@/lib/utils";

/** A few sparkles from the logo's own star, kept clear of the words. */
export function Stars() {
  return (
    <div aria-hidden className="evening-stars pointer-events-none absolute inset-0 -z-10">
      <Star className="evening-dot top-[17%] right-[5%] size-6 text-[#8e6df6]" />
      <Star className="evening-dot top-[12%] left-[72%] size-3.5 text-[#b39eff] [animation-delay:1.4s] max-xl:hidden" />
      <Star className="evening-dot top-[30%] left-[80%] size-4 text-[#b39eff] [animation-delay:2.6s] max-xl:hidden" />
      <Star className="evening-dot top-[36%] left-[61%] size-2.5 text-[#8e6df6] [animation-delay:3.4s] max-xl:hidden" />
    </div>
  );
}

function Note({ icon, from, when, children, className }: { icon: ReactNode; from: string; when: string; children: ReactNode; className?: string }) {
  return (
    <div className={cn("evening-note glass-card rounded-2xl p-3.5 text-left shadow-[0_24px_44px_-22px_rgba(81,38,199,0.45)]", className)}>
      <p className="flex items-center gap-2 text-xs font-medium text-[#505766]">
        {icon}
        <span className="min-w-0 flex-1 truncate">{from}</span>
        <span className="tabular-nums">{when}</span>
      </p>
      {children}
    </div>
  );
}

export function HeroJob({ className }: { className?: string }) {
  const { callout, dispatch, offer, result } = HERO_JOB;
  const mark = "size-3.5 shrink-0 text-[#5126c7]";
  return (
    <figure className={cn("relative", className)} aria-label={HERO_JOB.title}>
      <EveningStreet id="street" className="block w-full max-xl:hidden" />
      <EveningPaths className="absolute inset-0 size-full max-xl:hidden" />

      {/* On a desk each note hangs over its house; on a phone they are one column, joined by the light. */}
      <ol className="relative mx-auto grid max-w-md gap-4 px-5 before:absolute before:top-6 before:bottom-6 before:left-1/2 before:w-px before:bg-gradient-to-b before:from-[#8e6df6]/20 before:via-[#6838ef] before:to-[#8e6df6]/20 xl:static xl:block xl:max-w-none xl:px-0 xl:before:hidden">
        <li className="relative xl:absolute xl:top-[41%] xl:left-[9%] xl:w-[17.5rem] xl:-translate-y-full">
          <Note icon={<Phone className={mark} aria-hidden />} from={callout.from} when={callout.when} className="evening-1 rounded-bl-md max-xl:mr-8">
            <p className="mt-1.5 text-[15px] leading-snug font-medium text-[#211a35]">{callout.text}</p>
          </Note>
        </li>

        <li className="relative flex items-center gap-4 rounded-2xl max-xl:justify-center max-xl:bg-[#eee8ff] max-xl:px-4 max-xl:py-3 max-xl:ring-1 max-xl:ring-[#d9ccff] xl:absolute xl:top-[17%] xl:left-[67.2%] xl:-translate-x-1/2 xl:-translate-y-1/2">
          <span className="evening-moon relative shrink-0 rounded-full">
            <Image src={agentPortrait("dispatch")} alt="" width={224} height={224} priority className="size-16 rounded-full ring-4 ring-white xl:size-28" />
          </span>
          <p className="text-[13px] leading-snug text-[#505766] xl:absolute xl:top-1/2 xl:left-full xl:ml-5 xl:w-48 xl:-translate-y-1/2">
            <span className="block text-[15px] font-semibold text-strong">{dispatch.name}</span>
            {dispatch.text}
          </p>
        </li>

        <li className="relative xl:absolute xl:top-[52%] xl:left-[38%] xl:w-[16.5rem] xl:-translate-y-full">
          <Note icon={<Phone className={mark} aria-hidden />} from={offer.to} when={offer.when} className="evening-2 max-xl:ml-8">
            <p className="mt-1.5 text-[15px] leading-snug font-medium text-[#211a35]">{offer.text}</p>
            <p className="evening-yes mt-2.5 inline-flex items-center gap-1.5 rounded-full bg-[#5a2ee0] py-1 pr-3 pl-2 text-[13px] font-semibold text-white">
              <CheckCircle2 className="size-4" aria-hidden />
              {offer.accepted}
            </p>
          </Note>
        </li>

        <li className="relative xl:absolute xl:top-[45%] xl:left-[73%] xl:w-[18.5rem] xl:-translate-y-full">
          <Note icon={<CalendarCheckIcon className={mark} aria-hidden />} from={result.to} when={result.when} className="evening-3">
            <p className="mt-1.5 text-[17px] leading-snug font-semibold tracking-[-0.01em] text-[#211a35]">{HERO_JOB.title}</p>
            <p className="mt-1 text-[13px] leading-snug text-[#505766]">{result.text}</p>
          </Note>
        </li>
      </ol>

      <EveningStreet id="home" viewBox="960 270 460 290" className="mx-auto -mt-6 block w-full max-w-xl xl:hidden" />

      <figcaption className="relative bg-[#f3eefe] px-5 pt-3 pb-6 text-center text-[13px] leading-relaxed text-[#505766] sm:px-8 xl:pt-2">
        {HERO_JOB.label}. {HERO_JOB.fallback}
      </figcaption>
    </figure>
  );
}
