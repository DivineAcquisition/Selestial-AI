import type { Metadata } from "next";

import { focusRing } from "@/components/updates/frame";
import { WeekSection } from "@/components/updates/week";
import { updatesLink, updatesUrl } from "@/lib/updates";
import { loadWeeks } from "@/lib/updates-weeks";
import { cn } from "@/lib/utils";

export const revalidate = 60;

const TITLE = "Selestial updates, week by week";
const DESCRIPTION = "What changed in Selestial each week, who it is for, and how to use it.";

export function generateMetadata(): Metadata {
  const url = updatesUrl("/updates");
  return { title: { absolute: TITLE }, description: DESCRIPTION, alternates: { canonical: url }, openGraph: { type: "website", siteName: "Selestial", title: TITLE, description: DESCRIPTION, url } };
}

/** The newest weeks in full. Older ones are one step away, each on a page of its own. */
const SHOWN = 8;

export default async function UpdatesPage() {
  const weeks = await loadWeeks();
  const shown = weeks.slice(0, SHOWN);
  const older = weeks.slice(SHOWN);
  return (
    <>
      <header className="max-w-[44rem]">
        <h1 className="font-display text-4xl font-semibold tracking-tight text-balance text-strong sm:text-5xl">What changed in Selestial</h1>
        <p className="mt-4 text-lg leading-relaxed text-pretty text-muted-foreground">Every week’s changes, who each one is for, and how to use it. Only what is already available is listed.</p>
      </header>
      <div className="mt-10 grid gap-10 lg:mt-14 lg:grid-cols-[13rem_minmax(0,1fr)] lg:gap-14">
        <nav aria-label="Weeks" className="hidden lg:block">
          <ol className="sticky top-24 -ml-3 grid gap-1 text-sm">
            {shown.map((week) => (
              <li key={week.week}>
                <a href={`#week-${week.week}`} className={cn("block rounded-xl px-3 py-2 hover:bg-muted", focusRing)}>
                  <span className="block font-medium text-strong">{week.words}</span>
                  <span className="mt-0.5 block text-[13px] text-muted-foreground">{week.items.length === 1 ? "1 update" : `${week.items.length} updates`}</span>
                </a>
              </li>
            ))}
          </ol>
        </nav>
        <div className="grid min-w-0 gap-16">
          {shown.length ? shown.map((week) => <WeekSection key={week.week} week={week} href={updatesLink(`/updates/${week.week}`)} />) : <p className="text-muted-foreground">No updates yet. The first one will be here.</p>}
          {older.length ? (
            <section aria-labelledby="older">
              <h2 id="older" className="font-display text-2xl font-semibold tracking-tight text-strong">
                Earlier weeks
              </h2>
              <ul className="mt-4 grid gap-1 sm:grid-cols-2">
                {older.map((week) => (
                  <li key={week.week}>
                    <a href={updatesLink(`/updates/${week.week}`)} className={cn("block rounded-xl px-3 py-2.5 hover:bg-muted", focusRing)}>
                      <span className="block font-medium text-strong">{week.words}</span>
                      <span className="block text-sm text-muted-foreground">{week.summary}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
      </div>
    </>
  );
}
