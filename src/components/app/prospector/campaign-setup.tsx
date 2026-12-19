"use client";

/**
 * A campaign's four setup screens (docs/prospector/05-campaigns.md §4), saved as the Owner goes so setup resumes
 * where it was after a refresh, another page or the mailbox's sign-in round trip:
 *
 *   1. Who should I contact?        kinds of business, places, roles, exclusions; find them or upload a list
 *   2. Which businesses look right? choose from the ones ready to email, one page at a time
 *   3. What should the email ask for? a walkthrough, a quote or both; the sender; real drafts to read and edit
 *   4. When should Prospector send? limits and timing, how reviews work, and the approval itself
 *
 * "Save draft", "Find businesses", "Prepare emails" and "Approve & start outreach" are separate buttons that say
 * what they do. Only the last authorizes sending, only the Owner sees it, and it is bound on the server to exactly
 * what is on screen.
 */
import { useMutation } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { ArrowLeft, ArrowRight, Building2, CheckCircle2, ExternalLink, Info, RefreshCw, Search, TriangleAlert, Upload, X } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/selection";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { ReadinessList, withReturn } from "./readiness";
import { plural, PROSPECTOR_PATH } from "./shared";
import { UploadList } from "./upload";

export type CampaignView = FunctionReturnType<typeof api.prospectorCampaigns.campaign>;
export type Step = "who" | "which" | "ask" | "when";
const STEPS: { key: Step; title: string }[] = [
  { key: "who", title: "Who should I contact?" },
  { key: "which", title: "Which businesses look right?" },
  { key: "ask", title: "What should the email ask for?" },
  { key: "when", title: "When should Prospector send?" },
];

type CampaignId = Id<"prospectorCampaigns">;

