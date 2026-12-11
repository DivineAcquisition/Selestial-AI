"use client";

/**
 * Step 1 of Move to Selestial, in three parts:
 *  1. Where your data is now: Jobber, Housecall Pro, BookingKoala, Launch27, ZenMaid, or other software or CSV.
 *  2. What to bring over: clients, properties, services and upcoming work first; cleaners, recurring schedules,
 *     quotes and invoices after, each with what Selestial really does with it.
 *  3. Export your files: short numbered steps per dataset, who can do it, whether the file downloads or arrives
 *     by email, and the platform's own help page, with the date the steps were checked.
 *
 * This flow is the only place in Selestial where these platforms are named. They are sources to move from,
 * never integrations, and no connection to them is offered here. Selestial never asks for their passwords.
 */
import { useQuery } from "convex/react";
import Link from "next/link";

import { ArrowDown, ExternalLink, Check, Clock, Download, Info, Mail, ShieldCheck, Sparkles, Upload } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { CHOOSABLE, DATASET_INFO, DATASETS, FIRST_DATASETS, guideFor, IMPORT_LABEL, NO_PASSWORDS, SOURCE_CARDS, wantsFor, type Dataset, type ImportLevel, type Source } from "../../../../convex/lib/migration/sources";
import { useMigration } from "./context";
import { StepHeading } from "./parts";

export const EXPORT_GUIDE_ID = "export-guide";

const reviewedOn = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });

const LEVEL_VARIANT: Record<ImportLevel, "success" | "info" | "warning" | "secondary"> = { imports: "success", imports_held: "success", review: "warning", reference: "info", not_imported: "secondary" };

/** The datasets the owner chose, or the four to start with when they haven't chosen yet. */
export function chosenDatasets(saved: readonly Dataset[] | null): Dataset[] {
  return saved && saved.length ? DATASETS.filter((d) => saved.includes(d)) : [...FIRST_DATASETS];
}

export function SourceStep() {
  const { view, save, go, locked } = useMigration();
  const chosen = view.migration.source;
  const datasets = chosenDatasets(view.migration.datasets);
  const listed = chosen && (CHOOSABLE as readonly string[]).includes(chosen) ? chosen : chosen === "spreadsheet" ? "other" : null;

  const toggle = (dataset: Dataset) => {
    const next = datasets.includes(dataset) ? datasets.filter((d) => d !== dataset) : [...datasets, dataset];
    void save({ datasets: next, wants: wantsFor(next) });
  };

  return (
    <div className="grid min-w-0 gap-7 [&>*]:min-w-0">
      <StepHeading eyebrow="Step 1 of 6" title="Where is your data now?" lead="Choose the software you're moving from. You'll see how to export each kind of record, then upload the files. You can add files from more than one place." />

      <div className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3" role="radiogroup" aria-label="Where your data is now">
        {CHOOSABLE.map((id) => {
          const card = SOURCE_CARDS[id];
          const selected = listed === id;
          return (
            <button
              key={id}
              type="button"
              role="radio"
              aria-checked={selected}
              disabled={locked}
              onClick={() => void save({ source: id, ...(view.migration.datasets ? {} : { datasets: [...FIRST_DATASETS], wants: wantsFor(FIRST_DATASETS) }) })}
              className={cn(
                "group grid content-start gap-2.5 rounded-2xl border p-4 text-left transition-colors focus-visible:outline-2 focus-visible:outline-brand-500 motion-reduce:transition-none",
                selected ? "border-brand-500 bg-brand-500/[0.06] shadow-[0_0_0_1px_var(--color-brand-500)]" : "border-border bg-card hover:border-brand-500/40 hover:bg-muted/40",
              )}
            >
              <span className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 font-semibold text-strong">
                  <SourceMark id={id} />
                  {card.name}
                </span>
                {selected ? (
                  <span className="grid size-5 place-items-center rounded-full bg-brand-500 text-white" aria-hidden>
                    <Check className="size-3" />
                  </span>
                ) : null}
              </span>
              <span className="text-xs text-muted-foreground">{card.summary}</span>
              <span className="flex flex-wrap gap-1.5">
                <Badge variant="outline">CSV export</Badge>
                {card.verifiedFrom ? (
                  <Badge variant="success">
                    <ShieldCheck className="size-3" aria-hidden />
                    Steps checked {reviewedOn(card.verifiedFrom.checkedOn)}
                  </Badge>
                ) : card.reviewed ? (
                  <Badge variant="secondary">General steps</Badge>
                ) : null}
              </span>
            </button>
          );
        })}
      </div>

      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
        <Sparkles className="size-3.5 text-brand-300" aria-hidden />
        Rather have our team prepare it with you?
        <button type="button" disabled={locked} onClick={() => void save({ source: "assisted" })} className={cn("font-medium underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500", chosen === "assisted" ? "text-strong" : "text-brand-300")}>
          {chosen === "assisted" ? "Help from Selestial is chosen" : "Choose help from Selestial"}
        </button>
      </p>

      {chosen === "assisted" ? <Assisted /> : null}

      {listed ? (
        <>
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-muted/30 p-3">
            <p className="mr-auto text-sm text-strong">
              Moving from <span className="font-semibold">{SOURCE_CARDS[listed].name}</span>
            </p>
            <Button variant="outline" size="sm" onClick={() => document.getElementById(EXPORT_GUIDE_ID)?.scrollIntoView({ behavior: "smooth", block: "start" })}>
              <ArrowDown aria-hidden />
              View export guide
            </Button>
            <Button variant="primary" size="sm" onClick={() => void go("files")}>
              <Upload aria-hidden />
              Upload a file
            </Button>
          </div>
          <LegacyConnection source={listed} />
          <Datasets source={listed} datasets={datasets} toggle={toggle} locked={locked} />
          <ExportGuide source={listed} datasets={datasets} />
        </>
      ) : null}
    </div>
  );
}

