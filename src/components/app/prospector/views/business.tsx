"use client";

/**
 * A business opened from any view (docs/prospector/08-five-views.md). One nobody has added shows what its source says, and saving it is
 * free. One that is an account shows its next step, what that would cost and how the last lookup went, above the account's own
 * record (account.tsx), so what is said here is what every other page says.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { ArrowRight, ExternalLink, Loader2 } from "@/components/icons";
import { useNow } from "@/components/app/use-now";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { phoneWords } from "@/lib/app/client-words";
import { ago } from "@/lib/app/format";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { AccountBody } from "../account";
import { BuildingThumb } from "../look";
import { dateLabel, PROSPECTOR_PATH, safeLink } from "../shared";
import { OpportunityRecord } from "./opportunity";
import { Evidence, Facts, FindContact, SaveButton, upTo, useManages } from "./parts";

type Opened = NonNullable<FunctionReturnType<typeof api.prospectorDiscover.record>>;
type Place = Extract<Opened, { type: "place" }>;
type Next = NonNullable<FunctionReturnType<typeof api.prospectorDiscover.next>>;

const Waiting = () => (
  <div className="grid gap-4 p-5" aria-busy="true" aria-label="Loading the business">
    <Skeleton className="h-14 rounded-xl" />
    <Skeleton className="h-36 rounded-xl" />
  </div>
);

/** Whatever the address names. `onMoved`: a place that was saved is an account now, and its address follows. */
export function OpenRecord({ id, onMoved }: { id: string; onMoved: (id: string) => void }) {
  const { companyId } = useCompany();
  const found = useQuery(api.prospectorDiscover.record, { companyId, id });
  const moved = found?.type === "account" && found.organizationId !== id ? found.organizationId : null;
  const follow = useRef(onMoved);
  useEffect(() => {
    follow.current = onMoved;
  });
  useEffect(() => {
    if (moved) follow.current(moved);
  }, [moved]);
  if (found === undefined) return <Waiting />;
  if (found === null)
    return (
      <div className="grid gap-1 p-5">
        <p className="text-base font-semibold text-strong">This isn’t here</p>
        <p className="text-sm text-muted-foreground">It may have left the directory, closed, or been removed. Choose another from the list.</p>
      </div>
    );
  if (found.type === "opportunity") return <OpportunityRecord id={id} />;
  if (found.type === "account") return <AccountRecord organizationId={found.organizationId} />;
  return <PlaceRecord place={found} />;
}

/** The one thing to do next, in the one violet box. */
export function NextBox({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <section aria-label="Next step" className="grid gap-3 rounded-2xl border border-brand-500/25 bg-brand-500/[.06] p-4 dark:bg-brand-500/15">
      <p className="text-sm leading-snug font-semibold text-strong">{title}</p>
      {children}
    </section>
  );
}