export function CampaignSetup({ campaign, step }: { campaign: CampaignView; step: Step }) {
  const router = useRouter();
  const pathname = usePathname();
  const { companyId } = useCompany();
  const goTo = useMutation(api.prospectorCampaigns.goTo);
  const go = (next: Step) => {
    router.replace(`${pathname}?step=${next}`, { scroll: true });
    if (campaign.canManage) void goTo({ companyId, id: campaign.id, step: next }).catch(() => undefined);
  };
  const index = STEPS.findIndex((s) => s.key === step);
  return (
    <div className="grid gap-5">
      <nav aria-label="Setup steps">
        <ol className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {STEPS.map((s, i) => (
            <li key={s.key}>
              <button
                type="button"
                onClick={() => go(s.key)}
                aria-current={s.key === step ? "step" : undefined}
                className={cn(
                  "flex h-full w-full items-start gap-2 rounded-xl border px-3 py-2.5 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-brand-500",
                  s.key === step ? "border-brand-500/60 bg-brand-500/10 text-strong" : "border-border bg-card text-muted-foreground hover:bg-muted/40",
                )}
              >
                <span className={cn("grid size-5 shrink-0 place-items-center rounded-full text-2xs font-semibold", i < index ? "bg-success/15 text-success-foreground" : s.key === step ? "bg-brand-500 text-white" : "bg-muted text-muted-foreground")}>{i + 1}</span>
                <span className="min-w-0 leading-snug">{s.title}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>
      {step === "who" ? <WhoStep campaign={campaign} onNext={() => go("which")} /> : null}
      {step === "which" ? <WhichStep campaign={campaign} onBack={() => go("who")} onNext={() => go("ask")} /> : null}
      {step === "ask" ? <AskStep campaign={campaign} onBack={() => go("which")} onNext={() => go("when")} /> : null}
      {step === "when" ? <WhenStep campaign={campaign} onBack={() => go("ask")} /> : null}
    </div>
  );
}

function Chips<T extends string>({ options, value, onChange, label }: { options: { key: T; label: string }[]; value: T[]; onChange: (next: T[]) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((option) => {
        const on = value.includes(option.key);
        return (
          <button
            key={option.key}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((v) => v !== option.key) : [...value, option.key])}
            className={cn("rounded-full border px-3 py-1.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-brand-500", on ? "border-brand-500/60 bg-brand-500/12 text-strong" : "border-border bg-background text-foreground hover:bg-muted/50")}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

function Footer({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4">{children}</div>;
}

const splitList = (text: string) => text.split(/[\n,;]+/).map((s) => s.trim()).filter(Boolean);

// ── 1. Who ────────────────────────────────────────────────────────────────────────────────────────────

function WhoStep({ campaign, onNext }: { campaign: CampaignView; onNext: () => void }) {
  const { companyId } = useCompany();
  const save = useMutation(api.prospectorCampaigns.saveWho);
  const find = useMutation(api.prospectorCampaigns.findBusinesses);
  const { busy, error, run } = useRun();
  const initialSource = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("source") === "upload" ? "upload" : campaign.source;
  const [name, setName] = useState(campaign.name);
  const [source, setSource] = useState<"find" | "upload">(initialSource);
  const [targets, setTargets] = useState<string[]>(campaign.targets);
  const [roles, setRoles] = useState<string[]>(campaign.roles);
  const [places, setPlaces] = useState(campaign.places.join(", "));
  const [exclusions, setExclusions] = useState(campaign.exclusions.join("\n"));
  const [count, setCount] = useState(20);
  const per = campaign.estimate.perBusiness;
  const [ceiling, setCeiling] = useState<number>(per !== null ? per * 20 : 0);
  const [authorized, setAuthorized] = useState(false);
  const [found, setFound] = useState(false);
  const discovery = campaign.readiness.checks.find((c) => c.area === "discovery");
  const verification = campaign.readiness.checks.find((c) => c.area === "verification");
  const back = `${PROSPECTOR_PATH}/campaigns/${campaign.id}?step=who`;

  const payload = () => ({ companyId, id: campaign.id, name, source, targets, roles: roles as CampaignView["roles"], places: splitList(places), exclusions: splitList(exclusions) });
  const canSearch = source === "find" ? campaign.readiness.can.find : campaign.readiness.can.verify;

  return (
    <Panel title="1. Who should I contact?">
      <form
        className="grid gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          void run(async () => {
            await save({ ...payload(), next: true });
            onNext();
          });
        }}
      >
        <Field label="Campaign name" hint="Only your team sees it.">
          <TextInput value={name} onChange={(e) => setName(e.target.value)} maxLength={80} required />
        </Field>

        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium text-strong">Where the businesses come from</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {(
              [
                { key: "find", title: "Find businesses", body: "Prospector searches your service area for the kinds of business you choose.", Icon: Search },
                { key: "upload", title: "Upload a CSV", body: "Your own list: a chamber directory, trade show exhibitors, past leads. Uploading costs nothing.", Icon: Upload },
              ] as const
            ).map(({ key, title, body, Icon }) => (
              <label key={key} className={cn("flex cursor-pointer gap-3 rounded-xl border p-3.5 focus-within:outline-2 focus-within:outline-brand-500", source === key ? "border-brand-500/60 bg-brand-500/8" : "border-border bg-background/60")}>
                <input type="radio" name="source" value={key} checked={source === key} onChange={() => setSource(key)} className="sr-only" />
                <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                <span className="grid gap-0.5">
                  <span className="text-sm font-medium text-strong">{title}</span>
                  <span className="text-sm text-muted-foreground">{body}</span>
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="grid gap-2">
          <span className="text-sm font-medium text-strong">Kinds of business</span>
          <Chips label="Kinds of business" options={campaign.options.targets} value={targets} onChange={setTargets} />
        </div>

        <Field label="Cities or ZIP codes to start with" hint="Inside your service area. Separate them with commas. Leave empty for your whole area.">
          <TextInput value={places} onChange={(e) => setPlaces(e.target.value)} placeholder="Baltimore, Towson, 21201" />
        </Field>

        <div className="grid gap-2">
          <span className="text-sm font-medium text-strong">Who to write to</span>
          <Chips label="Roles" options={campaign.options.roles} value={roles} onChange={setRoles} />
          <span className="text-xs text-muted-foreground">Leave empty and Prospector picks the person who usually buys cleaning for that kind of business.</span>
        </div>

        <Field label="Never include" hint="Business names or websites, one per line. Your customers, Sales' accounts and anyone who opted out are always left out.">
          <TextArea rows={3} value={exclusions} onChange={(e) => setExclusions(e.target.value)} placeholder={"Harbor Dental Group\nexample.com"} />
        </Field>

        <div className="grid gap-2 rounded-xl border border-border bg-background/60 p-3.5 text-sm text-muted-foreground">
          <p className="flex items-start gap-2 text-foreground">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden /> Three separate steps, each checked:
          </p>
          <ol className="ml-6 list-decimal space-y-0.5">
            <li>Find the business, and check it fits your strategy and service area.</li>
            <li>Find the person who buys cleaning there.</li>
            <li>Verify their work email address. Nobody is written to at an address that isn&apos;t verified, including addresses from your own list.</li>
          </ol>
        </div>

        {source === "upload" ? (
          <div className="grid gap-3 rounded-xl border border-border p-3.5">
            <UploadList canManage={campaign.canManage} campaignId={campaign.id} />
            {campaign.isOwner ? (
              <SearchAuthorization
                verb="Check my list"
                words="Checking a list researches each business and verifies addresses: those steps use credits."
                per={per}
                count={count}
                setCount={setCount}
                ceiling={ceiling}
                setCeiling={setCeiling}
                authorized={authorized}
                setAuthorized={setAuthorized}
                remaining={campaign.estimate.remaining}
                blocked={canSearch ? null : (verification?.reason ?? "Verifying addresses isn't available yet.")}
                busy={busy}
                done={found}
                onGo={() =>
                  void run(async () => {
                    await save(payload());
                    await find({ companyId, id: campaign.id, count, creditCeiling: ceiling, acknowledged: true });
                    setFound(true);
                  })
                }
              />
            ) : null}
          </div>
        ) : campaign.isOwner ? (
          <SearchAuthorization
            verb="Find businesses"
            words="Searching, finding the buyer and verifying addresses use credits."
            per={per}
            count={count}
            setCount={setCount}
            ceiling={ceiling}
            setCeiling={setCeiling}
            authorized={authorized}
            setAuthorized={setAuthorized}
            remaining={campaign.estimate.remaining}
            blocked={canSearch ? null : `${discovery?.reason ?? "Searching isn't available yet."} You can upload your own list meanwhile.`}
            busy={busy}
            done={found}
            onGo={() =>
              void run(async () => {
                await save(payload());
                await find({ companyId, id: campaign.id, count, creditCeiling: ceiling, acknowledged: true });
                setFound(true);
              })
            }
          />
        ) : (
          <p className="text-sm text-muted-foreground">Only the Owner can start a search, because it uses credits. Save this and they can start it.</p>
        )}
        {discovery && discovery.status !== "ready" && source === "find" ? (
          <p className="text-xs text-muted-foreground">
            {discovery.reason}{" "}
            {discovery.next?.href ? (
              <Link className="font-medium text-brand-300 hover:underline" href={withReturn(discovery.next.href, back)}>
                {discovery.next.label}
              </Link>
            ) : null}
          </p>
        ) : null}

        <FormError message={error} />
        <Footer>
          <Button type="button" variant="outline" disabled={busy || !campaign.canManage} onClick={() => void run(() => save(payload()))}>
            Save draft
          </Button>
          <Button type="submit" loading={busy} disabled={!campaign.canManage}>
            Next: choose businesses <ArrowRight className="size-4" aria-hidden />
          </Button>
        </Footer>
      </form>
    </Panel>
  );
}

function SearchAuthorization(props: {
  verb: string;
  words: string;
  per: number | null;
  count: number;
  setCount: (n: number) => void;
  ceiling: number;
  setCeiling: (n: number) => void;
  authorized: boolean;
  setAuthorized: (b: boolean) => void;
  remaining: number | null;
  blocked: string | null;
  busy: boolean;
  done: boolean;
  onGo: () => void;
}) {
  const { per, count, ceiling } = props;
  if (props.done) {
    return (
      <p className="flex items-start gap-2 rounded-xl border border-success/30 bg-success/8 px-3.5 py-3 text-sm text-foreground">
        <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success-foreground" aria-hidden /> Started. Businesses appear on the next screen as they are checked; none is written to until you approve the campaign.
      </p>
    );
  }
  return (
    <div className="grid gap-3 rounded-xl border border-border bg-background/60 p-3.5">
      <p className="text-sm text-foreground">{props.words}</p>
      {props.blocked ? (
        <p className="flex items-start gap-2 text-sm text-muted-foreground">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />
          {props.blocked}
        </p>
      ) : per === null ? (
        <p className="text-sm text-muted-foreground">The price of these steps isn&apos;t published yet, so a search can&apos;t be authorized. Nothing is estimated in its place.</p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="How many businesses" hint="Up to 100 a search.">
              <TextInput
                type="number"
                inputMode="numeric"
                min={5}
                max={100}
                value={count}
                onChange={(e) => {
                  const n = Math.max(5, Math.min(100, Number(e.target.value) || 5));
                  props.setCount(n);
                  props.setCeiling(n * per);
                  props.setAuthorized(false);
                }}
              />
            </Field>
            <Field label="Most credits to use" hint={`Estimate: about ${per} credits a business, ${(count * per).toLocaleString()} in all.${props.remaining !== null ? ` ${props.remaining.toLocaleString()} left this month.` : ""}`}>
              <TextInput type="number" inputMode="numeric" min={per} value={ceiling} onChange={(e) => (props.setCeiling(Math.max(0, Number(e.target.value) || 0)), props.setAuthorized(false))} />
            </Field>
          </div>
          <label className="flex items-start gap-2 text-sm text-foreground">
            <Checkbox checked={props.authorized} onCheckedChange={props.setAuthorized} aria-label="Authorize these credits" />
            <span>I authorize up to {ceiling.toLocaleString()} credits for this one search. It stops there. Nothing is emailed.</span>
          </label>
          <div>
            <Button type="button" variant="outline" loading={props.busy} disabled={!props.authorized || ceiling < per} onClick={props.onGo}>
              <Search className="size-4" aria-hidden /> {props.verb}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

// ── 2. Which ──────────────────────────────────────────────────────────────────────────────────────────

type Bucket = "ready" | "needs_research" | "duplicate" | "excluded" | "unverifiable";
const BUCKET_ORDER: Bucket[] = ["ready", "needs_research", "duplicate", "excluded", "unverifiable"];

function WhichStep({ campaign, onBack, onNext }: { campaign: CampaignView; onBack: () => void; onNext: () => void }) {
  const { companyId, timezone } = useCompany();
  const [bucket, setBucket] = useState<Bucket | "chosen">("ready");
  const [page, setPage] = useState(0);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [why, setWhy] = useState<string | null>(null);
  const audience = useStableQuery(api.prospectorCampaigns.audience, { companyId, id: campaign.id, page, ...(bucket === "chosen" ? { chosenOnly: true } : { bucket }) });
  const choose = useMutation(api.prospectorCampaigns.choose);
  const exclude = useMutation(api.prospectorCampaigns.exclude);
  const { busy, error, run, setError } = useRun();
  const [notice, setNotice] = useState<string | null>(null);
  // Choosing never reaches past the page on screen.
  const [shown, setShown] = useState(`${bucket}:${page}`);
  if (shown !== `${bucket}:${page}`) {
    setShown(`${bucket}:${page}`);
    setPicked(new Set());
  }
  const rows = audience?.rows ?? [];
  const eligible = rows.filter((r) => r.bucket === "ready" && r.state !== "selected" && r.state !== "enrolled");
  const toggle = (id: string, on: boolean) => setPicked((prev) => {
    const next = new Set(prev);
    if (on) next.add(id);
    else next.delete(id);
    return next;
  });
  const add = (ids: string[]) =>
    run(async () => {
      const result = await choose({ companyId, id: campaign.id, organizationIds: ids as Id<"prospectorOrganizations">[] });
      setPicked(new Set());
      setNotice(`${plural(result.added, "business", "businesses")} added.${result.skippedCount ? ` ${plural(result.skippedCount, "was", "were")} not: ${result.skipped.join(" ")}` : ""}`);
    });
  const leaveOut = (ids: string[], undo = false) =>
    run(async () => {
      await exclude({ companyId, id: campaign.id, organizationIds: ids as Id<"prospectorOrganizations">[], undo });
      setPicked(new Set());
    });
  const dateOf = (at: number) => new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric" }).format(new Date(at));

  return (
    <Panel title="2. Which businesses look right?">
      <div className="grid gap-4">
        <p className="text-sm text-muted-foreground">
          Only businesses ready to email can be chosen: they fit, aren&apos;t your customers or Sales&apos;, haven&apos;t been emailed before, and have a verified work address. {audience ? `${plural(audience.chosen, "business", "businesses")} chosen of ${campaign.schedule.total} allowed.` : ""}
        </p>
        <div role="tablist" aria-label="Businesses by state" className="flex flex-wrap gap-1.5">
          {[...BUCKET_ORDER, "chosen" as const].map((key) => (
            <button
              key={key}
              role="tab"
              type="button"
              aria-selected={bucket === key}
              onClick={() => (setBucket(key), setPage(0), setNotice(null), setError(null))}
              className={cn("rounded-full border px-3 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-brand-500", bucket === key ? "border-brand-500/60 bg-brand-500/12 text-strong" : "border-border bg-background text-foreground hover:bg-muted/50")}
            >
              {key === "chosen" ? "Chosen" : audience?.labels[key] ?? key}
              <span className="ml-1.5 tabular-nums text-muted-foreground">{key === "chosen" ? (audience?.chosen ?? "") : (audience?.counts[key] ?? "")}</span>
            </button>
          ))}
        </div>

        {bucket === "ready" && campaign.canManage ? (
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" disabled={!eligible.length || busy} onClick={() => setPicked(new Set(eligible.map((r) => r.id)))}>
              Select eligible on this page ({eligible.length})
            </Button>
            <Button size="sm" loading={busy} disabled={!picked.size} onClick={() => void add([...picked])}>
              Add to outreach{picked.size ? ` (${picked.size})` : ""}
            </Button>
            {picked.size ? (
              <Button size="sm" variant="ghost" onClick={() => setPicked(new Set())}>
                Clear
              </Button>
            ) : null}
          </div>
        ) : null}
        {notice ? <p className="text-sm text-foreground" role="status">{notice}</p> : null}
        <FormError message={error} />

        {!audience ? (
          <Skeleton className="h-48 rounded-xl" />
        ) : !rows.length ? (
          <p className="rounded-xl border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
            {bucket === "ready" ? (campaign.source === "upload" ? "Nothing ready yet. Upload your list and check it on the first screen." : "Nothing ready yet. Start a search on the first screen, or upload your own list.") : "None here."}
          </p>
        ) : (
          <>
            {/* Desktop: a table. Phones: one card per business. */}
            <div className="hidden overflow-x-auto rounded-xl border border-border md:block">
              <table className="w-full text-left text-sm">
                <caption className="sr-only">Businesses for this campaign</caption>
                <thead className="bg-muted/40 text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="w-10 px-3 py-2">
                      <span className="sr-only">Choose</span>
                    </th>
                    <th scope="col" className="px-3 py-2 font-medium">Business</th>
                    <th scope="col" className="px-3 py-2 font-medium">Buyer</th>
                    <th scope="col" className="px-3 py-2 font-medium">Address check</th>
                    <th scope="col" className="px-3 py-2 font-medium">Why</th>
                    <th scope="col" className="px-3 py-2 font-medium">Source</th>
                    <th scope="col" className="px-3 py-2 font-medium">Next</th>
                    <th scope="col" className="px-3 py-2"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => {
                    const choosable = row.bucket === "ready" && row.state !== "selected" && row.state !== "enrolled";
                    return (
                      <tr key={row.id} className="border-t border-border align-top">
                        <td className="px-3 py-2.5">
                          {choosable && campaign.canManage ? <Checkbox checked={picked.has(row.id)} onCheckedChange={(on) => toggle(row.id, on)} aria-label={`Choose ${row.name}`} /> : row.state === "selected" || row.state === "enrolled" ? <CheckCircle2 className="size-4 text-success-foreground" aria-label="Chosen" /> : null}
                        </td>
                        <td className="px-3 py-2.5">
                          <p className="font-medium text-strong">{row.name}</p>
                          <p className="text-xs text-muted-foreground">
                            {row.place} · {row.siteType}
                            {!row.inPlaces ? " · outside your places" : ""}
                          </p>
                        </td>
                        <td className="px-3 py-2.5 text-foreground">{row.buyer}</td>
                        <td className="px-3 py-2.5">
                          <span className="text-foreground">{row.verification}</span>
                          <p className="text-xs text-muted-foreground">Checked {dateOf(row.checkedAt)}</p>
                        </td>
                        <td className="max-w-56 px-3 py-2.5 text-muted-foreground">{row.fit}</td>
                        <td className="px-3 py-2.5 text-muted-foreground">{row.source}</td>
                        <td className="max-w-48 px-3 py-2.5 text-muted-foreground">{row.next}</td>
                        <td className="px-3 py-2.5">
                          <RowActions row={row} canManage={campaign.canManage} busy={busy} onWhy={() => setWhy(row.id)} onExclude={(undo) => void leaveOut([row.id], undo)} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <ul className="grid gap-2 md:hidden">
              {rows.map((row) => {
                const choosable = row.bucket === "ready" && row.state !== "selected" && row.state !== "enrolled";
                return (
                  <li key={row.id} className="grid gap-2 rounded-xl border border-border bg-background/60 p-3.5">
                    <div className="flex items-start gap-3">
                      {choosable && campaign.canManage ? <Checkbox checked={picked.has(row.id)} onCheckedChange={(on) => toggle(row.id, on)} aria-label={`Choose ${row.name}`} /> : null}
                      <div className="min-w-0">
                        <p className="flex items-center gap-1.5 font-medium text-strong">
                          {row.state === "selected" || row.state === "enrolled" ? <CheckCircle2 className="size-4 text-success-foreground" aria-label="Chosen" /> : <Building2 className="size-4 text-muted-foreground" aria-hidden />}
                          {row.name}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {row.place} · {row.siteType}
                        </p>
                      </div>
                    </div>
                    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                      <dt className="text-muted-foreground">Buyer</dt>
                      <dd className="text-foreground">{row.buyer}</dd>
                      <dt className="text-muted-foreground">Address</dt>
                      <dd className="text-foreground">{row.verification}, checked {dateOf(row.checkedAt)}</dd>
                      <dt className="text-muted-foreground">Why</dt>
                      <dd className="text-foreground">{row.fit}</dd>
                      <dt className="text-muted-foreground">Source</dt>
                      <dd className="text-foreground">{row.source}</dd>
                      <dt className="text-muted-foreground">Next</dt>
                      <dd className="text-foreground">{row.next}</dd>
                    </dl>
                    <RowActions row={row} canManage={campaign.canManage} busy={busy} onWhy={() => setWhy(row.id)} onExclude={(undo) => void leaveOut([row.id], undo)} />
                  </li>
                );
              })}
            </ul>
            {audience.pages > 1 ? (
              <div className="flex items-center justify-between gap-2 text-sm">
                <Button size="sm" variant="outline" disabled={page === 0} onClick={() => setPage(page - 1)}>
                  Previous
                </Button>
                <span className="text-muted-foreground">
                  Page {audience.page + 1} of {audience.pages}
                </span>
                <Button size="sm" variant="outline" disabled={page + 1 >= audience.pages} onClick={() => setPage(page + 1)}>
                  Next
                </Button>
              </div>
            ) : null}
          </>
        )}
        <WhySheet campaignId={campaign.id} organizationId={why} onClose={() => setWhy(null)} />
        <Footer>
          <Button type="button" variant="ghost" onClick={onBack}>
            <ArrowLeft className="size-4" aria-hidden /> Back
          </Button>
          <Button type="button" onClick={onNext} disabled={!audience?.chosen}>
            Next: the email <ArrowRight className="size-4" aria-hidden />
          </Button>
        </Footer>
      </div>
    </Panel>
  );
}

type Row = NonNullable<FunctionReturnType<typeof api.prospectorCampaigns.audience>>["rows"][number];

function RowActions({ row, canManage, busy, onWhy, onExclude }: { row: Row; canManage: boolean; busy: boolean; onWhy: () => void; onExclude: (undo: boolean) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      <Button size="xs" variant="ghost" onClick={onWhy}>
        Why this business?
      </Button>
      {canManage && row.state !== "excluded" && row.bucket !== "excluded" ? (
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => onExclude(false)}>
          Exclude
        </Button>
      ) : null}
      {canManage && (row.state === "excluded" || row.state === "selected") ? (
        <Button size="xs" variant="ghost" disabled={busy} onClick={() => onExclude(true)}>
          {row.state === "excluded" ? "Include again" : "Remove"}
        </Button>
      ) : null}
    </div>
  );
}

function WhySheet({ campaignId, organizationId, onClose }: { campaignId: CampaignId; organizationId: string | null; onClose: () => void }) {
  const { companyId, timezone } = useCompany();
  const why = useStableQuery(api.prospectorCampaigns.why, organizationId ? { companyId, id: campaignId, organizationId: organizationId as Id<"prospectorOrganizations"> } : "skip");
  return (
    <Sheet open={organizationId !== null} onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <SheetPopup side="right" className="max-w-[28rem] bg-card p-0">
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <SheetTitle className="text-sm font-semibold text-strong">{why?.name ?? "Why this business?"}</SheetTitle>
          <Button size="icon-sm" variant="ghost" aria-label="Close" onClick={onClose}>
            <X className="size-4" aria-hidden />
          </Button>
        </div>
        <div className="grid gap-4 overflow-y-auto px-5 py-4 text-sm">
          {!why ? (
            <Skeleton className="h-32 rounded-xl" />
          ) : (
            <>
              <p className="text-foreground">{why.why}</p>
              <p className="text-muted-foreground">{why.next}</p>
              {why.checks.length ? (
                <div className="grid gap-1.5">
                  <p className="font-medium text-strong">Fit checks</p>
                  <ul className="grid gap-1">
                    {why.checks.map((check) => (
                      <li key={check.key} className="flex items-start gap-2">
                        {check.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success-foreground" aria-label="Passed" /> : <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-label="Didn't pass" />}
                        <span className="text-foreground">{check.words}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
              {why.facts.length ? (
                <div className="grid gap-1.5">
                  <p className="font-medium text-strong">What research found</p>
                  <ul className="grid gap-1.5">
                    {why.facts.map((fact, i) => (
                      <li key={i} className="text-foreground">
                        {fact.statement}
                        <span className="block text-xs text-muted-foreground">
                          {fact.source}, {new Intl.DateTimeFormat("en-US", { timeZone: timezone, month: "short", day: "numeric", year: "numeric" }).format(new Date(fact.at))}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : (
                <p className="text-muted-foreground">No business-specific facts yet, so its email would open in general terms and wait for a person to read it.</p>
              )}
              {why.contact ? (
                <div className="grid gap-1">
                  <p className="font-medium text-strong">The contact</p>
                  <p className="text-foreground">{[why.contact.name, why.contact.title].filter(Boolean).join(", ") || "Name not known"}</p>
                  {why.contact.source ? <p className="text-xs text-muted-foreground">{why.contact.source}</p> : null}
                </div>
              ) : null}
            </>
          )}
        </div>
      </SheetPopup>
    </Sheet>
  );
}

// ── 3. Ask ────────────────────────────────────────────────────────────────────────────────────────────

function AskStep({ campaign, onBack, onNext }: { campaign: CampaignView; onBack: () => void; onNext: () => void }) {
  const { companyId } = useCompany();
  const saveAsk = useMutation(api.prospectorCampaigns.saveAsk);
  const prepare = useMutation(api.prospectorCampaigns.prepareDrafts);
  const drafts = useStableQuery(api.prospectorCampaigns.drafts, { companyId, id: campaign.id });
  const { busy, error, run } = useRun();
  const [ask, setAsk] = useState(campaign.ask);
  const [guidance, setGuidance] = useState(campaign.guidance);
  const [problems, setProblems] = useState<string[]>([]);
  const back = `${PROSPECTOR_PATH}/campaigns/${campaign.id}?step=ask`;
  const walkLabel = campaign.walkthroughs.ok ? "Schedule a walkthrough" : "Request a walkthrough";
  const dirty = ask !== campaign.ask || guidance.trim() !== campaign.guidance;
  const sending = campaign.readiness.checks.find((c) => c.area === "sending");

  const prepareEmails = (regenerate = false) =>
    run(async () => {
      if (dirty) await saveAsk({ companyId, id: campaign.id, ask, guidance });
      const result = await prepare({ companyId, id: campaign.id, regenerate });
      setProblems(result.problems);
    });

  return (
    <Panel title="3. What should the email ask for?">
      <div className="grid gap-5">
        <fieldset className="grid gap-2">
          <legend className="mb-1 text-sm font-medium text-strong">The one thing each email asks for</legend>
          <div className="grid gap-2 sm:grid-cols-3">
            {(
              [
                { key: "walkthrough", title: walkLabel, body: campaign.walkthroughs.ok ? `They choose a ${campaign.walkthroughs.durationMinutes}-minute time from your walkthrough hours.` : "They send a request and your team replies with times." },
                { key: "quote", title: "Request a quote", body: "They describe the site and how often; Sales prepares the quote. No price is ever stated in the email." },
                { key: "both", title: "Both", body: `${walkLabel}, with a quote request as the other way to answer.` },
              ] as const
            ).map((option) => (
              <label key={option.key} className={cn("flex cursor-pointer flex-col gap-1 rounded-xl border p-3.5 focus-within:outline-2 focus-within:outline-brand-500", ask === option.key ? "border-brand-500/60 bg-brand-500/8" : "border-border bg-background/60")}>
                <input type="radio" name="ask" className="sr-only" checked={ask === option.key} onChange={() => setAsk(option.key)} />
                <span className="text-sm font-medium text-strong">{option.title}</span>
                <span className="text-sm text-muted-foreground">{option.body}</span>
              </label>
            ))}
          </div>
          {!campaign.walkthroughs.ok && ask !== "quote" ? (
            <p className="flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
              <Info className="size-4 shrink-0" aria-hidden /> {campaign.walkthroughs.why}{" "}
              <Link className="font-medium text-brand-300 hover:underline" href={withReturn(`${PROSPECTOR_PATH}/walkthroughs`, back)}>
                Set up walkthroughs
              </Link>
            </p>
          ) : null}
        </fieldset>

        <div className="grid gap-1.5 rounded-xl border border-border bg-background/60 p-3.5 text-sm">
          <p className="font-medium text-strong">Sent from</p>
          {campaign.mailbox ? (
            <p className="text-foreground">
              {campaign.senderName || "Your business"} &lt;{campaign.mailbox.address}&gt; {campaign.mailbox.ok ? null : <span className="text-warning-foreground">· {campaign.mailbox.words}</span>}
            </p>
          ) : (
            <p className="text-muted-foreground">No outreach Gmail connected yet.</p>
          )}
          {sending && sending.status !== "ready" && sending.next?.href ? (
            <Link className="w-fit font-medium text-brand-300 hover:underline" href={withReturn(sending.next.href, back)}>
              {sending.next.label}
            </Link>
          ) : null}
          <p className="text-xs text-muted-foreground">Replies come back to that inbox, in the same thread. Every email carries your business name, postal address and a one-click opt-out.</p>
        </div>

        <Field label="Anything Prospector should keep in mind?" hint="Plain English. For example: Focus on after-hours cleaning. Don't mention discounts.">
          <TextArea rows={3} value={guidance} maxLength={500} onChange={(e) => setGuidance(e.target.value)} />
        </Field>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" loading={busy} disabled={!campaign.canManage} onClick={() => void prepareEmails(false)}>
            Prepare emails
          </Button>
          {dirty ? (
            <Button type="button" variant="outline" disabled={busy || !campaign.canManage} onClick={() => void run(() => saveAsk({ companyId, id: campaign.id, ask, guidance }))}>
              Save draft
            </Button>
          ) : null}
          {drafts?.preview ? (
            <>
              {drafts.preview.walkthrough ? (
                <Button size="sm" variant="ghost" render={<a href={drafts.preview.walkthrough.url} target="_blank" rel="noreferrer noopener" />}>
                  <ExternalLink className="size-4" aria-hidden /> Open walkthrough page as recipient
                </Button>
              ) : null}
              {drafts.preview.quote ? (
                <Button size="sm" variant="ghost" render={<a href={drafts.preview.quote} target="_blank" rel="noreferrer noopener" />}>
                  <ExternalLink className="size-4" aria-hidden /> Open quote page as recipient
                </Button>
              ) : null}
            </>
          ) : null}
        </div>
        {problems.length ? (
          <ul className="grid gap-1 text-sm text-muted-foreground">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        ) : null}
        <FormError message={error} />

        <div className="grid gap-3">
          {drafts?.emails.length ? (
            drafts.emails.map((email) => <DraftCard key={email.organizationId} campaign={campaign} email={email} />)
          ) : drafts ? (
            <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">Prepare emails to read real drafts for the businesses you chose. Preparing sends nothing.</p>
          ) : (
            <Skeleton className="h-40 rounded-xl" />
          )}
        </div>

        <Footer>
          <Button type="button" variant="ghost" onClick={onBack}>
            <ArrowLeft className="size-4" aria-hidden /> Back
          </Button>
          <Button type="button" disabled={busy} onClick={() => void run(async () => {
            if (dirty) await saveAsk({ companyId, id: campaign.id, ask, guidance, next: true });
            onNext();
          })}>
            Next: when to send <ArrowRight className="size-4" aria-hidden />
          </Button>
        </Footer>
      </div>
    </Panel>
  );
}

type Draft = NonNullable<FunctionReturnType<typeof api.prospectorCampaigns.drafts>>["emails"][number];

function DraftCard({ campaign, email }: { campaign: CampaignView; email: Draft }) {
  const { companyId } = useCompany();
  const edit = useMutation(api.prospectorCampaigns.editDraft);
  const prepare = useMutation(api.prospectorCampaigns.prepareDrafts);
  const chooseFirst = useMutation(api.prospectorCampaigns.chooseFirst);
  const exclude = useMutation(api.prospectorCampaigns.exclude);
  const { busy, error, run } = useRun();
  const [editing, setEditing] = useState(false);
  const [parts, setParts] = useState(email.parts);
  const [showWhy, setShowWhy] = useState(false);
  const [from, setFrom] = useState(email.parts);
  if (from !== email.parts) {
    setFrom(email.parts);
    setParts(email.parts);
  }
  const organizationId = email.organizationId as Id<"prospectorOrganizations">;
  return (
    <article className={cn("grid gap-3 rounded-2xl border bg-card p-4", email.first ? "border-brand-500/50" : "border-border")} aria-label={`Email to ${email.business}`}>
      <div className="flex flex-wrap items-center gap-2">
        {email.first ? (
          <Badge variant="info" size="sm">
            First email: the one you approve
          </Badge>
        ) : null}
        {email.needsReview ? (
          <Badge variant="warning" size="sm">
            Needs review
          </Badge>
        ) : null}
        {email.edited ? (
          <Badge variant="outline" size="sm">
            Edited
          </Badge>
        ) : null}
        {email.stale ? (
          <Badge variant="outline" size="sm">
            Written before your last change
          </Badge>
        ) : null}
        <span className={cn("text-xs", email.words < 60 || email.words > 100 ? "text-warning-foreground" : "text-muted-foreground")}>
          {email.words} words{email.words < 60 || email.words > 100 ? " · aim for 60 to 100" : ""}
        </span>
      </div>
      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
        <dt className="text-muted-foreground">To</dt>
        <dd className="min-w-0 truncate text-foreground">
          {[email.recipient?.name, email.recipient?.title].filter(Boolean).join(", ")} {email.recipient?.email ? `<${email.recipient.email}>` : ""} · {email.business}
        </dd>
        <dt className="text-muted-foreground">From</dt>
        <dd className="min-w-0 truncate text-foreground">{email.sender ?? "Connect your outreach Gmail"}</dd>
        <dt className="text-muted-foreground">Subject</dt>
        <dd className="text-strong">{email.subject}</dd>
      </dl>
      {editing ? (
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void run(async () => {
              await edit({ companyId, id: campaign.id, organizationId, ...parts });
              setEditing(false);
            });
          }}
        >
          <Field label="Subject">
            <TextInput value={parts.subject} maxLength={90} onChange={(e) => setParts({ ...parts, subject: e.target.value })} />
          </Field>
          <Field label="Opening" hint="Why you're writing to them in particular.">
            <TextArea rows={2} value={parts.opening} onChange={(e) => setParts({ ...parts, opening: e.target.value })} />
          </Field>
          <Field label="What you offer">
            <TextArea rows={2} value={parts.offer} onChange={(e) => setParts({ ...parts, offer: e.target.value })} />
          </Field>
          <Field label="Closing" hint="The greeting, the links, your signature, postal address and opt-out are added for you.">
            <TextArea rows={2} value={parts.closing} onChange={(e) => setParts({ ...parts, closing: e.target.value })} />
          </Field>
          <FormError message={error} />
          <div className="flex gap-2">
            <Button type="submit" size="sm" loading={busy}>
              Save edit
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => (setEditing(false), setParts(email.parts))}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <pre className="max-h-[28rem] overflow-auto whitespace-pre-wrap break-words rounded-xl border border-border bg-background/70 p-3.5 font-sans text-sm leading-relaxed text-foreground">{email.body}</pre>
      )}
      {email.needsReview ? <p className="text-sm text-warning-foreground">{email.needsReview}</p> : null}
      {email.problems.length ? <p className="text-sm text-destructive-foreground">{email.problems.join(" ")}</p> : null}
      {!editing ? <FormError message={error} /> : null}
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="ghost" onClick={() => setShowWhy(!showWhy)} aria-expanded={showWhy}>
          Why this email?
        </Button>
        {campaign.canManage ? (
          <>
            <Button size="sm" variant="ghost" onClick={() => setEditing(true)} disabled={editing}>
              Edit
            </Button>
            <Button size="sm" variant="ghost" loading={busy} onClick={() => void run(() => prepare({ companyId, id: campaign.id, organizationId, regenerate: true }))}>
              <RefreshCw className="size-4" aria-hidden /> Write again
            </Button>
            {!email.first ? (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => chooseFirst({ companyId, id: campaign.id, organizationId }))}>
                Review this one first
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => exclude({ companyId, id: campaign.id, organizationIds: [organizationId] }))}>
              Exclude this business
            </Button>
          </>
        ) : null}
      </div>
      {showWhy ? (
        <div className="grid gap-1.5 rounded-xl border border-border bg-background/60 p-3.5 text-sm">
          <p className="text-foreground">{email.why}</p>
          {email.facts.length ? (
            <ul className="grid gap-1 text-muted-foreground">
              {email.facts.map((fact, i) => (
                <li key={i}>
                  “{fact.statement}” · {fact.source}
                </li>
              ))}
            </ul>
          ) : null}
          <p className="text-xs text-muted-foreground">Written by {email.writer === "ai" ? "Prospector's writer" : "Prospector's rules writer"} from your approved services and claims only. It states no price, discount or guarantee, and the links are made by Selestial, never written by the writer.</p>
        </div>
      ) : null}
    </article>
  );
}

// ── 4. When ───────────────────────────────────────────────────────────────────────────────────────────

function nextWindowLabel(now: number, timezone: string, startHour: number, endHour: number): string {
  // The next weekday morning (or now, inside today's hours) in the company's zone: the earliest a first email could go.
  const parts = (at: number) => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "short", hour: "numeric", hour12: false }).formatToParts(new Date(at)).map((p) => [p.type, p.value]));
  for (let h = 0; h < 24 * 8; h += 1) {
    const at = now + h * 3600_000;
    const p = parts(at);
    const hour = Number(p.hour) % 24;
    if (p.weekday === "Sat" || p.weekday === "Sun") continue;
    if (h === 0 && hour >= startHour && hour < endHour) return `as soon as it's approved (within today's sending hours, ${timezone.replace(/_/g, " ")})`;
    if (hour === startHour) {
      const label = new Intl.DateTimeFormat("en-US", { timeZone: timezone, weekday: "long", hour: "numeric", minute: "2-digit", timeZoneName: "short" }).format(new Date(at - (new Date(at).getMinutes() * 60_000)));
      return label;
    }
  }
  return "the next weekday morning";
}

function WhenStep({ campaign, onBack }: { campaign: CampaignView; onBack: () => void }) {
  const { companyId, timezone } = useCompany();
  const router = useRouter();
  const saveWhen = useMutation(api.prospectorCampaigns.saveWhen);
  const launch = useMutation(api.prospectorCampaigns.launch);
  const { busy, error, run } = useRun();
  const [s, setS] = useState(campaign.schedule);
  const [reviewMode, setReviewMode] = useState(campaign.reviewMode);
  const [keep, setKeep] = useState(campaign.keepFinding);
  const [saved, setSaved] = useState(false);
  const dirty = JSON.stringify(s) !== JSON.stringify(campaign.schedule) || reviewMode !== campaign.reviewMode || JSON.stringify(keep) !== JSON.stringify(campaign.keepFinding);
  const num = (value: string, min: number, max: number) => Math.max(min, Math.min(max, Math.round(Number(value) || min)));
  const setFollowUps = (n: number) => setS({ ...s, followUps: n, followUpDays: [3, 7, 12].slice(0, n).map((d, i) => s.followUpDays[i] ?? d) });
  const [openedAt] = useState(() => Date.now());
  const nextWindow = useMemo(() => nextWindowLabel(openedAt, timezone, s.sendStartHour, s.sendEndHour), [openedAt, timezone, s.sendStartHour, s.sendEndHour]);
  const save = () => run(async () => {
    await saveWhen({ companyId, id: campaign.id, schedule: s, reviewMode, keepFinding: keep });
    setSaved(true);
  });
  const back = `${PROSPECTOR_PATH}/campaigns/${campaign.id}?step=when`;

  return (
    <div className="grid gap-5">
      <Panel title="4. When should Prospector send?">
        <div className="grid gap-5">
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="New businesses a day" hint="First emails, per sending inbox. 15 is a careful start.">
              <TextInput type="number" inputMode="numeric" min={1} max={50} value={s.dailyNew} onChange={(e) => setS({ ...s, dailyNew: num(e.target.value, 1, 50) })} />
            </Field>
            <Field label="Businesses in this campaign" hint="It stops adding new ones at this many.">
              <TextInput type="number" inputMode="numeric" min={1} max={500} value={s.total} onChange={(e) => setS({ ...s, total: num(e.target.value, 1, 500) })} />
            </Field>
            <Field label="Monthly credit limit" hint={campaign.estimate.remaining !== null ? `${campaign.estimate.remaining.toLocaleString()} left this month.` : undefined}>
              <TextInput type="number" inputMode="numeric" min={0} max={5000} value={s.monthlyCreditCap} onChange={(e) => setS({ ...s, monthlyCreditCap: num(e.target.value, 0, 5000) })} />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Follow-ups if nobody replies">
              <TextInput type="number" inputMode="numeric" min={0} max={3} value={s.followUps} onChange={(e) => setFollowUps(num(e.target.value, 0, 3))} />
            </Field>
            {s.followUpDays.map((days, i) => (
              <Field key={i} label={`Follow-up ${i + 1}: business days after the last email`}>
                <TextInput type="number" inputMode="numeric" min={1} max={21} value={days} onChange={(e) => setS({ ...s, followUpDays: s.followUpDays.map((d, j) => (j === i ? num(e.target.value, 1, 21) : d)) })} />
              </Field>
            ))}
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Send from (hour, recipient's time)" hint="Weekdays only, in each business's own time zone.">
              <TextInput type="number" inputMode="numeric" min={6} max={20} value={s.sendStartHour} onChange={(e) => setS({ ...s, sendStartHour: num(e.target.value, 6, 20) })} />
            </Field>
            <Field label="Until (hour)">
              <TextInput type="number" inputMode="numeric" min={7} max={21} value={s.sendEndHour} onChange={(e) => setS({ ...s, sendEndHour: num(e.target.value, 7, 21) })} />
            </Field>
          </div>
          <p className="text-sm text-muted-foreground">
            The earliest a first email could go after you approve: {nextWindow}. Follow-ups wait their business days and stop the moment someone replies, opts out, bounces, asks for a quote or walkthrough, or Sales takes the account.
          </p>

          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium text-strong">How emails are reviewed</legend>
            {(
              [
                { key: "first_then_limits", title: "Approve the first email, then send within my limits", body: "You read and approve the first email now. The rest go within the limits above. Any email that needs a person still waits for one." },
                { key: "every_email", title: "Review every email", body: "Each first email and follow-up waits in Approvals until you approve it." },
              ] as const
            ).map((option) => (
              <label key={option.key} className={cn("flex cursor-pointer flex-col gap-0.5 rounded-xl border p-3.5 focus-within:outline-2 focus-within:outline-brand-500", reviewMode === option.key ? "border-brand-500/60 bg-brand-500/8" : "border-border bg-background/60")}>
                <input type="radio" name="review" className="sr-only" checked={reviewMode === option.key} onChange={() => setReviewMode(option.key)} />
                <span className="text-sm font-medium text-strong">{option.title}</span>
                <span className="text-sm text-muted-foreground">{option.body}</span>
              </label>
            ))}
          </fieldset>

          <div className="grid gap-2 rounded-xl border border-border bg-background/60 p-3.5">
            <label className="flex items-start gap-2 text-sm text-foreground">
              <Checkbox checked={keep.on} onCheckedChange={(on) => setKeep({ ...keep, on })} aria-label="Keep finding matches" />
              <span>
                <span className="font-medium text-strong">Keep finding matches</span> (optional). Once a week, Prospector searches for up to
                <input
                  aria-label="New matches a week"
                  type="number"
                  min={1}
                  max={50}
                  value={keep.weeklyTarget}
                  onChange={(e) => setKeep({ ...keep, weeklyTarget: num(e.target.value, 1, 50) })}
                  className="mx-1.5 inline-block w-16 rounded-md border border-border bg-background px-2 py-0.5 text-sm"
                />
                new businesses and adds the ones ready to email to this campaign, within its total and your monthly credit limit. Each weekly search uses credits. Only the Owner can turn this on.
              </span>
            </label>
          </div>

          <p className="flex items-start gap-2 text-sm text-muted-foreground">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
            After you approve, changing the email, the ask, the businesses chosen, or raising a limit pauses the campaign until you approve the new version. Lowering a limit or leaving a business out applies at once.
          </p>
          <FormError message={error} />
          <Footer>
            <Button type="button" variant="ghost" onClick={onBack}>
              <ArrowLeft className="size-4" aria-hidden /> Back
            </Button>
            <Button type="button" variant="outline" loading={busy} disabled={!campaign.canManage || !dirty} onClick={() => void save()}>
              {saved && !dirty ? "Saved" : "Save draft"}
            </Button>
          </Footer>
        </div>
      </Panel>

      <Panel title="Review and approve">
        <div className="grid gap-4">
          <ReadinessList readiness={campaign.readiness} back={back} compact />
          {campaign.otherLive ? (
            <p className="text-sm text-warning-foreground">
              “{campaign.otherLive.name}” is running. Only one campaign sends at a time: pause and archive it first.
            </p>
          ) : null}
          {campaign.review.blockers.length ? (
            <ul className="grid gap-1 text-sm text-foreground">
              {campaign.review.blockers.map((b) => (
                <li key={b} className="flex items-start gap-2">
                  <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden /> {b}
                </li>
              ))}
            </ul>
          ) : null}
          {dirty ? <p className="text-sm text-muted-foreground">Save your changes above before approving.</p> : null}
          {campaign.isOwner ? (
            <div className="grid gap-2">
              <Button
                size="lg"
                className="w-fit"
                loading={busy}
                disabled={dirty || campaign.review.blockers.length > 0 || !campaign.readiness.can.send || campaign.otherLive !== null}
                onClick={() =>
                  void run(async () => {
                    await launch({ companyId, id: campaign.id, hash: campaign.review.hash });
                    router.replace(`${PROSPECTOR_PATH}/campaigns/${campaign.id}`);
                  })
                }
              >
                Approve &amp; start outreach
              </Button>
              <p className="text-sm text-foreground">{campaign.review.words}</p>
              <p className="text-xs text-muted-foreground">
                Approving covers exactly the email, sender, links, businesses and limits shown here{reviewMode === "every_email" ? ", and every other email still waits for you" : ""}. Each email is checked again just before it goes.
              </p>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Only the Owner approves a campaign. Everything here is saved for them to review.</p>
          )}
        </div>
      </Panel>
    </div>
  );
}
