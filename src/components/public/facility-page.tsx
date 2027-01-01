"use client";

/**
 * A client contact's own page for the sites they were given: visits, reports, agreements, invoices and requests, under the
 * cleaning company's name. Opened by a private link, with no sign-in. Opening it changes nothing; a request is one button.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { Action, Card, linkKey, Loading, Notice, Page, Problem, problemWords, TextBox, useDraft } from "@/components/cleaner/shell";
import { Checkbox, ChoiceChips, Select } from "@/components/ui/selection";
import { phoneWords } from "@/lib/app/client-words";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

type View = NonNullable<FunctionReturnType<typeof api.commercialPortalPublic.view>>;
type Open = Extract<View, { state: "open" }>;
type Visit = NonNullable<Open["schedule"]>[number]["upcoming"][number];
const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
const visitWords = (at: number, timeZone: string) => new Date(at).toLocaleString("en-US", { timeZone, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
const date = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
const month = (key: string) => new Date(`${key}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
const newKey = () => `ask-${crypto.randomUUID()}`;

function Brand({ brand }: { brand: View["brand"] }) {
  return (
    <div className="flex items-center gap-3">
      {brand.logoUrl ? (
        // The company's own uploaded logo, from its private file address.
        // eslint-disable-next-line @next/next/no-img-element
        <img src={brand.logoUrl} alt="" className="size-12 rounded-xl border border-border bg-white object-contain p-1" />
      ) : null}
      <span className="min-w-0 flex-1">
        <span className="block text-base font-semibold" data-testid="company">
          {brand.name}
        </span>
        <span aria-hidden className="mt-1 block h-1 w-16 rounded-full" style={{ backgroundColor: brand.color }} />
      </span>
    </div>
  );
}

function Reach({ brand }: { brand: View["brand"] }) {
  if (!brand.phone && !brand.email) return null;
  return (
    <p className="text-sm text-muted-foreground">
      Need {brand.name} now?{" "}
      {brand.phone ? (
        <a className="font-medium text-foreground underline underline-offset-4" href={`tel:${brand.phone}`}>
          {phoneWords(brand.phone)}
        </a>
      ) : null}
      {brand.phone && brand.email ? " or " : null}
      {brand.email ? (
        <a className="font-medium break-all text-foreground underline underline-offset-4" href={`mailto:${brand.email}`}>
          {brand.email}
        </a>
      ) : null}
    </p>
  );
}

const KINDS = [
  { value: "request", label: "A question or request" },
  { value: "issue", label: "Something wasn't right" },
  { value: "extra", label: "Extra work" },
] as const;
type Kind = (typeof KINDS)[number]["value"];
const PROMPT: Record<Kind, string> = { request: "What do you need?", issue: "What wasn't right, and where?", extra: "What would you like done?" };

function Ask({ token, siteId, visits, timezone, company }: { token: string; siteId: Id<"properties">; visits: Visit[]; timezone: string; company: string }) {
  const ask = useMutation(api.commercialPortalPublic.ask);
  const [words, setWords, clear] = useDraft(`facility.${linkKey(token)}`);
  const [kind, setKind] = useState<Kind>("request");
  const [visit, setVisit] = useState("");
  const [urgent, setUrgent] = useState(false);
  const [key, setKey] = useState(newKey);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  async function send() {
    setBusy(true);
    setProblem(null);
    try {
      const result = await ask({ token, siteId, kind, words, ...(kind === "issue" && visit ? { visitId: visit as Id<"jobs"> } : {}), urgent, key });
      if (result.ok) {
        clear();
        setUrgent(false);
        setVisit("");
        setKey(newKey());
        setSent(true);
      } else setProblem(result.why);
    } catch (caught) {
      setProblem(problemWords(caught));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Card title={`Ask ${company}`}>
      <ChoiceChips aria-label="What it is about" options={KINDS} value={[kind]} onValueChange={(next) => (setSent(false), setKind(next.find((value) => value !== kind) ?? kind))} />
      <TextBox label={PROMPT[kind]} value={words} onChange={(value) => (setSent(false), setWords(value))} />
      {kind === "issue" && visits.length ? (
        <div className="grid gap-1 text-sm">
          <span className="font-medium">Which visit (optional)</span>
          <Select aria-label="Which visit (optional)" value={visit} onValueChange={(next) => setVisit(next ?? "")} placeholder="Not about one visit" emptyLabel="Not about one visit" options={visits.map((row) => ({ value: row.id as string, label: visitWords(row.startsAt, timezone) }))} />
        </div>
      ) : null}
      <label className="flex min-h-10 items-center gap-2 text-sm">
        <Checkbox checked={urgent} onCheckedChange={setUrgent} /> This is urgent
      </label>
      <p className="text-xs text-muted-foreground">
        Please leave out door and alarm codes.{kind === "extra" ? ` ${company} will send you a price first. Asking doesn't order it.` : ""}
      </p>
      <Problem message={problem} />
      <Action busy={busy} disabled={words.trim().length < 5} onPress={() => void send()}>
        Send to {company}
      </Action>
      {sent ? (
        <Notice tone="good" title="Sent">
          {company} has it. You can follow it below.
        </Notice>
      ) : null}
    </Card>
  );
}

function Portal({ token, view }: { token: string; view: Open }) {
  const [chosen, setChosen] = useState<string>(view.sites[0]!.id);
  const site = view.sites.find((row) => row.id === chosen) ?? view.sites[0]!;
  const plan = view.schedule?.find((row) => row.siteId === site.id) ?? null;
  const asked = view.requests?.filter((row) => row.siteId === site.id) ?? [];
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-4xl flex-col gap-5 px-4 pt-6 pb-16">
      <header className="grid gap-4">
        <Brand brand={view.brand} />
        <div>
          <h1 className="text-xl font-semibold tracking-tight">{view.client}</h1>
          <p className="text-sm text-muted-foreground">Private page for {view.person}. Please don&apos;t share the link.</p>
        </div>
        {view.sites.length > 1 ? (
          <div className="grid gap-1 text-sm sm:max-w-sm">
            <span className="font-medium">Site</span>
            <Select aria-label="Site" value={site.id as string} onValueChange={(next) => setChosen(next || site.id)} options={view.sites.map((row) => ({ value: row.id as string, label: row.name }))} />
          </div>
        ) : null}
        <p className="text-sm">{site.address}</p>
      </header>
      <div className="grid items-start gap-5 md:grid-cols-2">
        <div className="grid min-w-0 gap-5">
          {plan ? (
            <Card title="Coming visits">
              {plan.upcoming.length ? (
                <ul className="grid gap-2 text-sm">
                  {plan.upcoming.map((visit) => (
                    <li key={visit.id} className="flex flex-wrap justify-between gap-x-3">
                      <span>{visitWords(visit.startsAt, plan.timezone)}</span>
                      <span className="text-muted-foreground">{visit.service}</span>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No visits are booked in the next 30 days.</p>
              )}
            </Card>
          ) : null}
          {plan?.completed.length ? (
            <Card title="Completed visits">
              <ul className="grid gap-2 text-sm">
                {plan.completed.map((visit) => (
                  <li key={visit.id} className="flex flex-wrap justify-between gap-x-3">
                    <span>{visitWords(visit.startsAt, plan.timezone)}</span>
                    <span className="text-muted-foreground">{visit.tasks ? `${visit.done} of ${visit.tasks} tasks marked done` : visit.service}</span>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
          {view.reports ? (
            <Card title="Monthly reports">
              {view.reports.length ? (
                view.reports.map((report) => (
                  <details key={report.id} className="border-t border-border pt-2 first-of-type:border-t-0 first-of-type:pt-0">
                    <summary className="min-h-8 cursor-pointer text-sm font-medium">{month(report.month)}</summary>
                    <p className="mt-2 text-sm whitespace-pre-line">{report.body}</p>
                  </details>
                ))
              ) : (
                <p className="text-sm text-muted-foreground">No reports yet.</p>
              )}
            </Card>
          ) : null}
        </div>
        <div className="grid min-w-0 gap-5">
          {view.requests ? <Ask token={token} siteId={site.id} visits={plan?.completed ?? []} timezone={plan?.timezone ?? "UTC"} company={view.brand.name} /> : null}
          {asked.length ? (
            <Card title="What you asked for">
              <ul className="grid gap-3 text-sm">
                {asked.map((row) => (
                  <li key={row.id} className="grid gap-1 border-t border-border pt-3 first:border-t-0 first:pt-0">
                    <p className="break-words">{row.words}</p>
                    <p className="text-xs text-muted-foreground">
                      {date(row.at)}
                      {row.mine ? "" : ", from someone else at your company"} · <span className="font-medium text-foreground">{row.state}</span>
                    </p>
                  </li>
                ))}
              </ul>
            </Card>
          ) : null}
          {view.invoices ? (
            <Card title="Invoices">
              {view.invoices.length ? (
                <ul className="grid gap-3 text-sm">
                  {view.invoices.map((invoice) => (
                    <li key={invoice.id} className="flex flex-wrap items-center justify-between gap-2">
                      <span>
                        {invoice.number ?? "Invoice"}, {date(invoice.issuedAt)}
                        <span className="block text-xs text-muted-foreground">{invoice.paid ? `Paid, ${usd(invoice.totalCents)}` : `${usd(invoice.balanceCents)} to pay${invoice.dueAt ? ` by ${date(invoice.dueAt)}` : ""}`}</span>
                      </span>
                      {invoice.url ? (
                        <a href={invoice.url} className="font-medium underline underline-offset-4" aria-label={`Open ${invoice.number ?? "the invoice"}`}>
                          Open
                        </a>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No invoices to show for your sites.</p>
              )}
            </Card>
          ) : null}
          {view.agreements ? (
            <Card title="Agreements">
              {view.agreements.length ? (
                <ul className="grid gap-2 text-sm">
                  {view.agreements.map((row) => (
                    <li key={row.id} className="flex flex-wrap items-center justify-between gap-2">
                      <span>{row.title}</span>
                      {row.url ? (
                        <a href={row.url} className="font-medium underline underline-offset-4" target="_blank" rel="noreferrer">
                          Open the signed copy
                        </a>
                      ) : (
                        <span className="text-xs text-muted-foreground">Signed</span>
                      )}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">No signed agreements to show for your sites.</p>
              )}
            </Card>
          ) : null}
        </div>
      </div>
      <Reach brand={view.brand} />
    </main>
  );
}

export function FacilityPage({ token }: { token: string }) {
  const [asOf] = useState(() => Math.floor(Date.now() / 60_000) * 60_000);
  const view = useQuery(api.commercialPortalPublic.view, { token, asOf });
  if (view === undefined) return <Loading what="your sites" />;
  if (!view)
    return (
      <Page company={null} title="This link doesn't work">
        <Notice tone="warn" title="We couldn't open this page">
          The link may have been replaced or copied without its last part. Ask your cleaning company for a new one.
        </Notice>
      </Page>
    );
  if (view.state === "closed")
    return (
      <Page company={view.brand.name} title={view.why === "expired" ? "This link has expired" : "This page is closed"}>
        <Notice tone="neutral" title="Ask for a new link">
          {view.brand.name} can send you one if you still need it.
        </Notice>
        <Reach brand={view.brand} />
      </Page>
    );
  return <Portal token={token} view={view} />;
}
