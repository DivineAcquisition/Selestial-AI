"use client";

/** Shown when the publication state can't be read: the docs never guess which pages are published. */
export default function DocsError({ retry }: { error: unknown; retry: () => void }) {
  return (
    <div className="mx-auto max-w-xl px-4 py-16 text-center sm:px-8">
      <h1 className="font-display text-2xl font-semibold text-strong">The documentation is unavailable right now</h1>
      <p className="mt-2 text-muted-foreground">We couldn’t confirm which guides are published, so none are shown. Try again in a minute.</p>
      <div className="mt-5 flex flex-wrap justify-center gap-3">
        <button type="button" onClick={() => retry()} className="inline-flex h-9 items-center rounded-lg bg-brand-500 px-3.5 text-sm font-medium text-white hover:bg-brand-300 focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:ring-offset-2 focus-visible:outline-none">
          Try again
        </button>
        <a href="/app/help" className="inline-flex h-9 items-center rounded-lg border border-border bg-card px-3.5 text-sm font-medium text-strong focus-visible:ring-2 focus-visible:ring-brand-500 focus-visible:outline-none">
          Help & Support (signed in)
        </a>
      </div>
    </div>
  );
}
