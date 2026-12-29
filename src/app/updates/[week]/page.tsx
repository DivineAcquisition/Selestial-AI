import type { Metadata } from "next";
import { notFound } from "next/navigation";

import { ArrowLeft, ArrowRight } from "@/components/icons";
import { focusRing } from "@/components/updates/frame";
import { WeekSection } from "@/components/updates/week";
import { updatesLink, updatesUrl } from "@/lib/updates";
import { loadWeeks } from "@/lib/updates-weeks";
import { cn } from "@/lib/utils";

import { CHANGELOG } from "../../../../convex/lib/docs/changelog";
import { weeksOf } from "../../../../convex/lib/docs/weeks";

export const revalidate = 60;
/** A week with no update has no page. */
export const dynamicParams = false;

type Props = { params: Promise<{ week: string }> };

export function generateStaticParams() {
  return weeksOf(CHANGELOG).map(({ week }) => ({ week }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { week } = await params;
  const found = weeksOf(CHANGELOG).find((row) => row.week === week);
  if (!found) return {};
  const title = `Selestial updates: ${found.words}`;
  const description = `${found.entries.map((entry) => entry.title).slice(0, 3).join(". ")}.`;
  const url = updatesUrl(`/updates/${week}`);
  return { title: { absolute: title }, description, alternates: { canonical: url }, openGraph: { type: "article", siteName: "Selestial", title, description, url } };
}

/** One week on its own: where an email and a shared link lead. */
export default async function UpdateWeekPage({ params }: Props) {
  const { week } = await params;
  const weeks = await loadWeeks();
  const at = weeks.findIndex((row) => row.week === week);
  if (at < 0) notFound();
  const [newer, older] = [weeks[at - 1], weeks[at + 1]];
  const step = cn("inline-flex min-h-11 min-w-0 items-center gap-2 rounded-xl glass-button px-4 py-2 text-sm font-medium text-strong", focusRing);
  return (
    <div className="mx-auto max-w-[780px]">
      <a href={updatesLink("/updates")} className={cn("mb-6 inline-flex min-h-9 items-center gap-1.5 rounded-lg text-sm font-medium text-muted-foreground hover:text-strong", focusRing)}>
        <ArrowLeft className="size-4" aria-hidden />
        All updates
      </a>
      <WeekSection week={weeks[at]} level={1} />
      {newer || older ? (
        <nav aria-label="Other weeks" className="mt-10 flex flex-wrap justify-between gap-3">
          {older ? (
            <a href={updatesLink(`/updates/${older.week}`)} className={step}>
              <ArrowLeft className="size-4 shrink-0" aria-hidden />
              {older.words}
            </a>
          ) : null}
          {newer ? (
            <a href={updatesLink(`/updates/${newer.week}`)} className={cn(step, "ml-auto")}>
              {newer.words}
              <ArrowRight className="size-4 shrink-0" aria-hidden />
            </a>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}
