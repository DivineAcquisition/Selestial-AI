"use client";

/**
 * Finishing a draft: only what is missing, numbered, each done right here. The price and what only the company can say are the
 * person's; the words and lists can be Selestial's, which writes only what is ticked and never an amount.
 */
import Link from "next/link";
import { useMemo, useState, type ReactNode } from "react";

import { TRACE } from "@/components/app/agreements/look";
import { Row } from "@/components/app/buildings/look";
import { Box, Small } from "@/components/app/clients/look";
import { FormError } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { Checkbox, Switch } from "@/components/ui/selection";
import { messageOf } from "@/lib/app/request-error";
import { cn } from "@/lib/utils";

import { suggestPricing } from "../../../../convex/lib/configure/pricing";
import { shortCents, shortPrice, usualJob } from "../../../../convex/lib/services/card";
import { quote } from "../../../../convex/lib/services/engine";
import { profitability } from "../../../../convex/lib/services/profit";
import { hasPrice } from "../../../../convex/lib/services/store";
import { useAsk } from "./assistant";
import { useDesk } from "./desk";
import { finishRequest, gapsOf, type Gap } from "./gaps";
import { Sel, SelLine, Tick } from "./look";
import { Amounts } from "./price";

const Card = ({ n, title, detail, done, first, right, children }: { n: number; title: string; detail?: ReactNode; done?: boolean; first?: boolean; right?: ReactNode; children?: ReactNode }) => (
  <Box label={title} trace={first} className="grid gap-4">
    <div className="flex items-center gap-3.5">
      {done ? <Tick className="size-9" /> : <span aria-hidden className={cn("grid size-9 shrink-0 place-items-center rounded-full font-semibold", first ? "bg-brand-500 text-white" : "bg-[#ece6ff] text-[#4a20c8] dark:bg-[#33285c] dark:text-brand-100")}>{n}</span>}
      <div className="min-w-0 flex-1 leading-tight">
        <h2 className="font-semibold tracking-[-0.02em] text-strong">
          {title}
          {done ? <span className="sr-only">, done</span> : null}
        </h2>
        {detail ? <p className="mt-0.5 text-sm text-muted-foreground">{detail}</p> : null}
      </div>
      {right}
    </div>
    {children}
  </Box>
);

/** 9.20 */
export function FinishBody() {
  const { spec, edit, editing, gaps, kept, view, costs, href } = useDesk();
  // What was missing when the page opened stays on it, ticked off as it is done.
  const [first] = useState<Gap[]>(() => gapsOf(spec));
  const open = new Set(gaps.map((gap) => gap.id));
  const listed = [...first, ...gaps.filter((gap) => !first.some((row) => row.id === gap.id))].filter((gap) => gap.kind !== "selestial" && (gap.kind !== "fix" || open.has(gap.id)));
  const off = !editing;
  const next = listed.find((gap) => open.has(gap.id));
  const priced = hasPrice(spec);
  const fromCosts = useMemo(() => (view.canPublish && costs ? suggestPricing(spec, costs) : null), [costs, spec, view.canPublish]);
  return (
    <div className="grid items-start gap-4 @4xl/main:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)]">
      <div className="grid gap-3">
        {listed.map((gap, i) => {
          const done = !open.has(gap.id);
          const shared = { n: i + 1, done, first: gap === next };
          if (gap.kind === "price")
            return (
              <Card
                key={gap.id}
                {...shared}
                title="What does it cost?"
                right={
                  <Link href={href("finish", "method")} scroll={false} className={buttonClasses({ variant: "ghost" })}>
                    Another way
                  </Link>
                }
              >
                <Amounts spec={spec} edit={edit} off={off} />
                {priced ? <Leaves /> : null}
                {fromCosts?.basis === "costs" && !done ? <FromCosts suggestion={fromCosts} /> : null}
              </Card>
            );
          if (gap.id === "illustrative")
            return (
              <Card key={gap.id} {...shared} title={done ? "Your prices" : "Are these your prices?"} detail={done ? "You said yes" : "They came from an example or your list"} right={<Switch checked={done} disabled={off || done} aria-label="These are my prices" onChange={(on) => on && edit((s) => ({ ...s, illustrative: false }))} />}>
                {!done && kept.length ? (
                  <ul aria-label="Still the example’s" className="flex flex-wrap gap-1.5">
                    {kept.map((row) => (
                      <li key={row.key} className="rounded-full bg-brand-500/[.07] px-3 py-1 text-sm text-strong dark:bg-brand-500/20">
                        {row.label} <span className="font-semibold tabular-nums">{row.value}</span>
                      </li>
                    ))}
                  </ul>
                ) : null}
                {!done ? (
                  <div className="flex flex-wrap gap-2">
                    <Link href={href("price")} className={buttonClasses({ variant: "outline" })}>
                      Change them
                    </Link>
                  </div>
                ) : null}
                {fromCosts?.basis === "costs" && !done && !first.some((row) => row.kind === "price") ? <FromCosts suggestion={fromCosts} /> : null}
              </Card>
            );
          if (gap.kind === "confirm") {
            const id = gap.id.replace(/^req-/, "");
            return <Card key={gap.id} {...shared} title={gap.label} detail={done ? "You have it" : "Do you have it? Say yes only if it’s true today"} right={<Switch checked={done} disabled={off || done} aria-label={`We have it: ${gap.label}`} onChange={(on) => on && edit((s) => ({ ...s, requirements: s.requirements.map((row) => (row.id === id ? { ...row, confirmed: true } : row)) }))} />} />;
          }
          return (
            <Card
              key={gap.id}
              {...shared}
              title={gap.label}
              right={
                gap.place ? (
                  <Link href={href(gap.place.part, gap.place.open)} className={buttonClasses({ variant: "outline" })}>
                    Fix it
                  </Link>
                ) : null
              }
            />
          );
        })}
        {!gaps.length ? (
          <Row
            trace
            stack
            picture={<Sel className="size-10" />}
            title="That’s everything"
            detail={view.canPublish ? "Check it, then publish" : `Check it, then send it to ${view.owner ?? "the Owner"}`}
            right={
              <Link href={href("finish", "review")} scroll={false} className={buttonClasses({ variant: "primary" })}>
                Check it
              </Link>
            }
          />
        ) : null}
      </div>
      <Written />
    </div>
  );
}

