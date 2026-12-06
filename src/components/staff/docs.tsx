"use client";

/**
 * Documentation, for Selestial staff (docs/docs-hub/00-architecture.md): every page with its publication state,
 * when it was checked and how readers used it in the last 30 days; the feature coverage register; and searches
 * that found nothing. Pages written for the docs are published, withdrawn or retired here. Help and setup guides
 * keep their own review rules and are changed in the Tutorials console.
 *
 * Withdrawing or retiring a page removes it from the public docs, their search, the Markdown copies, llms.txt,
 * the sitemap, in-app Help & Support and the support assistant together, within a minute.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { messageOf } from "@/components/app/form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../convex/_generated/api";
import { pagePath } from "../../../convex/lib/docs/catalog";
import { AUDIENCE_INFO, collectionById, type DocAudience } from "../../../convex/lib/docs/model";
import { STATE_WORDS, type State } from "../../../convex/lib/tutorials/catalog";

type Overview = NonNullable<ReturnType<typeof useQuery<typeof api.docs.staffOverview>>>;
type PageRow = Overview["pages"][number];

const STATE_BADGE: Record<State, "outline" | "info" | "success" | "warning" | "secondary"> = {
  draft: "outline",
  ready_for_review: "info",
  published: "success",
  needs_update: "warning",
  retired: "secondary",
};

export function DocsAdmin() {
  const overview = useQuery(api.docs.staffOverview, {});
  const me = useQuery(api.staff.me, {});
  const canEdit = me?.capabilities.includes("guides.edit") ?? false;
  if (overview === undefined) return <Skeleton className="h-96 rounded-2xl" />;
  const gaps = overview.coverage.filter((row) => !row.guide);
  return (
    <div className="grid gap-10">
      <section className="grid gap-4" aria-labelledby="docs-heading">
        <div>
          <h1 id="docs-heading" className="font-heading text-xl text-strong">
            Documentation
          </h1>
          <p className="max-w-3xl text-sm text-muted-foreground">
            The public guides at {AUDIENCE_INFO.product.path} and {AUDIENCE_INFO.developers.path}. A page is shown only while it is published. Withdrawing or retiring one takes it out of the docs, their search, the Markdown copies, llms.txt, Help &amp; Support and the support assistant together, within a minute. Words change through a release; each page says which release it was checked against.
          </p>
        </div>
        {(["product", "developers"] as DocAudience[]).map((audience) => (
          <PageTable key={audience} audience={audience} rows={overview.pages.filter((row) => row.audience === audience)} canEdit={canEdit} />
        ))}
      </section>

      <section className="grid gap-3" aria-labelledby="coverage-heading">
        <div>
          <h2 id="coverage-heading" className="font-heading text-lg text-strong">
            Feature coverage
          </h2>
          <p className="text-sm text-muted-foreground">
            {overview.coverage.length - gaps.length} of {overview.coverage.length} shipped features have a guide. Gaps are listed so they get written, never filled with empty pages.
          </p>
        </div>
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full min-w-[860px] text-left text-sm">
            <thead className="bg-background text-xs text-muted-foreground">
              <tr>
                {["Feature", "Guide", "Visual", "Route", "Availability", "Checked", "Owner"].map((head) => (
                  <th key={head} scope="col" className="px-3 py-2 font-medium">
                    {head}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {overview.coverage.map((row) => (
                <tr key={row.feature} className="border-t border-border align-top">
                  <td className="px-3 py-2 font-medium text-strong">{row.name}</td>
                  <td className="px-3 py-2">{row.guide ? <code className="text-xs">{row.guide}</code> : <Badge variant="warning">No guide yet</Badge>}</td>
                  <td className="px-3 py-2 text-muted-foreground">{row.visual ?? "None"}</td>
                  <td className="px-3 py-2">
                    <code className="text-xs">{row.route}</code>
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">{row.availability === "available" ? "Available" : "Limited"}</td>
                  <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">
                    {row.verifiedOn} · {row.verifiedAgainst}
                  </td>
                  <td className="px-3 py-2 text-muted-foreground">{row.owner}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="grid gap-3" aria-labelledby="searches-heading">
        <div>
          <h2 id="searches-heading" className="font-heading text-lg text-strong">
            Searches that found nothing (30 days)
          </h2>
          <p className="text-sm text-muted-foreground">Letters only: numbers, addresses and anything that looks like a key are removed before a search is counted.</p>
        </div>
        {overview.noResults.length ? (
          <ul className="flex flex-wrap gap-2">
            {overview.noResults.map((row) => (
              <li key={row.words} className="rounded-full border border-border bg-card px-3 py-1 text-sm text-strong">
                {row.words} <span className="text-muted-foreground">× {row.times}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">None counted.</p>
        )}
      </section>
    </div>
  );
}

function PageTable({ audience, rows, canEdit }: { audience: DocAudience; rows: PageRow[]; canEdit: boolean }) {
  return (
    <div className="grid gap-2">
      <h2 className="text-sm font-semibold text-strong">{AUDIENCE_INFO[audience].label}</h2>
      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full min-w-[900px] text-left text-sm">
          <thead className="bg-background text-xs text-muted-foreground">
            <tr>
              {["Page", "State", "Checked", "Helpful", "Walkthrough", "Opened app", "Asked for help", ""].map((head, i) => (
                <th key={i} scope="col" className="px-3 py-2 font-medium">
                  {head}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Row key={row.id} row={row} canEdit={canEdit} />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Row({ row, canEdit }: { row: PageRow; canEdit: boolean }) {
  const setState = useMutation(api.docs.setState);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const change = (state: State) => {
    setBusy(true);
    setError(null);
    setState({ id: row.id, state })
      .catch((caught) => setError(messageOf(caught)))
      .finally(() => setBusy(false));
  };
  const path = pagePath({ audience: row.audience, slug: row.slug });
  return (
    <tr className="border-t border-border align-top">
      <td className="px-3 py-2">
        <span className="block font-medium text-strong">{row.title}</span>
        <span className="block text-xs text-muted-foreground">
          {collectionById(row.collection)?.title} · <code>{path}</code>
        </span>
        {error ? <span className="mt-1 block text-xs text-destructive">{error}</span> : null}
      </td>
      <td className="px-3 py-2">
        <Badge variant={STATE_BADGE[row.state]}>{STATE_WORDS[row.state]}</Badge>
      </td>
      <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">
        {row.verifiedOn}
        {row.reviewDue ? <span className="block text-xs text-amber-800">Due for review</span> : null}
      </td>
      <td className="px-3 py-2 text-muted-foreground">
        {row.helpful} yes · {row.notHelpful} no
      </td>
      <td className="px-3 py-2 text-muted-foreground">{row.walkthroughs.started ? `${row.walkthroughs.completed} of ${row.walkthroughs.started} finished` : "None"}</td>
      <td className="px-3 py-2 text-muted-foreground">{row.openInApp}</td>
      <td className="px-3 py-2 text-muted-foreground">{row.helpFromGuide}</td>
      <td className="px-3 py-2">
        {row.managedIn === "tutorials" ? (
          <Link href="/staff/tutorials" className="text-xs font-medium text-brand-300 underline underline-offset-4">
            Tutorials console
          </Link>
        ) : canEdit ? (
          <div className="flex flex-wrap gap-1.5">
            {row.state !== "published" && row.state !== "retired" ? (
              <Button size="sm" variant="primary" disabled={busy || row.reviewDue} onClick={() => change("published")}>
                Publish
              </Button>
            ) : null}
            {row.state === "published" ? (
              <Button size="sm" variant="secondary" disabled={busy} onClick={() => change("needs_update")}>
                Withdraw
              </Button>
            ) : null}
            {row.state !== "retired" ? (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => change("retired")}>
                Retire
              </Button>
            ) : (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => change("draft")}>
                Restore as draft
              </Button>
            )}
          </div>
        ) : null}
      </td>
    </tr>
  );
}
