import type { Metadata } from "next";
import Link from "next/link";

import { formatDay, resolveLink } from "@/components/docs/article";
import { docsOrigin, loadDocs } from "@/lib/docs/load";

import { CHANGELOG } from "../../../../convex/lib/docs/changelog";
import { AUDIENCE_INFO } from "../../../../convex/lib/docs/model";

export const revalidate = 60;

export async function generateMetadata(): Promise<Metadata> {
  return { title: "Changelog", description: "What changed in Selestial, for people using it and for developers.", alternates: { canonical: `${docsOrigin()}/changelog` } };
}

/** Shipped changes only, newest first, each marked with who it's for. */
export default async function ChangelogPage() {
  const pages = await loadDocs();
  const entries = [...CHANGELOG].sort((a, b) => b.date.localeCompare(a.date));
  return (
    <div className="mx-auto max-w-[760px] px-4 py-8 sm:px-8 sm:py-12">
      <header>
        <h1 className="font-display text-3xl font-semibold tracking-tight text-strong">Changelog</h1>
        <p className="mt-3 text-[1.0625rem] leading-relaxed text-muted-foreground">What shipped, and when. Product changes and developer changes are marked apart; nothing upcoming is listed.</p>
      </header>
      <ol className="mt-10 grid gap-8 border-l border-border pl-6">
        {entries.map((entry) => {
          const links = entry.links.map((link) => ({ ...link, to: resolveLink(link, pages) })).filter((link) => link.to);
          return (
            <li key={entry.id} id={entry.id} className="relative scroll-mt-24">
              <span className="absolute top-1.5 -left-[1.82rem] size-2.5 rounded-full border-2 border-card bg-brand-500" aria-hidden />
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <time dateTime={entry.date} className="font-medium text-muted-foreground">
                  {formatDay(entry.date)}
                </time>
                <span className={entry.audience === "developers" ? "rounded-full bg-[#211a35] px-2 py-0.5 font-medium text-white" : "rounded-full bg-brand-950 px-2 py-0.5 font-medium text-brand-300"}>{AUDIENCE_INFO[entry.audience].label}</span>
              </div>
              <h2 className="mt-1.5 font-display text-lg font-semibold text-strong">{entry.title}</h2>
              <p className="mt-1 text-[0.975rem] leading-relaxed text-muted-foreground">{entry.body}</p>
              {links.length ? (
                <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                  {links.map((link) => (
                    <li key={link.href}>
                      <Link href={link.to!} className="font-medium text-brand-300 underline underline-offset-4">
                        {link.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
