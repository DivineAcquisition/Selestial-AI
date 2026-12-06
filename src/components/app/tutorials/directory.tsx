"use client";

/**
 * Help & tutorials: the getting-started setup guides first, then every published migration tutorial, searchable
 * and filterable by system. Opening one
 * uses the same dialog as everywhere else. Unpublished tutorials are not listed; the platforms' own help
 * centers and migration help are offered beside the list instead.
 */
import { useQuery } from "convex/react";
import { useMemo, useState } from "react";

import { PageHeader } from "@/components/app/shell";
import { BookOpen, ExternalLink, LifeBuoy, PlayCircle, Search } from "@/components/icons";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../convex/_generated/api";
import { AUDIENCE_INFO, collectionById } from "../../../../convex/lib/docs/model";
import { PRODUCT_PAGES } from "../../../../convex/lib/docs/product";
import { PLATFORM_WORDS, TASK_WORDS, type Platform } from "../../../../convex/lib/tutorials/catalog";
import { audienceWords, isSetupGuide, lengthWords, supportHref, useTutorials } from "./host";
import { GettingStarted } from "./setup-help";
import { SegmentedControl } from "@/components/ui/selection";

const FILTERS: { id: Platform | "all"; label: string }[] = [
  { id: "all", label: "All" },
  { id: "jobber", label: "Jobber" },
  { id: "housecall_pro", label: "Housecall Pro" },
  { id: "bookingkoala", label: "BookingKoala" },
  { id: "spreadsheet", label: "Spreadsheets & Selestial" },
];

const HELP_CENTERS = [
  { label: "Jobber Help Center", url: "https://help.getjobber.com/" },
  { label: "Housecall Pro Help Center", url: "https://help.housecallpro.com/" },
  { label: "BookingKoala Help Center", url: "https://help.bookingkoala.com/" },
];

