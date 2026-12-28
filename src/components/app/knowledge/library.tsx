"use client";

import Link from "next/link";
import { useState } from "react";
import { useMutation, useQuery } from "convex/react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { EntryListRow, Notice } from "@/components/app/knowledge/shared";
import { Button } from "@/components/ui/button";
import { buttonVariants } from "@/components/ui/button-variants";
import { SegmentedControl } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { KNOWLEDGE_ROOT, STATE_FILTERS, teachPath, type StateFilter } from "@/lib/app/knowledge";
import { EmptyState } from "@/components/app/agentic";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

/** All knowledge: collections down the side, entries this person may read, filtered by state and words. */
export function KnowledgeLibrary() {
  const { companyId } = useCompany();
  const frame = useQuery(api.knowledgeBase.workspace, { companyId });
  const [collectionId, setCollectionId] = useState<string | null>(null);
  const [state, setState] = useState<StateFilter>("all");
  const [search, setSearch] = useState("");
  const rows = useQuery(api.knowledgeBase.library, frame?.started ? { companyId, collectionId: collectionId ?? undefined, state, search: search.trim() || undefined } : "skip");
  const start = useMutation(api.knowledgeBase.start);
  const { busy, error, run } = useRun();

  if (!frame) return <Skeleton className="h-72 rounded-2xl" />;
  if (!frame.started)
    return (
      <EmptyState art="knowledge" title="Start your company's knowledge" action={
                  <div className="grid justify-items-center gap-2">
                    <Button size="sm" disabled={busy} onClick={() => run(() => start({ companyId }))}>
                      Set up Company knowledge
                    </Button>
                    <FormError message={error} />
                  </div>
                } detail="Selestial makes seven starting collections (services, policies, procedures, client care, team, sales and brand) and moves in anything you already confirmed for Chat. Nothing is approved for you." />
    );

  const chosen = frame.collections.find((c) => c.id === collectionId) ?? null;
  return (
    <div className="grid gap-5 lg:grid-cols-[15rem_minmax(0,1fr)]">
      <aside className="grid content-start gap-3" aria-label="Collections">
        <nav className="rounded-2xl border border-border bg-card p-2">
          <ul className="grid gap-0.5">
            <li>
              <CollectionButton active={collectionId === null} onClick={() => setCollectionId(null)} label="All knowledge" count={frame.total} />
            </li>
            {frame.collections.map((c) => (
              <li key={c.id}>
                <CollectionButton active={collectionId === c.id} onClick={() => setCollectionId(c.id)} label={c.name} count={c.count} />
              </li>
            ))}
          </ul>
        </nav>
        {frame.canApprove ? <Collections key={chosen?.id ?? "none"} chosen={chosen} first={frame.collections[0]?.id === chosen?.id} last={frame.collections.at(-1)?.id === chosen?.id} /> : null}
      </aside>

      <div className="grid content-start gap-4">
        <ul className="grid grid-cols-2 gap-3 md:grid-cols-3" aria-label="At a glance">
          <Stat value={frame.approved} label="Approved" hint="What Chat and agents may use" />
          <Stat value={frame.needsReview} label="Needs review" hint={frame.blocking ? `${frame.blocking} stopping agent work` : "Waiting for a decision"} href={`${KNOWLEDGE_ROOT}/review`} highlight={frame.needsReview > 0} />
          <Stat value={frame.total - frame.approved} label="Not in use yet" hint="Drafts, reviews and paused entries" />
        </ul>

        <div className="flex flex-wrap items-end justify-between gap-3">
          <SegmentedControl label="Show" hideLabel value={state} onChange={setState} options={STATE_FILTERS.map((f) => ({ id: f.id, label: f.label }))} density="compact" />
          <label className="w-full sm:w-72">
            <span className="sr-only">Search knowledge</span>
            <TextInput type="search" placeholder="Search titles and approved words" value={search} onChange={(e) => setSearch(e.target.value)} />
          </label>
        </div>

        {chosen?.description ? <p className="text-sm text-muted-foreground">{chosen.description}</p> : null}

        {rows === undefined ? (
          <Skeleton className="h-60 rounded-2xl" />
        ) : rows.length === 0 ? (
          <EmptyState title={search ? "Nothing matches" : state === "all" ? "Nothing here yet" : "Nothing in this view"} action={
                                    search || state !== "all" ? undefined : (
                                      <Link href={teachPath()} className={buttonVariants({ variant: "primary", size: "sm" })}>
                                        Teach Selestial
                                      </Link>
                                    )
                                  } detail={search ? "Drafts are found by their title; approved entries by their words too." : "Write it, upload a document, connect Google Drive or start from a template. Each entry is a draft until an Owner or Manager approves it."} />
        ) : (
          <section className="rounded-2xl border border-border bg-card">
            <ul className="divide-y divide-border">
              {rows.map((row) => (
                <EntryListRow key={row.id} row={row} showCollection={collectionId === null} />
              ))}
            </ul>
            {rows.length >= 300 ? <Notice className="m-3">Showing the first 300. Search or choose a collection to see the rest.</Notice> : null}
          </section>
        )}
      </div>
    </div>
  );
}

