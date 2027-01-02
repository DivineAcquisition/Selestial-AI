"use client";

/**
 * Review and launch: what would go live, exactly, on one screen, and the Owner's one approval.
 *
 * Choices save as they are made and publish nothing. Approving binds to what is on the screen: the server refuses it if
 * anything changed since (convex/launch.ts approve). Whatever isn't allowed at the end is prepared and stays private.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { StatusPill } from "@/components/app/agentic/status";
import { useCompany } from "@/components/app/company";
import { Field, FormError, messageOf, TextArea, TextInput, useRun } from "@/components/app/form";
import { DocumentView } from "@/components/app/agreements/document";
import { SaveIndicator } from "@/components/app/save-indicator";
import { ArrowUpRight, Rocket } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/fields/disclosure";
import { CentsField, CountField, StoredNumberField } from "@/components/ui/fields/number";
import { CheckboxRow, ChoiceChips, MultiSelect, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../../convex/_generated/api";
import type { Authorize, Decisions, Line } from "../../../../../convex/lib/launch/schema";
import { Frame, Section, type Review } from "./shared";

const money = (cents: number | null) => (cents === null ? "—" : `$${(cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`);
const GOALS: { value: NonNullable<Decisions["goal"]>; label: string }[] = [
  { value: "recurring", label: "More repeat customers" }, { value: "commercial", label: "Larger commercial contracts" }, { value: "premium", label: "Premium positioning" }, { value: "capacity", label: "Filling open hours" }, { value: "margin", label: "Protecting my margin" },
];
const ALLOW: { key: Authorize; title: string; words: string }[] = [
  { key: "services", title: "Publish my services and prices", words: "Exactly the prices shown above." },
  { key: "agreements", title: "Approve my agreement terms", words: "The words shown above, with your answers in them." },
  { key: "forms", title: "Open my booking forms", words: "Anyone with the link can use them." },
  { key: "hiring", title: "Open my application pages", words: "Only the roles you turned on above. Opening them hires nobody: you decide what each role requires and what it offers." },
  { key: "workflows", title: "Run the starter workflows and sequences", words: "For things that happen from now on. Nobody already on file is written to." },
  { key: "standards", title: "Publish my cleaning standards", words: "Used for visits from now on." },
  { key: "support", title: "Set up my customer support email", words: "Tested before you see it. No customer gets the test." },
  { key: "emails", title: "Email me when standards and support are live", words: "At most two emails, to you only." },
  { key: "media", title: "Make ten private marketing drafts", words: "Eight images and two videos. Costs $0. Nothing is posted and no ad is started." },
  { key: "research", title: "Research nearby businesses", words: "Looks up public information for a call list. Nobody is contacted." },
];

const nameOf: Record<Line, string> = { residential: "Homes", commercial: "Businesses" };

type Set = (change: (d: Decisions) => void) => void;

// ── Services ────────────────────────────────────────────────────────────────────────────

type PriceChoice = Decisions["prices"][string];
function priceOptions(row: Review["services"][number]): { value: PriceChoice; label: string }[] {
  const price = money(row.comparison.currentCents);
  return [
    ...(row.example ? [{ value: "standard" as const, label: `Use the example price, ${price}` }] : [{ value: "as_drafted" as const, label: `Use this price, ${price}` }]),
    { value: "estimate" as const, label: "Quote it: customers ask for an estimate" },
    { value: "keep" as const, label: "Not now: keep it private" },
  ];
}

function ServiceRow({ row, isOwner, set }: { row: Review["services"][number]; isOwner: boolean; set: Set }) {
  const c = row.comparison;
  const options = priceOptions(row);
  const chosen: PriceChoice | null = (row.choice as PriceChoice | null) ?? (row.needsChoice ? null : "as_drafted");
  return (
    <li className="grid min-w-0 gap-2 rounded-xl border border-border px-3.5 py-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span className="min-w-0 flex-1 basis-44 text-sm font-medium break-words text-strong">{row.name}</span>
        {row.state === "live" ? <StatusPill tone="done" label="Already live" /> : row.quoted ? <StatusPill tone="neutral" label="Quoted after a visit" /> : row.needsChoice ? <StatusPill tone="attention" label="Choose a price" /> : null}
      </div>
      {!row.quoted ? (
        <dl className="flex flex-wrap gap-x-5 gap-y-1 text-xs">
          {(
            [
              [c.job ?? "A usual job", money(c.currentCents)],
              ["Costs you", money(c.costCents)],
              ["Leaves", c.marginPercent === null ? "—" : `${c.marginPercent}%`],
              ["Suggested", money(c.recommendedCents)],
              ["Your website", row.site[0]?.words ?? "No price found"],
              ["Locally", row.local?.words ?? "Not enough published prices to compare"],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="flex min-w-0 gap-1">
              <dt className="shrink-0 text-muted-foreground">{label}:</dt>
              <dd className="min-w-0 break-words text-strong">{value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {c.reason && !row.quoted ? <p className="text-xs text-muted-foreground">{c.reason}</p> : null}
      {row.example && row.state !== "live" ? <p className="text-xs text-warning-foreground">This is Selestial&apos;s example price. It isn&apos;t based on your market or your costs.</p> : null}
      {[...c.flags, ...row.tests.failed].map((words) => (
        <p key={words} className="text-xs text-warning-foreground">
          {words}
        </p>
      ))}
      <div className="flex flex-wrap items-center gap-2">
        {row.state !== "live" && !row.quoted ? (
          <Select aria-label={`Price for ${row.name}`} className="w-full sm:w-80" value={chosen} options={options} placeholder="Choose a price" disabled={!isOwner} onValueChange={(value) => set((d) => void (value ? (d.prices[row.template] = value) : delete d.prices[row.template]))} />
        ) : null}
        {row.serviceId ? (
          <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-8" render={<Link href={`/app/services/${row.serviceId}`} />} aria-label={`Edit ${row.name}`}>
            Edit scope and price
            <ArrowUpRight className="size-3.5" aria-hidden />
          </Button>
        ) : null}
      </div>
      <Disclosure variant="plain" title={<span className="text-xs">What it includes, and how the price was tested</span>}>
        <div className="grid gap-2 text-xs text-muted-foreground">
          <p>{row.scope.join(", ") || "Nothing is listed yet."}</p>
          <p>
            {row.tests.passed} of {row.tests.total} price tests passed.
          </p>
          {row.site.map((price) => (
            <p key={price.quote + price.url} className="break-words">
              Your site says “{price.quote}” ({price.words}).{" "}
              <a href={price.url} target="_blank" rel="noopener noreferrer" className="underline">
                See the page
              </a>
            </p>
          ))}
          {row.local?.sources.map((source) => (
            <a key={source.url} href={source.url} target="_blank" rel="noopener noreferrer" className="w-fit break-all underline">
              {source.publisher}, read {source.on}
            </a>
          ))}
        </div>
      </Disclosure>
    </li>
  );
}

// ── Terms ───────────────────────────────────────────────────────────────────────────────

function Question({ row, value, isOwner, set }: { row: Review["questions"][number]; value: Decisions["policies"][string] | undefined; isOwner: boolean; set: Set }) {
  const put = (next: string | number | boolean | null) =>
    set((d) => {
      if (next === null || next === "") delete d.policies[row.key];
      else d.policies[row.key] = next;
    });
  const hint = row.help ?? undefined;
  if (row.type === "bool")
    return (
      <Field label={row.ask} hint={hint}>
        <Select value={value === undefined ? null : value ? "yes" : "no"} options={[{ value: "yes", label: "Yes" }, { value: "no", label: "No" }]} onValueChange={(next) => put(next === null ? null : next === "yes")} disabled={!isOwner} />
      </Field>
    );
  if (row.type === "choice")
    return (
      <Field label={row.ask} hint={hint}>
        <Select value={(value as string | undefined) ?? null} options={(row.choices ?? []).map((choice) => (typeof choice === "string" ? { value: choice, label: choice } : (choice as { value: string; label: string })))} onValueChange={put} disabled={!isOwner} />
      </Field>
    );
  if (row.type === "money")
    return (
      <Field label={row.ask} hint={hint}>
        <CentsField cents={(value as number | undefined) ?? null} onCents={put} disabled={!isOwner} />
      </Field>
    );
  if (row.type === "int")
    return (
      <Field label={row.ask} hint={hint}>
        <StoredNumberField number={(value as number | undefined) ?? null} onNumber={put} min={0} disabled={!isOwner} />
      </Field>
    );
  return (
    <Field label={row.ask} hint={hint}>
      {row.type === "longtext" ? <TextArea rows={2} maxLength={1000} value={(value as string | undefined) ?? ""} onChange={(event) => put(event.target.value)} disabled={!isOwner} /> : <TextInput maxLength={300} value={(value as string | undefined) ?? ""} onChange={(event) => put(event.target.value)} disabled={!isOwner} />}
    </Field>
  );
}

function Agreement({ row }: { row: Review["agreements"][number] }) {
  return (
    <Disclosure
      title={
        <span className="flex min-w-0 flex-wrap items-center gap-2 text-sm">
          <span className="min-w-0 break-words text-strong">
            {row.label}, {row.stateName}
          </span>
          {row.approved ? <StatusPill tone="done" label="In use" /> : null}
        </span>
      }
      summary={row.services.join(", ")}
    >
      <div className="grid gap-3">
        {row.open.length ? <p className="text-xs text-warning-foreground">Still open in the text: {row.open.join(", ")}.</p> : null}
        <div className="max-h-96 overflow-auto rounded-xl border border-border bg-(--field-bg) p-4 text-sm" tabIndex={0} role="region" aria-label={`Sample ${row.label} for ${row.stateName}`}>
          <DocumentView markdown={row.sample} />
        </div>
        {row.sources.length ? (
          <div className="grid gap-1 text-xs">
            <p className="font-medium text-strong">Official pages on related rules, if you want to look. This isn&apos;t legal advice.</p>
            {row.sources.map((source) => (
              <p key={source.url} className="text-muted-foreground">
                <a href={source.url} target="_blank" rel="noopener noreferrer" className="text-strong underline">
                  {source.title}
                </a>{" "}
                ({source.authority}). {source.applies} Read {source.retrievedOn}.
              </p>
            ))}
          </div>
        ) : null}
      </div>
    </Disclosure>
  );
}

// ── Hiring ──────────────────────────────────────────────────────────────────────────────

function Hiring({ row, d, isOwner, set }: { row: Review["hiring"][number]; d: Decisions; isOwner: boolean; set: Set }) {
  const choice = d.hiring[row.line];
  const put = (change: Partial<Decisions["hiring"][Line]>) => set((next) => void (next.hiring[row.line] = { ...next.hiring[row.line], ...change }));
  const who = row.line === "residential" ? "home cleaners" : "commercial cleaners";
  return (
    <fieldset className="grid min-w-0 content-start gap-3 rounded-xl border border-border p-3.5" disabled={!isOwner}>
      <legend className="px-1 text-sm font-medium text-strong">{row.title}</legend>
      <Field label={`Are you hiring ${who}?`}>
        <Select
          value={choice.mode}
          onValueChange={(value) => put({ mode: value ?? "private" })}
          options={[
            { value: "opening", label: "Yes, I have openings now" },
            { value: "talent_pool", label: "No openings, but keep a list for later" },
            { value: "private", label: "Not now: keep it private" },
          ]}
        />
      </Field>
      {choice.mode !== "private" ? (
        <>
          <Field label="They would work as" hint="Your own answer. If you aren't sure, ask an accountant or employment lawyer.">
            <Select value={choice.engagement ?? null} onValueChange={(value) => put({ engagement: value ?? undefined })} options={[{ value: "employee", label: "Employees" }, { value: "contractor", label: "Independent contractors" }]} />
          </Field>
          {choice.mode === "opening" ? (
            <Field label="How many openings?">
              <CountField value={choice.openings === undefined ? "" : String(choice.openings)} onChange={(text) => put({ openings: text.trim() === "" ? undefined : Number(text) })} min={1} max={500} noun={["opening", "openings"]} />
            </Field>
          ) : null}
          <Field label="Where they would work">
            <TextInput value={choice.location ?? ""} maxLength={120} onChange={(event) => put({ location: event.target.value || undefined })} />
          </Field>
          <Field label="When">
            <Select value={choice.shift ?? null} emptyLabel="Decide per person" onValueChange={(value) => put({ shift: value ?? undefined })} options={[{ value: "daytime", label: "Daytime" }, { value: "evening", label: "Evenings" }, { value: "overnight", label: "Overnight" }, { value: "flexible", label: "Flexible" }]} />
          </Field>
          <p className="text-xs break-all text-muted-foreground">{row.url.replace(/^https?:\/\//, "")}</p>
        </>
      ) : null}
    </fieldset>
  );
}

// ── The screen ──────────────────────────────────────────────────────────────────────────

export function LaunchReview({ approvedBefore }: { approvedBefore: boolean }) {
  const { companyId } = useCompany();
  const review = useQuery(api.launch.review, { companyId });
  if (review === undefined) return <Skeleton className="mx-auto mt-8 h-96 w-full max-w-4xl rounded-2xl" />;
  return <ReviewForm review={review} approvedBefore={approvedBefore} />;
}

/** The choices, saved shortly after the last change. A newer save from another tab replaces them; an older screen never wins. */
function useDecisions(review: Review) {
  const { companyId } = useCompany();
  const save = useMutation(api.launch.save);
  const [d, setD] = useState<Decisions>(review.decisions);
  const [saved, setSaved] = useState(JSON.stringify(review.decisions));
  const [revision, setRevision] = useState(review.revision);
  const [problem, setProblem] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const now = JSON.stringify(d);
  // Someone saved a newer version elsewhere: this screen shows it. (Adjusted while rendering, so no older frame is seen.)
  if (review.revision > revision && !saving) {
    setRevision(review.revision);
    setD(review.decisions);
    setSaved(JSON.stringify(review.decisions));
    setProblem(null);
  }
  useEffect(() => {
    if (!review.isOwner || now === saved || saving) return;
    const timer = window.setTimeout(async () => {
      setSaving(true);
      try {
        const answer = await save({ companyId, expectedRevision: revision, decisions: JSON.parse(now) as Decisions });
        setRevision(answer.revision);
        setSaved(now);
        setProblem(null);
      } catch (error) {
        setProblem(messageOf(error));
        setSaved(now);
      } finally {
        setSaving(false);
      }
    }, 600);
    return () => window.clearTimeout(timer);
  }, [now, saved, saving, revision, companyId, review.isOwner, save]);
  const set: Set = (change) =>
    setD((before) => {
      const next = structuredClone(before);
      change(next);
      return next;
    });
  return { d, set, problem, settled: !saving && now === saved && review.revision === revision && problem === null };
}