function Datasets({ source, datasets, toggle, locked }: { source: Source; datasets: Dataset[]; toggle: (d: Dataset) => void; locked: boolean }) {
  const row = (list: readonly Dataset[]) => (
    <div className="flex flex-wrap gap-2" role="group">
      {list.map((dataset) => {
        const on = datasets.includes(dataset);
        const info = DATASET_INFO[dataset];
        return (
          <button key={dataset} type="button" aria-pressed={on} disabled={locked} onClick={() => toggle(dataset)} className={cn("inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-xs font-medium focus-visible:outline-2 focus-visible:outline-brand-500", on ? "border-brand-500 bg-brand-500/10 text-strong" : "border-border text-muted-foreground hover:bg-muted")}>
            {on ? <Check className="size-3" aria-hidden /> : null}
            {info.label}
            <span className={cn("rounded-full px-1.5 py-px text-[10px]", info.level === "imports" || info.level === "imports_held" ? "bg-success/15 text-success-foreground" : info.level === "review" ? "bg-warning/15 text-warning-foreground" : "bg-muted text-strong")}>{IMPORT_LABEL[info.level]}</span>
          </button>
        );
      })}
    </div>
  );
  return (
    <section className="grid gap-3 border-t border-border pt-6" aria-labelledby="bring-heading">
      <div className="grid gap-0.5">
        <h3 id="bring-heading" className="text-sm font-semibold text-strong">
          What do you want to bring over from {SOURCE_CARDS[source].name}?
        </h3>
        <p className="text-xs text-muted-foreground">Start with the essentials. Each label says what Selestial does with it; nothing is imported until you review and confirm.</p>
      </div>
      {row(FIRST_DATASETS)}
      <p className="text-xs font-medium text-strong">More you can bring</p>
      {row(DATASETS.filter((d) => !FIRST_DATASETS.includes(d)))}
    </section>
  );
}

function ExportGuide({ source, datasets }: { source: Source; datasets: Dataset[] }) {
  const card = SOURCE_CARDS[source];
  return (
    <section id={EXPORT_GUIDE_ID} className="grid scroll-mt-24 gap-4 border-t border-border pt-6" aria-labelledby="guide-heading">
      <div className="grid gap-1">
        <h3 id="guide-heading" className="text-sm font-semibold text-strong">
          Export your files{source === "other" ? "" : ` from ${card.name}`}
        </h3>
        <p className="text-xs text-muted-foreground">
          {card.reviewed ? `Steps last reviewed ${reviewedOn(card.reviewed)} against ${card.name}'s help center. Menus change; if a step doesn't match, the help link has the current version.` : "Any CSV with a header row works. Templates with the columns Selestial reads are on the next step."}
        </p>
        <p className="flex gap-1.5 text-xs text-strong">
          <ShieldCheck className="mt-0.5 size-3.5 shrink-0 text-success" aria-hidden />
          {NO_PASSWORDS}
        </p>
      </div>
      {!datasets.length ? <p className="text-xs text-muted-foreground">Choose at least one kind of record above.</p> : null}
      <ol className="grid gap-3">
        {datasets.map((dataset) => (
          <DatasetGuide key={dataset} source={source} dataset={dataset} />
        ))}
      </ol>
    </section>
  );
}