function CollectionButton({ active, onClick, label, count }: { active: boolean; onClick: () => void; label: string; count: number }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn("flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-sm transition-colors", active ? "bg-brand-950 font-semibold text-brand-300" : "text-strong hover:bg-muted/60")}
    >
      <span className="truncate">{label}</span>
      <span className="text-xs tabular-nums text-muted-foreground">{count}</span>
    </button>
  );
}

function Stat({ value, label, hint, href, highlight }: { value: number; label: string; hint: string; href?: string; highlight?: boolean }) {
  const body = (
    <>
      <span className="block text-2xl font-semibold tabular-nums text-strong">{value}</span>
      <span className="mt-0.5 block text-sm font-medium text-strong">{label}</span>
      <span className="mt-0.5 block text-xs text-muted-foreground">{hint}</span>
    </>
  );
  const style = cn("block h-full rounded-2xl border bg-card px-4 py-3.5", highlight ? "border-brand-500/30" : "border-border");
  return <li>{href ? <Link href={href} className={cn(style, "transition-all hover:-translate-y-px hover:shadow-sm")}>{body}</Link> : <div className={style}>{body}</div>}</li>;
}

/** Owners and Managers add, rename, reorder and archive collections. A collection with entries in it is not archived. */
function Collections({ chosen, first, last }: { chosen: { id: string; name: string; description: string; count: number } | null; first: boolean; last: boolean }) {
  const { companyId } = useCompany();
  const create = useMutation(api.knowledgeBase.createCollection);
  const update = useMutation(api.knowledgeBase.updateCollection);
  const [name, setName] = useState(chosen?.name ?? "");
  const [description, setDescription] = useState(chosen?.description ?? "");
  const [adding, setAdding] = useState("");
  const { busy, error, run } = useRun();
  const id = chosen?.id as Id<"knowledgeCollections"> | undefined;
  return (
    <details className="rounded-2xl border border-border bg-card px-3 py-2 text-sm">
      <summary className="cursor-pointer py-1 font-medium text-strong">Manage collections</summary>
      <div className="mt-2 grid gap-3">
        {chosen && id ? (
          <form
            className="grid gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              void run(() => update({ companyId, collectionId: id, name, description }));
            }}
          >
            <Field label="Name">
              <TextInput value={name} onChange={(e) => setName(e.target.value)} maxLength={60} />
            </Field>
            <Field label="What belongs here">
              <TextInput value={description} onChange={(e) => setDescription(e.target.value)} maxLength={300} />
            </Field>
            <div className="flex flex-wrap gap-1.5">
              <Button type="submit" size="sm" variant="secondary" disabled={busy}>
                Save
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={busy || first} onClick={() => run(() => update({ companyId, collectionId: id, move: "up" }))}>
                Move up
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={busy || last} onClick={() => run(() => update({ companyId, collectionId: id, move: "down" }))}>
                Move down
              </Button>
              <Button type="button" size="sm" variant="ghost" disabled={busy || chosen.count > 0} title={chosen.count > 0 ? "Move or archive its entries first." : undefined} onClick={() => run(() => update({ companyId, collectionId: id, archived: true }))}>
                Archive
              </Button>
            </div>
          </form>
        ) : (
          <p className="text-xs text-muted-foreground">Choose a collection to rename, reorder or archive it.</p>
        )}
        <form
          className="grid gap-2 border-t border-border pt-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await create({ companyId, name: adding });
              setAdding("");
            });
          }}
        >
          <Field label="New collection">
            <TextInput value={adding} onChange={(e) => setAdding(e.target.value)} maxLength={60} placeholder="Commercial accounts" />
          </Field>
          <Button type="submit" size="sm" variant="secondary" disabled={busy || !adding.trim()}>
            Add collection
          </Button>
        </form>
        <FormError message={error} />
      </div>
    </details>
  );
}
