"use client";

import { useMemo, useState } from "react";

import { BookOpen, MessageCircleQuestion, PlayCircle, Search } from "@/components/icons";
import { Button } from "@/components/ui/button";

import { PLATFORM_WORDS, TASK_WORDS } from "../../../../convex/lib/tutorials/catalog";
import { useOptionalTutorials } from "../tutorials/host";

/**
 * Get answers. Today this searches Selestial's published guides and hands anything they don't cover to a
 * person on our team. It doesn't pretend to be an assistant: nothing here is generated.
 */
export function GetAnswers({ onAskTeam, onGuides, compact = false }: { onAskTeam: (question: string) => void; onGuides?: () => void; compact?: boolean }) {
  const tutorials = useOptionalTutorials();
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase();
  const published = tutorials?.published;
  const library = useMemo(() => (published ?? []).filter((tutorial) => tutorial.library), [published]);
  const matches = useMemo(() => {
    if (!words || !published) return [];
    const terms = words.split(/\s+/).filter((term) => term.length > 1);
    return published
      .map((tutorial) => {
        const problems = (tutorial.errors ?? []).flatMap((row) => [row.problem, row.fix]);
        const haystack = [tutorial.title, tutorial.purpose, TASK_WORDS[tutorial.task], PLATFORM_WORDS[tutorial.platform], ...tutorial.steps, ...problems].join(" ").toLowerCase();
        const hits = terms.reduce((sum, term) => sum + (haystack.includes(term) ? (tutorial.title.toLowerCase().includes(term) ? 3 : 1) : 0), 0);
        // Help guides answer questions about Selestial itself, so they come first when the match is as good.
        const score = hits > 0 && tutorial.library ? hits + 0.5 : hits;
        return { tutorial, score };
      })
      .filter((row) => row.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, compact ? 4 : 8)
      .map((row) => row.tutorial);
  }, [words, published, compact]);

  return (
    <div className="grid gap-4">
      <form
        role="search"
        onSubmit={(event) => {
          event.preventDefault();
        }}
      >
        <label className="relative block">
          <span className="sr-only">Search Selestial&rsquo;s guides</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="What do you need help with?"
            className="h-11 w-full rounded-xl border border-border bg-card pr-3 pl-9 text-sm text-strong placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-brand-500"
          />
        </label>
      </form>

      <div aria-live="polite" className="grid gap-2">
        {words && tutorials?.published === undefined && tutorials ? <p className="text-sm text-muted-foreground">Loading guides…</p> : null}
        {words && matches.length ? (
          <>
            <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Guides that may help</h3>
            <ul className="grid gap-1.5">
              {matches.map((tutorial) => (
                <li key={tutorial.id}>
                  <button type="button" onClick={() => tutorials?.open(tutorial.id, "help")} className="flex w-full items-start gap-2.5 rounded-xl border border-border bg-card p-3 text-left hover:border-brand-500/40 focus-visible:outline-2 focus-visible:outline-brand-500">
                    {tutorial.media ? <PlayCircle className="mt-0.5 size-4 shrink-0 text-brand-300" aria-hidden /> : <BookOpen className="mt-0.5 size-4 shrink-0 text-brand-300" aria-hidden />}
                    <span className="grid gap-0.5">
                      <span className="text-sm font-medium text-strong">{tutorial.title}</span>
                      <span className="line-clamp-2 text-xs text-muted-foreground">{tutorial.purpose}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
        {words && tutorials?.published && matches.length === 0 ? <p className="text-sm text-muted-foreground">No guide covers that yet. Our team can answer it.</p> : null}
        {!words && library.length ? (
          <>
            <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">Common questions</h3>
            <ul className="grid gap-1">
              {library.slice(0, compact ? 6 : 11).map((tutorial) => (
                <li key={tutorial.id}>
                  <button type="button" onClick={() => tutorials?.open(tutorial.id, "help")} className="inline-flex min-h-8 items-center gap-2 rounded-md text-left text-sm font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
                    <BookOpen className="size-4 shrink-0" aria-hidden />
                    {tutorial.title}
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : null}
      </div>

      <section className="grid gap-2 rounded-2xl border border-brand-500/25 bg-brand-500/[0.05] p-4" aria-labelledby="help-ask-team">
        <h3 id="help-ask-team" className="flex items-center gap-2 text-sm font-semibold text-strong">
          <MessageCircleQuestion className="size-4 text-brand-300" aria-hidden />
          Talk to our team
        </h3>
        <p className="text-sm text-muted-foreground">A person at Selestial reads every question and answers it here.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="primary" size="sm" onClick={() => onAskTeam(query.trim())}>
            Ask our team
          </Button>
          {onGuides ? (
            <Button type="button" variant="outline" size="sm" onClick={onGuides}>
              Browse setup guides
            </Button>
          ) : null}
        </div>
      </section>
    </div>
  );
}