/** What this price leaves on a usual job, for the Owner. */
function Leaves() {
  const { spec, costs, view } = useDesk();
  const job = usualJob(spec);
  const profit = view.canPublish && costs?.pay ? profitability(quote(spec, job.input), costs) : null;
  const price = shortPrice(spec);
  if (!profit || profit.contributionMarginPercent === null || !price.amount) return null;
  return <Row picture={<Sel className="size-9" />} title={`${price.amount} keeps about ${Math.round(profit.contributionMarginPercent)}%`} detail={`${job.label}. From your own costs`} />;
}

/** The Owner's own costs worked into prices, with every assumption a press away. Never put in by itself. */
function FromCosts({ suggestion }: { suggestion: ReturnType<typeof suggestPricing> }) {
  const { edit, editing } = useDesk();
  const price = shortPrice(suggestion.spec);
  const typical = suggestion.typical;
  if (!price.amount) return null;
  return (
    <div className="grid gap-2 rounded-2xl bg-brand-500/[.06] p-3.5 dark:bg-brand-500/15">
      <p className="text-[0.95rem] leading-snug text-strong">
        From your costs: <strong className="font-semibold">{price.amount} {price.unit}</strong>
        {typical ? `. ${typical.label} is ${shortCents(typical.priceCents)}${typical.marginPercent !== null ? `, and you keep about ${Math.round(typical.marginPercent)}%` : ""}` : ""}
      </p>
      <Button variant="outline" className="justify-self-start" disabled={!editing} onClick={() => edit((s) => ({ ...s, pricing: suggestion.spec.pricing, addOns: suggestion.spec.addOns, modifiers: { ...s.modifiers, minimumCents: suggestion.spec.modifiers.minimumCents }, illustrative: false }))}>
        Use these
      </Button>
      <details className="text-sm text-muted-foreground">
        <summary className="w-fit cursor-pointer rounded-md font-medium text-brand-700 dark:text-brand-300">How it got there</summary>
        <ul className="mt-1 grid gap-1">
          {suggestion.assumptions.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </details>
    </div>
  );
}

/** What Selestial has written, and what it can still write. One request, and only what is ticked. */
function Written() {
  const { spec, gaps, view, go, href } = useDesk();
  const ask = useAsk();
  const [skip, setSkip] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const missing = gaps.filter((gap) => gap.kind === "selestial");
  const picked = missing.filter((gap) => !skip.includes(gap.id));
  const done = [
    spec.summary.trim() ? { id: "summary", label: "What customers read", to: href("included", "words") } : null,
    spec.included.length ? { id: "included", label: `${spec.included.length} ${spec.included.length === 1 ? "task" : "tasks"}`, to: href("included") } : null,
    spec.excluded.length ? { id: "excluded", label: "What’s not included", to: href("included") } : null,
    spec.questions.length ? { id: "questions", label: "What to ask first", to: href("booking") } : null,
  ].filter((row): row is { id: string; label: string; to: string } => row !== null);
  const write = async () => {
    setError(null);
    setBusy(true);
    try {
      await ask(finishRequest(picked));
      go("finish", "assistant");
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Box label="The words" className={cn("grid gap-4", missing.length && !gaps.some((gap) => gap.kind !== "selestial") && TRACE)}>
      <SelLine title={missing.length ? `Can write ${missing.length === 1 ? "this" : `these ${missing.length}`}` : view.prepared ? "Wrote the rest" : "The rest is there"} state={missing.length ? undefined : `${done.length} done`} tone="wait" />
      {missing.length ? (
        <>
          <ul className="grid gap-1">
            {missing.map((gap) => (
              <li key={gap.id}>
                <label className="flex min-h-11 cursor-pointer items-center gap-3 text-strong">
                  <Checkbox checked={!skip.includes(gap.id)} onCheckedChange={(on) => setSkip((now) => (on ? now.filter((id) => id !== gap.id) : [...now, gap.id]))} />
                  {gap.label}
                </label>
              </li>
            ))}
          </ul>
          <Button variant={gaps.some((gap) => gap.kind !== "selestial") ? "outline" : "primary"} loading={busy} disabled={!picked.length} onClick={() => void write()}>
            Write {picked.length === 1 ? "it" : "them"} for me
          </Button>
          <FormError message={error} />
          <Small>It never puts in an amount, and you can undo it. Uses 1 credit.</Small>
        </>
      ) : null}
      {done.length ? (
        <ul>
          {done.map((row) => (
            <li key={row.id} className="flex min-h-12 items-center gap-3 border-t border-[rgb(33_26_53/.07)] first:border-0 dark:border-white/10">
              <Tick />
              <span className="min-w-0 flex-1 text-strong">{row.label}</span>
              <Link href={row.to} className={buttonClasses({ variant: "ghost" })}>
                See it<span className="sr-only">: {row.label}</span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </Box>
  );
}