function ReviewForm({ review, approvedBefore }: { review: Review; approvedBefore: boolean }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const approve = useMutation(api.launch.approve);
  const { busy, error, run } = useRun();
  const { d, set, problem, settled } = useDecisions(review);
  const { isOwner } = review;
  const drafted = review.services.filter((row) => row.state !== "live" && !row.quoted);
  const allowed = ALLOW.filter((row) => d.authorize[row.key]);
  const missing = review.missing;
  const canApprove = isOwner && settled && review.revision > 0 && d.lines.length > 0 && d.offered.length > 0 && allowed.length > 0;

  return (
    <Frame
      eyebrow={review.company}
      title={approvedBefore ? "Complete my setup" : "Review and launch"}
      back={approvedBefore ? { label: "Your launch", href: "/app/setup/launch" } : { label: "Your business setup", href: "/app/setup/business" }}
      lead={approvedBefore ? "What you have, beside what would be added or changed. Anything you made, changed or took down stays as you left it unless you choose otherwise here." : "Everything customers and applicants would see, before they see it. Your choices save as you make them, and nothing goes live until you approve at the bottom."}
      aside={isOwner ? <SaveIndicator state={problem ? "attention" : settled ? "saved" : "saving"} detail={problem} /> : null}
    >
      {!isOwner ? <p className="rounded-xl border border-border px-3.5 py-3 text-sm text-muted-foreground">Only the Owner can change or approve this. You can read all of it.</p> : null}

      <Section id="company" title="What you do" lead="Sets which pages, terms and plans are prepared.">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="grid content-start gap-1.5">
            <span id="lines-label" className="text-sm font-medium text-strong">
              You clean
            </span>
            <ChoiceChips aria-labelledby="lines-label" disabled={!isOwner} options={[{ value: "residential", label: "Homes" }, { value: "commercial", label: "Businesses" }]} value={d.lines} onValueChange={(value) => set((next) => { next.lines = value as Line[]; for (const core of review.core) if (value.includes(core.line) && !next.offered.some((id) => core.templates.some((row) => row.id === id))) next.offered.push(...core.templates.map((row) => row.id)); })} />
          </div>
          <Field label="States you work in" hint="Agreement terms depend on the state.">
            <MultiSelect value={d.states} disabled={!isOwner} max={12} options={review.states.map((row) => ({ value: row.code, label: row.name, keywords: [row.code] }))} onValueChange={(value) => set((next) => void (next.states = value))} />
          </Field>
          <Field label="What matters most right now" hint="Moves price suggestions and marketing ideas. Never below your costs.">
            <Select value={d.goal ?? null} emptyLabel="Nothing in particular" options={GOALS} disabled={!isOwner} onValueChange={(value) => set((next) => void (value ? (next.goal = value) : delete next.goal))} />
          </Field>
        </div>
      </Section>

      <Section
        id="services"
        title="Services and prices"
        lead={review.website.readAt ? "Your website, your costs and any published local prices, beside what each service would charge." : "What each service would charge, beside your costs."}
        aside={
          isOwner && drafted.length ? (
            <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => set((next) => void drafted.forEach((row) => (next.prices[row.template] = row.example ? "standard" : "as_drafted")))}>
              Accept every price shown
            </Button>
          ) : null
        }
      >
        {review.core.map((core) => (
          <div key={core.line} className="grid min-w-0 gap-2">
            <h3 id={`offer-${core.line}`} className="text-xs font-semibold text-muted-foreground">
              {nameOf[core.line]}
            </h3>
            <ChoiceChips aria-labelledby={`offer-${core.line}`} density="compact" disabled={!isOwner} options={[...core.templates.map((row) => ({ value: row.id, label: row.label })), ...review.services.filter((row) => row.line === core.line && !core.templates.some((t) => t.id === row.template)).map((row) => ({ value: row.template, label: row.name }))]} value={d.offered} onValueChange={(value) => set((next) => void (next.offered = value))} />
            <ul className="grid min-w-0 gap-2">
              {review.services
                .filter((row) => row.line === core.line)
                .map((row) => (
                  <ServiceRow key={row.template} row={row} isOwner={isOwner} set={set} />
                ))}
            </ul>
          </div>
        ))}
        <p className="text-xs text-muted-foreground">
          Costs come from what you told Selestial you pay and aim for.{" "}
          <Link href="/app/setup/business" className="text-strong underline">
            Change your costs
          </Link>
        </p>
      </Section>

      <Section id="terms" title="Your terms" lead="We filled in common starting answers, with no fees. Change any that aren't yours. They go into every agreement your customers sign, and approving your launch approves them.">
        {review.questions.length ? (
          <div className="grid gap-4 sm:grid-cols-2">
            {review.questions.map((row) => (
              <Question key={row.key} row={row} value={d.policies[row.key]} isOwner={isOwner} set={set} />
            ))}
          </div>
        ) : null}
        <div className="grid gap-2">
          {review.agreements.map((row) => (
            <Agreement key={`${row.docType}:${row.state}`} row={row} />
          ))}
        </div>
      </Section>

      <Section id="pages" title="Pages customers will open">
        {!review.handleFixed ? (
          <Field label="Your public address" hint="Letters, numbers and dashes. It can't change once your pages are live.">
            <TextInput value={d.handle ?? review.handle} maxLength={40} disabled={!isOwner} onChange={(event) => set((next) => void (next.handle = event.target.value.toLowerCase().replace(/[^a-z0-9-]/g, "")))} />
          </Field>
        ) : null}
        <ul className="grid min-w-0 gap-2">
          {review.forms.filter((row) => row.offered).map((row) => (
            <li key={row.line} className="grid gap-0.5 rounded-xl border border-border px-3.5 py-3 text-sm">
              <span className="flex flex-wrap items-center gap-2 font-medium text-strong">
                {row.title}
                {row.live ? <StatusPill tone="done" label="Already live" /> : null}
              </span>
              <span className="text-xs break-all text-muted-foreground">{row.url?.replace(/^https?:\/\//, "") ?? "Its address is shown once this deployment has one."}</span>
              <span className="text-strong">{row.will}.</span>
              {row.why ? <span className="text-xs text-muted-foreground">{row.why}</span> : null}
            </li>
          ))}
        </ul>
      </Section>

      <Section id="hiring" title="Pages applicants will open" lead="Each has its own role and its own form. Nothing is advertised that you haven't said is open.">
        <div className="grid min-w-0 gap-3 lg:grid-cols-2">
          {review.hiring.map((row) => (
            <Hiring key={row.line} row={row} d={d} isOwner={isOwner} set={set} />
          ))}
        </div>
      </Section>

      <Section id="workflows" title="What will run by itself" lead="Each starts only for things that happen after you approve. Agent Controls still decide what waits for your OK.">
        <p className="text-xs text-muted-foreground">
          {review.email.from ? `Customer email is sent under your name, with ${review.email.from} on file as your business address.` : "Customer email waits until your business email address is on file, in Settings."} {review.texting ? "" : "Texts wait until your texting number is approved."}
        </p>
        {!review.plan.customWorkflows ? <p className="text-xs text-warning-foreground">Workflow Builder isn&apos;t on your plan, so the ones marked Workflow are left out. What your agents do themselves still runs.</p> : null}
        <ul className="grid min-w-0 gap-1.5">
          {[...review.workflows.map((row) => ({ key: row.key, title: row.title, area: row.area, does: row.does, messages: row.messages, live: row.live, by: row.by })), ...review.programs.map((row) => ({ key: row.key, title: row.title, area: "Retention", does: row.does, messages: row.messages, live: false, by: "workflow" }))].map((row) => (
            <li key={row.key} className="grid gap-0.5 border-t border-border pt-2 text-sm first:border-t-0 first:pt-0">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-medium text-strong">{row.title}</span>
                <span className="text-xs text-muted-foreground">
                  {row.area}, {row.by === "agent" ? "done by the agent itself" : "Workflow"}
                  {row.live ? ", already live" : ""}
                </span>
              </span>
              <span className="text-xs text-muted-foreground">
                {row.does} {row.by === "agent" ? "" : `${row.messages}.`}
              </span>
            </li>
          ))}
        </ul>
      </Section>

      <Section id="operations" title="How you run the week">
        <div className="grid gap-4 sm:grid-cols-2">
          {d.lines.map((line) => {
            const key = line === "residential" ? "residentialVisitsPerWeek" : "commercialVisitsPerWeek";
            return (
              <Field key={line} label={`${line === "residential" ? "Home" : "Commercial"} visits a week you want to staff for`} hint="For the staffing plan, while you have no visits on record.">
                <CountField value={d.workload[key] === undefined ? "" : String(d.workload[key])} disabled={!isOwner} onChange={(text) => set((next) => void (text.trim() === "" ? delete next.workload[key] : (next.workload[key] = Number(text))))} min={0} max={5000} noun={["visit", "visits"]} />
              </Field>
            );
          })}
          <Field label="Minutes a cleaner has to answer an offer">
            <StoredNumberField number={d.dispatch.offerWindowMinutes} disabled={!isOwner} min={5} max={1440} onNumber={(value) => set((next) => void (value !== null && (next.dispatch.offerWindowMinutes = value)))} />
          </Field>
          <Field label="Minutes kept between visits">
            <StoredNumberField number={d.dispatch.travelBufferMinutes} disabled={!isOwner} min={0} max={240} onNumber={(value) => set((next) => void (value !== null && (next.dispatch.travelBufferMinutes = value)))} />
          </Field>
          <Field label="Where customers email you for help" hint={d.support === "own_inbox" ? "Care reads new email there from now on, never what's already in it." : "Made for you, tested before it's shown, and answered from the same address."}>
            <Select
              value={d.support ?? "selestial"}
              disabled={!isOwner}
              onValueChange={(value) => set((next) => void (next.support = value ?? "selestial"))}
              options={[
                { value: "own_inbox", label: review.support.inboxes[0] ? `Your Gmail, ${(review.support.inboxes.find((row) => row.care) ?? review.support.inboxes[0]).address}` : "Your Gmail (connect it first)", disabled: !review.support.inboxes.length },
                { value: "selestial", label: review.support.made ?? "An address from Selestial" },
              ]}
            />
          </Field>
          <Field label="Who Care brings in for something urgent">
            <Select value={d.escalationMemberId ?? null} emptyLabel="The Owner" disabled={!isOwner} options={review.members.map((row) => ({ value: row.id, label: row.name }))} onValueChange={(value) => set((next) => void (value ? (next.escalationMemberId = value) : delete next.escalationMemberId))} />
          </Field>
        </div>
        {d.lines.includes("residential") ? (
          <p className="text-xs leading-relaxed text-muted-foreground">
            Clean homes? Dispatch has a ready set of rules for them: a day-before check with each cleaner, a reminder, an &ldquo;on your way?&rdquo; and what happens when nobody arrives. See everything it would send first. Nothing changes until you turn it on.{" "}
            <Link href="/app/agents/dispatch/playbook#homes" className="text-strong underline">
              Look at the Residential playbook
            </Link>
          </p>
        ) : null}
        {!review.support.inboxes.length ? (
          <p className="text-xs text-muted-foreground">
            Rather use your own inbox?{" "}
            <Link href="/app/settings/connected-apps" className="text-strong underline">
              Connect Gmail
            </Link>
          </p>
        ) : null}
      </Section>

      {review.takenDown.length ? (
        <Section id="restore" title="You took these down" lead="They stay that way unless you choose them here.">
          <div className="grid gap-2">
            {review.takenDown.map((row) => (
              <CheckboxRow key={row.key} disabled={!isOwner} checked={d.restore.includes(row.key)} onCheckedChange={(on) => set((next) => void (next.restore = on ? [...next.restore, row.key] : next.restore.filter((key) => key !== row.key)))} title={`Bring back: ${row.words}`} />
            ))}
          </div>
        </Section>
      ) : null}

      <Section
        id="allow"
        title="What Selestial may do when you approve"
        lead="Anything you leave off is prepared where it can be, and stays private."
        aside={
          isOwner ? (
            <Button variant="outline" size="sm" className="min-h-11 sm:min-h-8" onClick={() => set((next) => void ALLOW.forEach((row) => (next.authorize[row.key] = allowed.length < ALLOW.length)))}>
              {allowed.length < ALLOW.length ? "Allow all of these" : "Clear all"}
            </Button>
          ) : null
        }
      >
        <div className="grid gap-3 sm:grid-cols-2">
          {ALLOW.map((row) => (
            <CheckboxRow key={row.key} disabled={!isOwner} checked={d.authorize[row.key]} onCheckedChange={(on) => set((next) => void (next.authorize[row.key] = on))} title={row.title} description={row.key === "research" && review.research ? `${row.words} Uses ${review.research.each} Selestial credits a business, ${review.research.most} at most.` : row.words} />
          ))}
        </div>
        <p className="text-xs text-muted-foreground">Ads, social posts, messages to people already on file, hiring decisions and cold outreach aren&apos;t part of this. Each has its own approval.</p>
        {missing.length ? (
          <div className="grid gap-1 rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3.5 py-3 text-sm text-strong">
            <p className="font-medium">You can approve now. These parts wait for an answer:</p>
            <ul className="grid list-disc gap-0.5 pl-5">
              {missing.map((row) => (
                <li key={row.words}>
                  <a href={`#${row.section === "launch" ? "allow" : row.section}`} className="underline-offset-2 hover:underline">
                    {row.words}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <FormError message={error ?? problem} />
        {isOwner ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button
              variant="primary"
              className="min-h-11"
              loading={busy}
              disabled={!canApprove}
              onClick={() =>
                void run(async () => {
                  await approve({ companyId, hash: review.hash });
                  router.push("/app/setup/launch");
                })
              }
            >
              <Rocket className="size-4" aria-hidden />
              {approvedBefore ? "Approve and update" : "Approve and launch"}
            </Button>
            <span className="min-w-0 flex-1 basis-52 text-xs text-muted-foreground">
              {allowed.length ? `${review.pieces} pieces, under ${allowed.length} of ${ALLOW.length} permissions. You can take it back afterwards.` : "Choose at least one permission first."}
            </span>
          </div>
        ) : null}
      </Section>
    </Frame>
  );
}

