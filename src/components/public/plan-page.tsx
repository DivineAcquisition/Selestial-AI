"use client";

/**
 * A client's own page for one repeating plan, under the cleaning company's name. Opened by a private link, with no sign-in.
 * Opening it changes nothing, and neither does asking: each request waits for a person at the company.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { Action, Card, Loading, Notice, Page, Problem, problemWords, TextBox } from "@/components/cleaner/shell";
import { phoneWords } from "@/lib/app/client-words";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";

type View = NonNullable<FunctionReturnType<typeof api.planLinks.view>>;
type Open = Extract<View, { state: "open" }>;
const usd = (cents: number) => new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" }).format(cents / 100);
const day = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
const when = (at: number, timeZone: string, window: number) => {
  const time = (moment: number) => new Date(moment).toLocaleTimeString("en-US", { timeZone, hour: "numeric", minute: "2-digit" });
  return `${new Date(at).toLocaleDateString("en-US", { timeZone, weekday: "long", month: "long", day: "numeric" })}, ${window ? `between ${time(at)} and ${time(at + window * 60_000)}` : time(at)}`;
};
const date = (at: number) => new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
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

const Foot = () => <p className="pt-2 text-center text-xs text-muted-foreground">Powered by Selestial</p>;

type Asking = { kind: "skip" | "move"; jobId: Id<"jobs">; label: string } | { kind: "pause" | "resume" | "end" | "extra" };
const TITLE: Record<Asking["kind"], string> = { skip: "Skip this visit?", move: "Ask for another day", pause: "Pause your plan", resume: "Start again", end: "End your plan", extra: "Ask for extra work" };

function Ask({ token, asking, company, onDone, onCancel }: { token: string; asking: Asking; company: string; onDone: () => void; onCancel: () => void }) {
  const ask = useMutation(api.planLinks.ask);
  const [key] = useState(newKey);
  const [from, setFrom] = useState("");
  const [until, setUntil] = useState("");
  const [words, setWords] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const needsDay = asking.kind === "move" || asking.kind === "pause" || asking.kind === "end";
  const needsWords = asking.kind === "end" || asking.kind === "extra";
  async function send() {
    setBusy(true);
    setProblem(null);
    try {
      const body = asking.kind === "skip" ? { kind: "skip" as const, jobId: asking.jobId } : asking.kind === "move" ? { kind: "move" as const, jobId: asking.jobId, day: from, ...(words ? { words } : {}) } : asking.kind === "pause" ? { kind: "pause" as const, from, ...(until ? { until } : {}) } : asking.kind === "resume" ? { kind: "resume" as const } : asking.kind === "end" ? { kind: "end" as const, from, words } : { kind: "extra" as const, words };
      const result = await ask({ token, ask: body, key });
      if (result.ok) onDone();
      else setProblem(result.why);
    } catch (caught) {
      setProblem(problemWords(caught));
    } finally {
      setBusy(false);
    }
  }
  const input = "mt-1 block min-h-12 w-full rounded-xl border border-border bg-background px-3 text-base";
  return (
    <Card title={TITLE[asking.kind]}>
      {"label" in asking ? <p className="text-sm text-muted-foreground">{asking.label}</p> : null}
      {needsDay ? (
        <label className="block text-sm font-medium">
          {asking.kind === "move" ? "The day you'd like" : asking.kind === "pause" ? "First day without a visit" : "First day without service"}
          <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} className={input} />
        </label>
      ) : null}
      {asking.kind === "pause" ? (
        <label className="block text-sm font-medium">
          Start again on (optional)
          <input type="date" value={until} onChange={(event) => setUntil(event.target.value)} className={input} />
        </label>
      ) : null}
      {needsWords || asking.kind === "move" ? <TextBox label={asking.kind === "extra" ? "What would you like done?" : asking.kind === "end" ? "Why are you leaving?" : "Anything else? (optional)"} value={words} onChange={setWords} /> : null}
      <p className="text-sm text-muted-foreground">{company} will look at this and get back to you. Nothing changes until they do.</p>
      <Problem message={problem} />
      <Action onPress={() => void send()} busy={busy} disabled={(needsDay && !from) || (needsWords && !words.trim())}>
        Send the request
      </Action>
      <Action kind="secondary" onPress={onCancel}>
        Not now
      </Action>
    </Card>
  );
}

const ASKED: Record<string, string> = { skip: "Skip a visit", move: "Another day", pause: "Pause", resume: "Start again", end: "End the plan", extra: "Extra work" };

export function PlanPage({ token }: { token: string }) {
  const data = useQuery(api.planLinks.view, { token });
  const [asking, setAsking] = useState<Asking | null>(null);
  const [sent, setSent] = useState(false);
  if (data === undefined) return <Loading what="your plan" />;
  if (data === null) return <Notice tone="neutral" title="This link doesn't work">It may be incomplete, or it was made for someone else. Ask the cleaning company for a new one.</Notice>;
  if (data.state === "closed")
    return (
      <Page company={data.brand.name} title="Your cleaning plan" header={<div className="bg-card p-4"><Brand brand={data.brand} /></div>}>
        <Card title={data.why === "expired" ? "This page has closed" : "This page isn't open any more"}>
          <p className="text-sm text-muted-foreground">Ask {data.brand.name} for a new link.</p>
        </Card>
        <Reach brand={data.brand} />
        <Foot />
      </Page>
    );
  return <Inside data={data} token={token} asking={asking} setAsking={(next) => (setSent(false), setAsking(next))} sent={sent} onSent={() => (setAsking(null), setSent(true))} />;
}

function Inside({ data, token, asking, setAsking, sent, onSent }: { data: Open; token: string; asking: Asking | null; setAsking: (next: Asking | null) => void; sent: boolean; onSent: () => void }) {
  const { plan, can } = data;
  const [next, ...later] = data.visits;
  if (asking)
    return (
      <Page company={data.brand.name} title="Your cleaning plan" header={<div className="bg-card p-4"><Brand brand={data.brand} /></div>}>
        <Ask token={token} asking={asking} company={data.brand.name} onDone={onSent} onCancel={() => setAsking(null)} />
        <Reach brand={data.brand} />
      </Page>
    );
  const label = (visit: Open["visits"][number]) => when(visit.startsAt, data.timezone, visit.arrivalWindowMinutes);
  return (
    <Page company={data.brand.name} title={`Hi ${data.name}`} header={<div className="bg-card p-4"><Brand brand={data.brand} /></div>}>
      <h1 className="text-xl font-semibold tracking-tight">Hi {data.name}</h1>
      {sent ? (
        <div role="status" className="rounded-2xl border border-border bg-muted/40 p-4 text-sm">
          Your request is with {data.brand.name}. They will get back to you, and nothing changes until they do.
        </div>
      ) : null}
      <Card title="Your next visit">
        {next ? (
          <>
            <p className="text-base font-semibold">{label(next)}</p>
            {data.address ? (
              <p className="text-sm text-muted-foreground">
                {data.service} at {data.address.line1}, {data.address.city}
              </p>
            ) : null}
            {next.mayAsk && can.move ? (
              <Action kind="secondary" onPress={() => setAsking({ kind: "move", jobId: next.id, label: label(next) })}>
                Ask for another day
              </Action>
            ) : null}
            {next.mayAsk && can.skip ? (
              <Action kind="secondary" onPress={() => setAsking({ kind: "skip", jobId: next.id, label: label(next) })}>
                Skip this visit
              </Action>
            ) : null}
            {!next.mayAsk && (can.move || can.skip) ? <p className="text-sm text-muted-foreground">This visit is less than a day away. Please call to change it.</p> : null}
          </>
        ) : plan.pause ? (
          <p className="text-sm">Your plan is paused{plan.pause.until ? ` until ${day(plan.pause.until)}` : ""}.</p>
        ) : plan.state === "ended" ? (
          <p className="text-sm">Your plan has ended.</p>
        ) : (
          <p className="text-sm">No visit is booked right now. {data.brand.name} will let you know.</p>
        )}
        {later.length ? (
          <ul className="grid gap-1 border-t border-border pt-3 text-sm text-muted-foreground">
            {later.slice(0, 4).map((visit) => (
              <li key={visit.id}>{label(visit)}</li>
            ))}
          </ul>
        ) : null}
      </Card>
      <Card title="Your plan">
        <dl className="grid gap-2 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-muted-foreground">How often</dt>
            <dd className="text-right font-medium">{data.frequency}</dd>
          </div>
          {plan.cents !== null ? (
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Price</dt>
              <dd className="text-right font-medium">
                {usd(plan.cents)} a {plan.unit}, before any tax
              </dd>
            </div>
          ) : null}
          {plan.billsOn ? (
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Next bill</dt>
              <dd className="text-right font-medium">{day(plan.billsOn)}</dd>
            </div>
          ) : null}
          {data.included ? (
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Included visits</dt>
              <dd className="text-right font-medium">
                {data.included.free} free, {data.included.booked} booked{data.included.free && data.included.until ? `, use by ${day(data.included.until)}` : ""}
              </dd>
            </div>
          ) : null}
          {plan.pause ? (
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Paused</dt>
              <dd className="text-right font-medium">
                From {day(plan.pause.from)}
                {plan.pause.until ? `, back ${day(plan.pause.until)}` : ""}
              </dd>
            </div>
          ) : null}
          {plan.lastDay ? (
            <div className="flex justify-between gap-3">
              <dt className="text-muted-foreground">Last day</dt>
              <dd className="text-right font-medium">{day(plan.lastDay)}</dd>
            </div>
          ) : null}
        </dl>
        {plan.pause && can.pause ? <Action onPress={() => setAsking({ kind: "resume" })}>Start again</Action> : null}
        {!plan.pause && can.pause ? (
          <Action kind="secondary" onPress={() => setAsking({ kind: "pause" })}>
            Pause my plan
          </Action>
        ) : null}
        {can.extra ? (
          <Action kind="secondary" onPress={() => setAsking({ kind: "extra" })}>
            Ask for extra work
          </Action>
        ) : null}
        {can.end ? (
          <Action kind="secondary" onPress={() => setAsking({ kind: "end" })}>
            End my plan
          </Action>
        ) : null}
      </Card>
      {data.bills ? (
        <Card title="Your bills">
          {data.bills.length === 0 ? <p className="text-sm text-muted-foreground">None yet.</p> : null}
          <ul className="grid gap-3">
            {data.bills.map((bill) => (
              <li key={bill.id} className="flex items-start justify-between gap-3 text-sm">
                <span className="min-w-0">
                  <span className="block font-medium">{bill.what}</span>
                  <span className="text-muted-foreground">
                    {bill.number} · {date(bill.at)}
                  </span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block font-semibold tabular-nums">{usd(bill.totalCents)}</span>
                  {bill.paid ? (
                    <span className="text-muted-foreground">Paid</span>
                  ) : bill.waiting ? (
                    <span className="text-muted-foreground">Payment on its way</span>
                  ) : bill.payUrl ? (
                    <a href={bill.payUrl} className="font-medium underline underline-offset-4">
                      Pay {usd(bill.owedCents)}
                    </a>
                  ) : (
                    <span className="text-muted-foreground">{usd(bill.owedCents)} owed</span>
                  )}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      {data.asks.length ? (
        <Card title="What you asked for">
          <ul className="grid gap-2 text-sm">
            {data.asks.map((ask) => (
              <li key={ask.id}>
                <span className="font-medium">{ASKED[ask.kind]}</span>
                <span className="text-muted-foreground">
                  {" "}
                  · {date(ask.at)} · {ask.state === "waiting" ? "waiting for an answer" : ask.state === "done" ? "done" : (ask.answer ?? "not possible")}
                </span>
              </li>
            ))}
          </ul>
        </Card>
      ) : null}
      <Reach brand={data.brand} />
      <Foot />
    </Page>
  );
}
