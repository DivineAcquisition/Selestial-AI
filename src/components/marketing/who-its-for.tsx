/** Who Selestial is for: what you clean, how big you are, and who should look elsewhere. Words: WHO in content.ts. */
import Link from "next/link";

import { Check, Minus } from "@/components/icons";
import { WhoStreet } from "@/components/marketing/who-street";
import { AGENT_PAGES } from "@/lib/marketing/agent-pages";
import { WHO } from "@/lib/marketing/content";
import { SERVICE_PAGES, servicePagePath } from "@/lib/marketing/service-pages";

export function WhoItsFor() {
  return (
    <div>
      <WhoStreet places={WHO.places.map((place) => ({ ...place, jobs: place.jobs.map((job) => ({ ...job, name: AGENT_PAGES[job.agent].name })) }))} />
      <p className="mt-5 text-center text-base text-[#38206e]">
        See a job from start to finish:{" "}
        {(["residential", "commercial", "short-term-rentals"] as const).map((id, i) => (
          <span key={id}>
            {i ? " · " : ""}
            <Link href={servicePagePath(id)} className="font-semibold text-[#5126c7] underline underline-offset-4">
              {SERVICE_PAGES[id].name}
            </Link>
          </span>
        ))}
      </p>
      <div className="mt-5 grid gap-4 rounded-3xl bg-[#eee7ff] p-6 text-[#23104f] sm:p-9 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)] lg:items-center lg:gap-10">
        <div>
          <h3 className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl">{WHO.also.title}</h3>
          <p className="mt-1.5 text-base leading-snug text-[#38206e]">{WHO.also.note}</p>
        </div>
        <ul className="flex flex-wrap gap-2 lg:justify-end">
          {WHO.also.items.map((item) => (
            <li key={item} className="rounded-2xl bg-white px-4 py-2.5 text-[15px] font-semibold sm:text-base">
              {item}
            </li>
          ))}
        </ul>
      </div>

      <div className="mt-5 grid gap-5 lg:grid-cols-2">
        <div className="rounded-3xl bg-[#e4f8ec] p-6 text-[#0b3a2b] sm:p-9">
          <h3 className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl">{WHO.sizes.title}</h3>
          <ul className="mt-5 grid gap-4">
            {WHO.sizes.items.map((item) => (
              <li key={item.label} className="flex gap-3">
                <Check className="mt-1 size-5 shrink-0 text-[#1c7a55]" aria-hidden />
                <p className="text-base leading-snug sm:text-lg">
                  <strong className="font-semibold">{item.label}.</strong> {item.does}
                </p>
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-3xl bg-[#f0edf6] p-6 text-[#2b2540] sm:p-9">
          <h3 className="font-heading text-2xl font-semibold tracking-tight sm:text-3xl">{WHO.notFor.title}</h3>
          <ul className="mt-5 grid gap-4">
            {WHO.notFor.items.map((item) => (
              <li key={item} className="flex gap-3">
                <Minus className="mt-1 size-5 shrink-0 text-[#6b6382]" aria-hidden />
                <p className="text-base leading-snug sm:text-lg">{item}</p>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