/** `embedded`: inside Help & Support's Setup guides tab, which has its own heading. */
export function TutorialDirectory({ embedded = false }: { embedded?: boolean } = {}) {
  const { published, open } = useTutorials();
  const [query, setQuery] = useState("");
  const [platform, setPlatform] = useState<Platform | "all">("all");
  const shown = useMemo(() => {
    const words = query.trim().toLowerCase();
    return (published ?? []).filter((tutorial) => {
      if (isSetupGuide(tutorial) || tutorial.library) return false;
      if (platform !== "all" && tutorial.platform !== platform) return false;
      if (!words) return true;
      return [tutorial.title, tutorial.purpose, TASK_WORDS[tutorial.task], PLATFORM_WORDS[tutorial.platform], ...tutorial.steps].join(" ").toLowerCase().includes(words);
    });
  }, [published, query, platform]);

  return (
    <div className="mx-auto grid w-full max-w-4xl gap-5">
      {embedded ? null : <PageHeader title="Help & tutorials" lead="Short videos for setting up Selestial, and for moving your records in from another system." />}
      <GettingStarted placement="help" />
      <HelpLibrary />
      <AgentGuides />
      <h2 className="mt-2 font-display text-lg font-semibold text-strong">Moving your records</h2>
      <div className="grid gap-3">
        <label className="relative block">
          <span className="sr-only">Search tutorials</span>
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search, for example “recurring” or “Jobber clients”" className="h-11 w-full rounded-xl border border-border bg-card pr-3 pl-9 text-sm text-strong placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-brand-500" />
        </label>
        <SegmentedControl label="System" hideLabel density="compact" value={platform} options={FILTERS.map((filter) => ({ id: filter.id, label: filter.label }))} onChange={setPlatform} />
      </div>

      {published === undefined ? (
        <Skeleton className="h-48 rounded-2xl" />
      ) : shown.length ? (
        <ul className="grid gap-2 sm:grid-cols-2" aria-label="Tutorials">
          {shown.map((tutorial) => (
            <li key={tutorial.id}>
              <button type="button" onClick={() => open(tutorial.id, "help")} className="flex h-full w-full items-start gap-3 rounded-2xl border border-border bg-card p-4 text-left hover:border-brand-500/40 focus-visible:outline-2 focus-visible:outline-brand-500">
                <PlayCircle className="mt-0.5 size-5 shrink-0 text-brand-300" aria-hidden />
                <span className="grid gap-1">
                  <span className="text-xs text-muted-foreground">
                    {tutorial.platform === "spreadsheet" ? "Selestial" : PLATFORM_WORDS[tutorial.platform]} · {TASK_WORDS[tutorial.task]}
                  </span>
                  <span className="font-medium text-strong">{tutorial.title}</span>
                  <span className="text-sm text-muted-foreground">{tutorial.purpose}</span>
                  <span className="text-xs text-muted-foreground">{tutorial.media ? `${lengthWords(tutorial.media.durationSeconds)} video` : "Written steps"}</span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="rounded-2xl border border-border bg-card p-4 text-sm text-muted-foreground" role="status">
          {(published ?? []).some((tutorial) => !isSetupGuide(tutorial) && !tutorial.library) ? "No tutorial matches that. Try another word, or choose All." : "Walkthroughs are being checked against each system and will appear here once verified. Until then, each system's own help center and migration help are below."}
        </p>
      )}

      <section className="grid gap-2 rounded-2xl border border-border bg-card p-4 text-sm" aria-labelledby="more-help">
        <h2 id="more-help" className="font-semibold text-strong">
          Other help
        </h2>
        <ul className="flex flex-wrap gap-x-5 gap-y-1.5">
          {HELP_CENTERS.map((center) => (
            <li key={center.url}>
              <a href={center.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-brand-300 underline-offset-4 hover:underline">
                {center.label}
                <ExternalLink className="size-3.5" aria-hidden />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            </li>
          ))}
          <li>
            <a href={supportHref(null, "help")} className="inline-flex items-center gap-1 font-medium text-strong underline-offset-4 hover:underline">
              <LifeBuoy className="size-3.5" aria-hidden />
              Get migration help
            </a>
          </li>
        </ul>
      </section>
    </div>
  );
}

/** Written guides to Selestial's own screens (convex/lib/tutorials/library.ts), each with who it's for and when it was last reviewed. */
function HelpLibrary() {
  const { published, open } = useTutorials();
  const guides = (published ?? []).filter((tutorial) => tutorial.library);
  if (!guides.length) return null;
  return (
    <section className="grid gap-3" aria-labelledby="help-library">
      <h2 id="help-library" className="mt-2 font-display text-lg font-semibold text-strong">
        Help guides
      </h2>
      <ul className="grid gap-2 sm:grid-cols-2">
        {guides.map((guide) => (
          <li key={guide.id}>
            <button type="button" onClick={() => open(guide.id, "help")} className="flex h-full w-full items-start gap-3 rounded-2xl border border-border bg-card p-4 text-left hover:border-brand-500/40 focus-visible:outline-2 focus-visible:outline-brand-500">
              <BookOpen className="mt-0.5 size-5 shrink-0 text-brand-300" aria-hidden />
              <span className="grid gap-1">
                <span className="text-xs text-muted-foreground">For {audienceWords(guide.library!.audience)}</span>
                <span className="font-medium text-strong">{guide.title}</span>
                <span className="text-sm text-muted-foreground">{guide.purpose}</span>
                <span className="text-xs text-muted-foreground">{guide.overdue ? "Written steps · due for review" : "Written steps"}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * The Using Selestial pages written for the documentation (agents, approvals, cleaner links, getting help), when
 * published: the same publication state the public docs read, so both always show the same approved pages. They
 * open in the documentation, in a new tab.
 */
function AgentGuides() {
  const publication = useQuery(api.docs.publication, {});
  const pages = useMemo(() => {
    if (!publication) return [];
    const states = new Map(publication.states.map((row) => [row.id, row.state]));
    return PRODUCT_PAGES.filter((page) => page.visibility === "public" && (states.get(page.id) ?? page.defaultState) === "published");
  }, [publication]);
  if (!pages.length) return null;
  return (
    <section className="grid gap-3" aria-labelledby="docs-guides">
      <div className="mt-2 flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="docs-guides" className="font-display text-lg font-semibold text-strong">
          Agents and everyday work
        </h2>
        <a href={AUDIENCE_INFO.product.path} target="_blank" rel="noopener" className="inline-flex items-center gap-1 text-sm font-medium text-brand-300 hover:underline">
          All documentation
          <ExternalLink className="size-3.5" aria-hidden />
        </a>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2">
        {pages.map((page) => (
          <li key={page.id}>
            <a href={`${AUDIENCE_INFO.product.path}/${page.slug}`} target="_blank" rel="noopener" className="flex h-full w-full items-start gap-3 rounded-2xl border border-border bg-card p-4 text-left hover:border-brand-500/40 focus-visible:outline-2 focus-visible:outline-brand-500">
              <BookOpen className="mt-0.5 size-5 shrink-0 text-brand-300" aria-hidden />
              <span className="grid gap-1">
                <span className="text-xs text-muted-foreground">{collectionById(page.collection)?.title}</span>
                <span className="font-medium text-strong">{page.title}</span>
                <span className="text-sm text-muted-foreground">{page.summary}</span>
                <span className="text-xs text-muted-foreground">Opens the documentation in a new tab</span>
              </span>
            </a>
          </li>
        ))}
      </ul>
    </section>
  );
}