function DatasetGuide({ source, dataset }: { source: Source; dataset: Dataset }) {
  const card = SOURCE_CARDS[source];
  const info = DATASET_INFO[dataset];
  const guide = guideFor(source, dataset);
  const exportWords =
    guide.status === "verified" ? `Yes, documented by ${card.name}` : guide.status === "none" ? `${card.name} documents no export for this` : source === "other" ? "Usually, as CSV" : "Steps awaiting verification";
  return (
    <li className="grid gap-3 rounded-2xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="font-semibold text-strong">{info.label}</p>
        <Badge variant={LEVEL_VARIANT[info.level]}>{IMPORT_LABEL[info.level]}</Badge>
      </div>
      <dl className="grid gap-2 text-xs sm:grid-cols-3">
        <div className="grid content-start gap-0.5 rounded-xl bg-muted/40 p-2.5">
          <dt className="font-medium text-strong">Can export from {source === "other" ? "your software" : card.name}</dt>
          <dd className={guide.status === "verified" ? "text-success-foreground" : "text-muted-foreground"}>{exportWords}</dd>
        </div>
        <div className="grid content-start gap-0.5 rounded-xl bg-muted/40 p-2.5">
          <dt className="font-medium text-strong">Can import into Selestial</dt>
          <dd className="text-muted-foreground">{info.imports}</dd>
        </div>
        <div className="grid content-start gap-0.5 rounded-xl bg-muted/40 p-2.5">
          <dt className="font-medium text-strong">Needs manual setup</dt>
          <dd className="text-muted-foreground">{info.manual ?? "Nothing for this one."}</dd>
        </div>
      </dl>
      {guide.status === "none" ? (
        <p className="flex gap-1.5 text-xs text-muted-foreground">
          <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          {guide.note}
        </p>
      ) : (
        <>
          {guide.generic && source !== "other" ? (
            <p className="flex gap-1.5 rounded-xl bg-warning/10 px-3 py-2 text-xs text-warning-foreground">
              <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>
                <span className="font-medium">Steps awaiting verification.</span> {guide.note ?? `Selestial hasn't confirmed ${card.name}'s menus for this yet.`} These are the general steps.
              </span>
            </p>
          ) : null}
          <ol className="grid list-decimal gap-1 pl-5 text-sm text-strong marker:text-muted-foreground">
            {guide.steps.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
          {!guide.generic && guide.note ? <p className="text-xs text-muted-foreground">{guide.note}</p> : null}
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
            {guide.permission ? (
              <span className="inline-flex items-center gap-1">
                <ShieldCheck className="size-3.5" aria-hidden />
                {guide.permission}
              </span>
            ) : null}
            {guide.delivery !== "unknown" ? (
              <span className="inline-flex items-center gap-1">
                {guide.delivery === "email" ? <Mail className="size-3.5" aria-hidden /> : <Download className="size-3.5" aria-hidden />}
                {guide.delivery === "email" ? "Arrives by email" : "Downloads to your computer"}
              </span>
            ) : !guide.generic ? (
              <span className="inline-flex items-center gap-1">
                <Clock className="size-3.5" aria-hidden />
                Download or email: not stated
              </span>
            ) : null}
            {guide.help ? (
              <a className="inline-flex items-center gap-1 font-medium text-brand-300 underline-offset-2 hover:underline" href={guide.help.url} target="_blank" rel="noreferrer">
                {card.name} help: {guide.help.title}
                <ExternalLink className="size-3" aria-hidden />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            ) : null}
          </div>
        </>
      )}
    </li>
  );
}

/**
 * A company that connected Jobber or Housecall Pro before connections were retired keeps that connection; it's
 * mentioned here only so they know where it is. New connections aren't offered.
 */
function LegacyConnection({ source }: { source: Source }) {
  const { companyId } = useMigration();
  const status = useQuery(api.connectors.status, source === "jobber" || source === "housecall_pro" ? { companyId } : "skip");
  const connection = source === "jobber" ? status?.jobber.connection : source === "housecall_pro" ? status?.housecall.connection : null;
  if (!connection) return null;
  return (
    <p className="flex gap-2 rounded-xl bg-muted/60 px-3 py-2.5 text-xs text-muted-foreground">
      <Info className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>
        Your company already has a read-only {SOURCE_CARDS[source].name} connection{connection.account ? ` (${connection.account})` : ""}. It keeps working as it is.{" "}
        {source === "jobber" ? (
          <Link className="font-medium text-brand-300 underline-offset-2 hover:underline" href="/app/settings/jobber">
            Manage it
          </Link>
        ) : null}
        {source === "jobber" ? ". " : ""}Files are still the way to move everything over.
      </span>
    </p>
  );
}

function Assisted() {
  return (
    <div className="grid gap-2 rounded-2xl border border-brand-500/30 bg-brand-500/[0.04] p-4 text-sm">
      <p className="font-semibold text-strong">How assisted migration works</p>
      <ol className="grid list-decimal gap-1 pl-5 text-xs text-muted-foreground">
        <li>Upload whatever you have in the next step: exports, spreadsheets, even partial lists.</li>
        <li>Your Selestial contact works with you in this same migration: reviewing files, proposing mappings and fixes. Each change shows who made it.</li>
        <li>You review everything and approve the import. Our team can&apos;t approve messages to your customers or any spending for you.</li>
      </ol>
      <p className="text-xs text-muted-foreground">{NO_PASSWORDS} Selestial&apos;s AI review is included at no charge for assisted migrations.</p>
    </div>
  );
}

function SourceMark({ id }: { id: Source }) {
  const letters: Record<Source, string> = { jobber: "J", housecall_pro: "HP", bookingkoala: "BK", launch27: "L27", zenmaid: "ZM", other: "CSV", spreadsheet: "CSV", assisted: "S", instant_shine: "IS" };
  return (
    <span className="grid h-6 min-w-6 place-items-center rounded-md bg-muted px-1 text-[10px] font-bold text-strong" aria-hidden>
      {letters[id]}
    </span>
  );
}
