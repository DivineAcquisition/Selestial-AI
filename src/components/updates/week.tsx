/**
 * One week of updates. What an owner has to do comes first and says so; each change that moved something carries its steps,
 * in the words on the screen. Drawn on the server: it reads, prints and is searched without JavaScript.
 */
import { ArrowRight, LinkIcon } from "@/components/icons";
import { formatShipped } from "@/lib/app/shipped-day";
import { cn } from "@/lib/utils";

import type { ReleaseCategory } from "../../../convex/lib/docs/releaseNotes";
import { focusRing } from "./frame";

export type Update = {
  id: string;
  /** The same fingerprint the changelog carries (convex/lib/docs/releaseNotes.ts entryRevision). */
  revision: string;
  date: string;
  category: { id: ReleaseCategory; label: string } | null;
  area: string | null;
  title: string;
  body: string;
  steps: string[];
  who: string | null;
  links: { label: string; to: string }[];
};
export type UpdateWeek = { week: string; words: string; summary: string; items: Update[] };

function Note({ item }: { item: Update }) {
  const act = item.category?.id === "action_required";
  return (
    <li id={item.id} data-revision={item.revision} className={cn("group glass-card min-w-0 scroll-mt-24 rounded-3xl p-5 sm:p-7", act && "ring-2 ring-brand-500/45")}>
      <p className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[13px] text-muted-foreground">
        {item.category ? <span className={cn("rounded-full px-2.5 py-0.5 font-semibold", act ? "bg-[#4a20c8] text-white" : "bg-brand-950 text-brand-300")}>{item.category.label}</span> : null}
        {item.area ? <span className="font-medium text-strong">{item.area}</span> : null}
        <time dateTime={item.date}>{formatShipped(item.date)}</time>
      </p>
      <h3 className="mt-3 font-display text-xl leading-snug font-semibold tracking-tight text-balance [overflow-wrap:anywhere] text-strong sm:text-[1.375rem]">
        {item.title}{" "}
        <a href={`#${item.id}`} aria-label={`Link to “${item.title}”`} className={cn("inline-flex rounded-md align-[-2px] text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-70", focusRing)}>
          <LinkIcon className="size-4" aria-hidden />
        </a>
      </h3>
      <p className="mt-2 max-w-[62ch] text-[1.0125rem] leading-relaxed [overflow-wrap:anywhere] text-muted-foreground">{item.body}</p>
      {item.steps.length ? (
        <div className="mt-5 rounded-2xl bg-muted/70 p-4 sm:p-5">
          <h4 className="text-sm font-semibold text-strong">{act ? "What to do" : "How to use it"}</h4>
          <ol className="mt-3 grid gap-3">
            {item.steps.map((step, i) => (
              <li key={step} className="grid grid-cols-[1.75rem_minmax(0,1fr)] items-start text-[0.9375rem] leading-relaxed text-strong">
                <span aria-hidden className="mt-0.5 flex size-5 items-center justify-center rounded-full bg-card text-xs font-semibold text-brand-300 tabular-nums ring-1 ring-brand-500/25">
                  {i + 1}
                </span>
                <span className="max-w-[60ch] [overflow-wrap:anywhere]">{step}</span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
      {item.who || item.links.length ? (
        <div className="mt-5 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 text-sm">
          {item.who ? (
            <p className="min-w-0 text-muted-foreground">
              <span className="font-medium text-strong">Who it’s for:</span> {item.who}
            </p>
          ) : null}
          {item.links.length ? (
            <ul className="flex flex-wrap gap-2">
              {item.links.map((link) => (
                <li key={link.to}>
                  <a href={link.to} className={cn("inline-flex min-h-10 items-center gap-1.5 rounded-xl px-3.5 py-2 font-medium", act ? "icon-gradient" : "glass-button text-strong", focusRing)}>
                    {link.label}
                    <ArrowRight className="size-4 shrink-0" aria-hidden />
                  </a>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

export function WeekSection({ week, href, level = 2 }: { week: UpdateWeek; href?: string; level?: 1 | 2 }) {
  const Heading = level === 1 ? "h1" : "h2";
  return (
    <section aria-labelledby={`week-${week.week}`} className="min-w-0 scroll-mt-20">
      <Heading id={`week-${week.week}`} className={cn("scroll-mt-24 font-display font-semibold tracking-tight text-balance text-strong", level === 1 ? "text-3xl sm:text-4xl" : "text-2xl sm:text-[1.75rem]")}>
        {href ? (
          <a href={href} className={cn("rounded-md underline-offset-4 hover:underline", focusRing)}>
            {week.words}
          </a>
        ) : (
          week.words
        )}
      </Heading>
      <p className="mt-1 text-sm text-muted-foreground">{week.summary}</p>
      <ol className="mt-5 grid gap-4">
        {week.items.map((item) => (
          <Note key={item.id} item={item} />
        ))}
      </ol>
    </section>
  );
}