function PlaceRecord({ place }: { place: Place }) {
  const { companyId, timezone } = useCompany();
  const manages = useManages();
  const save = useMutation(api.prospectorDiscover.save);
  const { busy, error, run } = useRun();
  const website = safeLink(place.website);
  const street = [place.address.line1, place.address.city, [place.address.state, place.address.postalCode].filter(Boolean).join(" ")].filter(Boolean).join(", ");
  const source = safeLink(place.signal?.url);
  return (
    <div className="grid gap-4 p-4 pb-8">
      <header className="flex min-w-0 items-start gap-3">
        <BuildingThumb target={place.segment} size="lg" />
        <div className="min-w-0">
          <h2 className="font-heading text-xl leading-tight font-semibold tracking-[-0.03em] text-strong">{place.name}</h2>
          <p className="text-sm text-muted-foreground">{place.kind}</p>
        </div>
      </header>
      {place.signal ? (
        <section aria-label="Signal" className="grid gap-2 rounded-2xl bg-muted/50 p-4 text-sm">
          <Evidence>{place.signal.kind === "expansions" ? "Growing" : "Just opened"}</Evidence>
          <p className="text-foreground">{place.signal.fact}</p>
          {source ? (
            <a href={source} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex min-h-8 w-fit items-center gap-1 font-medium text-brand-600 hover:underline dark:text-brand-300">
              {place.signal.source} <ExternalLink aria-hidden className="size-3.5" />
            </a>
          ) : null}
        </section>
      ) : null}
      {place.standing ? (
        <NextBox title={place.standing.words}>
          <p className="text-sm text-muted-foreground">So Prospector leaves it out of its work.</p>
        </NextBox>
      ) : manages ? (
        <NextBox title="Keep it, and decide what to do with it">
          <Button variant="primary" size="lg" loading={busy} className="min-h-11 w-full justify-center" onClick={() => void run(() => save({ companyId, placeId: place.id }))}>
            Save to Accounts, free
          </Button>
          <p className="text-sm text-muted-foreground">Then you can call, stop by, or have Prospector find who buys cleaning there.</p>
        </NextBox>
      ) : (
        <NextBox title="An Owner or manager can save this business." />
      )}
      <FormError message={error} />
      <Facts
        rows={[
          { label: "Address", value: street || null },
          { label: "Phone", value: place.phone ? <a href={`tel:${place.phone}`} className="hover:underline">{phoneWords(place.phone)}</a> : null },
          {
            label: "Website",
            value: website ? (
              <a href={website} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-brand-600 hover:underline dark:text-brand-300">
                {website.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "").slice(0, 48)} <ExternalLink aria-hidden className="size-3.5" />
              </a>
            ) : null,
          },
          { label: "Contact", value: "Not looked up" },
        ]}
      />
      <section aria-label="Why it’s here" className="text-sm">
        <h3 className="font-semibold text-strong">Why it’s here</h3>
        <ul className="mt-1 grid gap-0.5 text-foreground">
          {place.why.map((words) => (
            <li key={words}>{words}</li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-muted-foreground">
          {place.source.name}
          {place.source.updatedAt ? `, last changed ${dateLabel(place.source.updatedAt, timezone)}` : ""}. Nobody at Selestial has checked it.
        </p>
      </section>
    </div>
  );
}

function Lookup({ lookup }: { lookup: NonNullable<Next["lookup"]> }) {
  if (lookup.state === "looking" || lookup.state === "waiting") return null;
  if (!lookup.words) return null;
  return (
    <p role="status" className="text-sm text-muted-foreground">
      <span className="font-medium text-strong">{lookup.state === "failed" ? "The last lookup stopped." : lookup.state === "cancelled" ? "The last lookup was stopped." : "Last lookup."}</span> {lookup.words}
      {lookup.unsettled ? " What was set aside is given back within the hour." : ""}
    </p>
  );
}

/** What replaced the button that was pressed takes its place for a keyboard and a screen reader too. Kept still, so it runs once. */
const focusFirst = (node: HTMLElement | null) => node?.focus();

/** What they wrote, and the one thing to do about it. Handing them over says what it does before it does it. */
function Reply({ next, reply }: { next: Next; reply: NonNullable<Next["reply"]> }) {
  const { companyId, timezone } = useCompany();
  const manages = useManages();
  const now = useNow();
  const handToSales = useMutation(api.prospectorAccounts.handToSales);
  const { busy, error, run } = useRun();
  const [asked, setAsked] = useState(false);
  return (
    <NextBox title={`${reply.from ?? next.name} wrote back${now ? `, ${ago(reply.at, now, timezone)}` : ""}`}>
      <blockquote className="text-sm whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">
        “{reply.words}
        {reply.more ? "…" : ""}”
      </blockquote>
      {reply.readAs ? <p className="text-xs text-muted-foreground">Read as: {reply.readAs}</p> : null}
      {manages ? (
        asked ? (
          <div role="group" aria-label="Confirm" tabIndex={-1} ref={focusFirst} className="grid gap-2 outline-none">
            <p className="text-sm text-foreground">Prospector stops writing here, and Sales gets the thread, the research and what is known and still open.</p>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" loading={busy} className="min-h-11" onClick={() => void run(() => handToSales({ companyId, organizationId: next.id }))}>
                Hand {next.name.length > 28 ? "them" : next.name} to Sales
              </Button>
              <Button variant="ghost" disabled={busy} className="min-h-11" onClick={() => setAsked(false)}>
                Not yet
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="primary" size="lg" className="min-h-11 w-full justify-center" onClick={() => setAsked(true)}>
            Hand to Sales
          </Button>
        )
      ) : null}
      <FormError message={error} />
    </NextBox>
  );
}

function NextAction({ next }: { next: Next }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const draft = useMutation(api.prospectorDiscover.draftFor);
  const cancel = useMutation(api.prospectorDiscover.cancelFind);
  const { busy, error, run } = useRun();
  const manage = useManages();
  const step = next.next;
  const big = "min-h-11 w-full justify-center";
  if (step.do === "wait")
    return (
      <NextBox title={next.lookup?.step ? `${next.lookup.step}…` : "Waiting to start"}>
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 aria-hidden className="size-4 animate-spin motion-reduce:animate-none" /> You can leave this page. It goes on, and uses {upTo(next.lookup?.most ?? 0)}.
        </p>
        {manage && next.lookup?.state === "waiting" ? (
          <Button variant="outline" size="sm" loading={busy} className="min-h-11 w-fit" onClick={() => void run(() => cancel({ companyId, organizationId: next.id }))}>
            Stop it
          </Button>
        ) : null}
        <FormError message={error} />
      </NextBox>
    );
  if (next.reply) return <Reply next={next} reply={next.reply} />;
  if (step.do === "none") return step.words ? <NextBox title={step.words} /> : null;
  if (step.do === "campaign")
    return (
      <NextBox title={step.words}>
        {manage ? (
          <Button variant="primary" size="lg" loading={busy} className={big} onClick={() => void run(async () => router.push(`${PROSPECTOR_PATH}/campaigns/${(await draft({ companyId, organizationId: next.id })).campaignId}`))}>
            {step.label}, free
          </Button>
        ) : null}
        <FormError message={error} />
      </NextBox>
    );
  if (step.do === "find_contact") {
    const quote = next.quote;
    if (!manage || !quote) return <NextBox title="Nobody to write to yet"><p className="text-sm text-muted-foreground">An Owner or manager can have Prospector look.</p></NextBox>;
    if (!quote.ok)
      return (
        <NextBox title="No contact yet">
          <p className="text-sm text-muted-foreground">{quote.reason}</p>
          {quote.fix ? (
            <Button variant="outline" size="sm" className="min-h-11 w-fit" render={<Link href={quote.fix.href} />}>
              {quote.fix.label}
            </Button>
          ) : null}
        </NextBox>
      );
    return (
      <NextBox title="Find the right contact">
        <p className="text-sm text-muted-foreground">{step.words} No charge if nobody is found.</p>
        <FindContact organizationId={next.id} name={next.name} price={quote} />
      </NextBox>
    );
  }
  return (
    <NextBox title={step.words}>
      {step.href ? (
        <Button variant="primary" size="lg" className={big} render={<Link href={step.href} />}>
          {step.label} <ArrowRight aria-hidden />
        </Button>
      ) : null}
    </NextBox>
  );
}

export function AccountRecord({ organizationId }: { organizationId: Id<"prospectorOrganizations"> }) {
  const { companyId } = useCompany();
  const next = useQuery(api.prospectorDiscover.next, { companyId, organizationId });
  return <AccountBody organizationId={organizationId} step={next ? <Step next={next} /> : next === undefined ? <Skeleton className="h-32 rounded-2xl" /> : undefined} />;
}

function Step({ next }: { next: Next }) {
  const { companyId } = useCompany();
  const manages = useManages();
  const setSaved = useMutation(api.prospectorDiscover.setSaved);
  const setAside = useMutation(api.prospectorDiscover.setAside);
  const takeUp = useMutation(api.prospectorDiscover.takeUp);
  const { busy, error, run } = useRun();
  const organizationId = next.id;
  const aside = next.stage === "set_aside";
  return (
    <div className="grid gap-3">
      {aside ? null : <NextAction next={next} />}
      {/* What the last lookup found and cost, whatever there is to do next. */}
      {next.lookup ? <Lookup lookup={next.lookup} /> : null}
      {manages ? (
        <div className="flex items-center justify-between gap-2">
          <SaveButton words name={next.name} saved={next.saved} busy={busy} onPress={() => void run(() => setSaved({ companyId, organizationId, saved: !next.saved }))} />
          {next.owner === "prospector" && next.stage !== "do_not_contact" ? (
            <Button variant="ghost" loading={busy} className="min-h-11" onClick={() => void run(() => (aside ? takeUp({ companyId, organizationId }) : setAside({ companyId, organizationId })))}>
              {aside ? "Take it up again" : "Set aside"}
            </Button>
          ) : null}
        </div>
      ) : null}
      <FormError message={error} />
    </div>
  );
}
