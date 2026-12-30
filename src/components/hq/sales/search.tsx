"use client";

/**
 * HQ › Sales › Search: how the public site looks to search engines and AI assistants
 * (docs/website/02-search-visibility.md).
 *
 *  - The crawler policy this deployment's robots.txt states, and what the live robots.txt told each crawler at the
 *    last audit.
 *  - The last audit: the sitemap, every address in it, and what each answered (status, noindex, title, description,
 *    canonical, structured data, text in the HTML).
 *  - Visits from search engines and AI assistants the web server could attribute, by source and section: a floor.
 *  - Paying companies whose first campaign touch names one of those sources (Growth finance only).
 *
 *  - AI recommendations: what assistants answered when one of us asked, recorded by hand (ai-recommendations.tsx).
 *
 * What it never shows, because nobody can see it from here: what an assistant says in other people's conversations,
 * rankings, or verified crawler visits. Every read and write is checked again on the server (convex/searchVisibility.ts,
 * convex/aiRecommendations.ts).
 */
import { useMutation, useQuery } from "convex/react";
import { useMemo, useState } from "react";

import { FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { EmptyState, FilterTabs, ListSkeleton, StatTile, formatWhen } from "@/components/staff/ui";
import { AiRecommendations } from "@/components/hq/sales/ai-recommendations";
import { FormVerification } from "@/components/hq/sales/form-verification";
import type { Crawler } from "@/lib/seo/crawlers";

import { api } from "../../../../convex/_generated/api";

export type CrawlerPolicy = {
  production: boolean;
  training: "allow" | "disallow";
  crawlers: (Crawler & { allowed: boolean })[];
};

type Overview = NonNullable<ReturnType<typeof useQuery<typeof api.searchVisibility.overview>>>;
type LatestAudit = NonNullable<Overview["latest"]>;

const PURPOSE_WORDS = { search: "Search index", user_fetch: "Fetch for a person", training: "Model training" } as const;

const SECTION_WORDS: Record<string, string> = {
  home: "Home",
  pricing: "Pricing",
  agents: "Agents",
  integrations: "Integrations",
  compare: "Compare",
  resources: "Free resources",
  book_a_call: "Book a call",
  docs: "Docs",
  founding: "Founding",
  partners: "Partners",
  trust: "Trust & legal",
  other: "Other",
};

const number = (value: number) => value.toLocaleString("en-US");

function change(current: number, previous: number) {
  if (!previous) return current ? "new in the last 30 days" : "none in either period";
  const percent = Math.round(((current - previous) / previous) * 100);
  return `${percent >= 0 ? "+" : ""}${percent}% on the 30 days before`;
}

function Limits() {
  return (
    <Panel flush title="What this page can and can’t see">
      <ul className="grid gap-1.5 p-4 text-sm text-muted-foreground sm:p-5">
        <li>
          <span className="font-medium text-strong">Visits</span> are page loads the web server could attribute to a search engine or AI assistant, from the referring address or a
          tagged link. Many assistants send no referrer, so these numbers are a floor. Nobody is identified.
        </li>
        <li>
          <span className="font-medium text-strong">Crawler visits</span> are not counted: anyone can claim a crawler’s name, and verifying one needs the operator’s published
          addresses at the firewall.
        </li>
        <li>
          <span className="font-medium text-strong">Citations and rankings</span> aren’t visible from here. What ChatGPT, Claude, Perplexity, Gemini or Copilot tell people
          about Selestial happens inside their conversations; AI recommendations above holds only the answers one of us asked for and wrote down. Google Search Console
          and Bing Webmaster Tools report search impressions.
        </li>
      </ul>
    </Panel>
  );
}

function Policy({ policy, latest }: { policy: CrawlerPolicy; latest: LatestAudit | null }) {
  const live = latest?.robots.find((entry) => entry.checks.length > 0) ?? null;
  const liveByToken = new Map((live?.checks ?? []).map((check) => [check.token, check]));
  return (
    <Panel
      title="Crawler policy"
      action={
        <Badge variant={policy.training === "allow" ? "warning" : "secondary"}>{policy.training === "allow" ? "Training crawlers allowed" : "Training crawlers kept out"}</Badge>
      }
      flush
    >
      <div className="grid gap-2 px-4 pt-3 text-xs text-muted-foreground">
        <p>
          Search and assistant crawlers may read every public page. No crawler may read the app, staff tools, sign-in, private links or the API, whatever its
          name. Training crawlers follow the <code>AI_TRAINING_CRAWLERS</code> setting, separately from search. robots.txt is a request, not a lock: private areas
          are protected by sign-in and signed links.
        </p>
        {!policy.production ? <p className="font-medium text-warning-foreground">This deployment isn’t production, so its robots.txt keeps every crawler out.</p> : null}
        {live ? (
          <p>
            Live check: {live.host} robots.txt at the audit of {formatWhen(latest!.requestedAt)}.
          </p>
        ) : (
          <p>Run an audit to check the live robots.txt.</p>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">Crawler</th>
              <th className="px-4 py-2 font-medium">Purpose</th>
              <th className="px-4 py-2 font-medium">Policy</th>
              <th className="px-4 py-2 font-medium">Live robots.txt</th>
            </tr>
          </thead>
          <tbody>
            {policy.crawlers.map((crawler) => {
              const check = liveByToken.get(crawler.token);
              const matches = check ? check.readsPublic === crawler.allowed && check.keptFromPrivate : null;
              return (
                <tr key={crawler.token} className="border-t border-border align-top">
                  <td className="px-4 py-2">
                    <span className="font-medium text-strong">{crawler.token}</span>
                    <span className="block text-xs text-muted-foreground">
                      {crawler.operator} · {crawler.use}
                      {crawler.followsRobots ? "" : ". The operator says robots.txt may not apply to these requests"}
                    </span>
                  </td>
                  <td className="px-4 py-2 text-muted-foreground">{PURPOSE_WORDS[crawler.purpose]}</td>
                  <td className="px-4 py-2">{crawler.allowed ? "Public pages" : "Nothing"}</td>
                  <td className="px-4 py-2">
                    {check ? (
                      <Badge variant={matches ? "success" : "error"}>
                        {check.readsPublic ? "Reads public" : "Public blocked"} · {check.keptFromPrivate ? "private excluded" : "private open"}
                      </Badge>
                    ) : (
                      <span className="text-xs text-muted-foreground">Not checked</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

type IssueGroup = "broken" | "noindex" | "metadata" | "canonical" | "structured" | "content";

const GROUP_WORDS: Record<IssueGroup, string> = {
  broken: "Broken or redirected",
  noindex: "Noindex in the sitemap",
  metadata: "Missing title or description",
  canonical: "Canonical conflicts",
  structured: "Structured data",
  content: "Heading or text",
};

function groupOf(issue: string): IssueGroup {
  if (/^(Redirects|Answers|Did not answer|Is )/.test(issue)) return "broken";
  if (/noindex/i.test(issue)) return "noindex";
  if (/title|description/i.test(issue)) return "metadata";
  if (/canonical/i.test(issue)) return "canonical";
  if (/structured data/i.test(issue)) return "structured";
  return "content";
}

function Audit({ latest }: { latest: LatestAudit }) {
  const [filter, setFilter] = useState<"issues" | "all">("issues");
  const groups = useMemo(() => {
    const counts: Record<IssueGroup, number> = { broken: 0, noindex: 0, metadata: 0, canonical: 0, structured: 0, content: 0 };
    for (const page of latest.pages) for (const group of new Set(page.issues.map(groupOf))) counts[group] += 1;
    return counts;
  }, [latest.pages]);
  const withStructuredData = latest.pages.filter((page) => page.structuredData > 0).length;
  const shown = filter === "issues" ? latest.pages.filter((page) => page.issues.length > 0) : latest.pages;
  return (
    <>
      <Panel title="Sitemap and llms.txt">
        <dl className="grid gap-3 p-4 text-sm sm:grid-cols-4">
          <div>
            <dt className="text-xs text-muted-foreground">sitemap.xml</dt>
            <dd className="font-medium text-strong">{latest.sitemap ? `Answered ${latest.sitemap.status}` : "Not read"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Addresses listed</dt>
            <dd className="font-medium text-strong">{latest.sitemap ? number(latest.sitemap.urls) : "—"}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Checked</dt>
            <dd className="font-medium text-strong">
              {number(latest.pages.length)}
              {latest.sitemap?.skipped ? <span className="text-xs font-normal text-muted-foreground"> ({number(latest.sitemap.skipped)} skipped: off-site or past the limit)</span> : null}
            </dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">llms.txt</dt>
            <dd className="font-medium text-strong">{latest.llms ? `Answered ${latest.llms.status}` : "Not read"}</dd>
          </div>
        </dl>
        <p className="px-4 pb-4 text-xs text-muted-foreground">
          llms.txt is a proposed convention some AI tools read. No search engine or assistant has said it affects ranking or citations.
        </p>
      </Panel>

      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        {(Object.keys(GROUP_WORDS) as IssueGroup[]).map((group) => (
          <StatTile key={group} label={GROUP_WORDS[group]} value={groups[group]} tone={groups[group] ? (group === "broken" || group === "noindex" ? "danger" : "warning") : "success"} hint="pages" />
        ))}
      </div>
      <p className="-mt-2 text-xs text-muted-foreground">
        {number(withStructuredData)} of {number(latest.pages.length)} pages carry structured data (JSON-LD). The audit checks that it parses; Google’s Rich Results Test
        checks eligibility.
      </p>

      {latest.duplicateTitles.length ? (
        <Panel flush title="Titles used by more than one page">
          <ul className="grid gap-2 p-4 text-sm sm:p-5">
            {latest.duplicateTitles.map((entry) => (
              <li key={entry.title}>
                <span className="font-medium text-strong">{entry.title}</span>
                <span className="block break-all text-xs text-muted-foreground">{entry.urls.join(" · ")}</span>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <Panel
        title="Pages"
        action={<FilterTabs label="Pages" value={filter} onChange={setFilter} options={[{ value: "issues", label: "With issues" }, { value: "all", label: "All" }]} />}
        flush
      >
        {shown.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">No issues on any page the audit checked.</p>
        ) : (
          <ul className="divide-y divide-border">
            {shown.map((page) => (
              <li key={page.url} className="grid gap-1 px-4 py-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <a href={page.url} target="_blank" rel="noreferrer" className="break-all font-medium text-strong hover:underline">
                    {page.url}
                  </a>
                  <Badge variant={page.status === 200 ? "outline" : "error"}>{page.status || "No answer"}</Badge>
                  {page.noindex ? <Badge variant="error">noindex</Badge> : null}
                  {page.structuredData ? <Badge variant="info">JSON-LD ×{page.structuredData}</Badge> : null}
                </div>
                {page.title ? <p className="text-xs text-muted-foreground">{page.title}</p> : null}
                {page.issues.length ? (
                  <ul className="list-disc pl-5 text-xs text-warning-foreground">
                    {page.issues.map((issue) => (
                      <li key={issue}>{issue}</li>
                    ))}
                  </ul>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </>
  );
}

function Referrals({ data }: { data: Overview }) {
  const ai = data.sources.filter((row) => row.kind === "ai_assistant");
  const search = data.sources.filter((row) => row.kind === "search_engine");
  const total = (rows: typeof ai, key: "current" | "previous") => rows.reduce((sum, row) => sum + row[key], 0);
  const table = (title: string, rows: typeof ai) => (
    <Panel title={title} flush>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[520px] text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">Source</th>
              <th className="px-4 py-2 text-right font-medium">Last 30 days</th>
              <th className="px-4 py-2 text-right font-medium">30 days before</th>
              <th className="px-4 py-2 font-medium">Landed on</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const landings = Object.entries(row.landings).sort((a, b) => b[1] - a[1]);
              return (
                <tr key={row.source} className="border-t border-border align-top">
                  <td className="px-4 py-2 font-medium text-strong">{row.label}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{number(row.current)}</td>
                  <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">{number(row.previous)}</td>
                  <td className="px-4 py-2 text-xs text-muted-foreground">{landings.length ? landings.map(([section, count]) => `${SECTION_WORDS[section] ?? section} ${number(count)}`).join(" · ") : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </Panel>
  );
  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2">
        <StatTile label="Visits from AI assistants, 30 days" value={number(total(ai, "current"))} hint={`At least. ${change(total(ai, "current"), total(ai, "previous"))}`} tone="brand" />
        <StatTile label="Visits from search engines, 30 days" value={number(total(search, "current"))} hint={`At least. ${change(total(search, "current"), total(search, "previous"))}`} tone="info" />
      </div>
      {table("AI assistants", ai)}
      {table("Search engines", search)}
      {data.conversions ? (
        <Panel flush title="Paying companies, last 90 days">
          <div className="grid gap-2 p-4 text-sm sm:p-5">
            <p className="text-xs text-muted-foreground">
              Companies whose first payment came from a first campaign touch tagged with one of these sources (for example ChatGPT’s utm_source=chatgpt.com links).
              Untagged visits can’t be followed to a payment, so this is a floor too.
            </p>
            {data.conversions.length ? (
              <ul className="grid gap-1">
                {data.conversions.map((row) => (
                  <li key={row.source} className="flex justify-between gap-3">
                    <span className="text-strong">{row.label}</span>
                    <span className="tabular-nums">{number(row.companies)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-muted-foreground">None attributed yet.</p>
            )}
          </div>
        </Panel>
      ) : null}
    </>
  );
}

export function GrowthSearch({ policy, origin }: { policy: CrawlerPolicy; origin: string }) {
  const data = useQuery(api.searchVisibility.overview, {});
  const request = useMutation(api.searchVisibility.requestAudit);
  const { run, busy, error } = useRun();
  const running = data?.audits.some((audit) => audit.state === "running") ?? false;
  const lastDone = data?.latest ?? null;
  const lastFailed = data?.audits[0]?.state === "failed" ? data.audits[0] : null;
  return (
    <div className="grid gap-5">
      <PageHeader
        title="Search"
        lead="How the public site reads to search engines and AI assistants, and the visits they send."
        actions={
          data?.can.audit && origin ? (
            <div className="flex items-center gap-2">
              <FormError message={error} />
              <Button size="sm" disabled={busy || running} onClick={() => void run(() => request({ origin }))}>
                {running ? "Audit running…" : "Run an audit"}
              </Button>
            </div>
          ) : null
        }
      />
      {data === undefined ? (
        <ListSkeleton rows={3} />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <StatTile label="Last successful audit" value={lastDone ? formatWhen(lastDone.finishedAt ?? lastDone.requestedAt) : "Never"} hint={lastDone ? lastDone.origin : "Run one to check the live site"} />
            <StatTile label="Pages checked" value={lastDone ? number(lastDone.pages.length) : "—"} hint="Listed in the sitemap" />
            <StatTile
              label="Pages with issues"
              value={lastDone ? number(lastDone.pagesWithIssues) : "—"}
              hint={lastDone ? `${number(lastDone.broken)} not answering 200` : undefined}
              tone={lastDone ? (lastDone.broken ? "danger" : lastDone.pagesWithIssues ? "warning" : "success") : "neutral"}
            />
          </div>
          {lastFailed ? (
            <p role="status" className="rounded-xl border border-destructive/40 bg-destructive/8 px-4 py-2 text-sm text-strong">
              The audit of {formatWhen(lastFailed.requestedAt)} stopped: {lastFailed.error ?? "no reason recorded"}.
            </p>
          ) : null}
          <AiRecommendations />
          <FormVerification />
          <Limits />
          <Policy policy={policy} latest={lastDone} />
          <Referrals data={data} />
          {lastDone ? <Audit latest={lastDone} /> : <EmptyState title="No audit yet" body="An audit reads robots.txt, the sitemap and every page in it, as a crawler would." />}
          {data.audits.length ? (
            <Panel flush title="Recent audits">
              <ul className="grid gap-1 p-4 text-sm sm:p-5">
                {data.audits.map((audit) => (
                  <li key={audit.id} className="flex flex-wrap justify-between gap-2">
                    <span className="text-strong">{formatWhen(audit.requestedAt)}</span>
                    <span className="text-muted-foreground">
                      {audit.state === "running" ? "Running" : audit.state === "failed" ? `Stopped: ${audit.error ?? "no reason"}` : `${number(audit.pages)} pages · ${number(audit.pagesWithIssues)} with issues`}
                    </span>
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}
        </>
      )}
    </div>
  );
}
