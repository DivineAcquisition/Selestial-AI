"use client";

/**
 * A client's papers: the agreement that matters now drawn as the paper it is, the rest under it, then their files. Read from the
 * records that own them, so each opens its own record, whose access rules decide who sees it. A document is called signed only
 * when its record says so, and how it was signed is said in the record's own words.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { Choice, FOCUS, IconTile, Line, plainText, PRESS, WHITE } from "@/components/app/agreements/look";
import { signingsOf } from "@/components/app/agreements/overview";
import { SmallPaper } from "@/components/app/agreements/paper";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { CalendarEndIcon, ChevronDown, Download, FileText, Paperclip, PenIcon, Plus, Upload } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { Skeleton } from "@/components/ui/skeleton";
import { howOften, priceOf, sayStanding, shortDay, usd } from "@/lib/app/agreement-words";
import { agreementPath, CATEGORY, PROVENANCE } from "@/lib/app/agreements";
import { callClient, countWord } from "@/lib/app/client-words";
import { openInNewTab } from "@/lib/app/new-tab";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { SUPPORTING_KINDS } from "../../../../convex/lib/agreements/catalog";
import { when } from "./bits";
import { PartPage, type Profile } from "./profile";
import { SalesWork, useClientSales } from "./sales";

type Docs = NonNullable<ReturnType<typeof useQuery<typeof api.clientDocuments.documents>>>;
type Agreement = Docs["agreements"][number];

const SOON_DAYS = 60;
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000);
/** Signed is the record's word only: a signed one with a record of how. */
const isSigned = (a: Agreement) => a.workflow === "signed" && a.provenance !== "unsigned";

/** Their papers as a page: what is waiting said first, then the agreements, quotes, files and the prices visits were booked at. */
export function PapersTab({ profile }: { profile: Profile }) {
  const { companyId } = useCompany();
  const docs = useQuery(api.clientDocuments.documents, { companyId, customerId: profile.id });
  const sales = useClientSales(profile);
  const live = docs?.agreements.filter((a) => !a.archived && a.lifecycle !== "superseded") ?? [];
  const yours = live.filter((a) => a.standing.yours).length;
  const theirs = live.filter((a) => a.standing.kind === "with_signer").length;
  const who = callClient(profile);
  const title = docs === undefined ? "Papers" : yours ? `${countWord(yours)} need${yours === 1 ? "s" : ""} you.` : theirs ? `${countWord(theirs)} ${theirs === 1 ? "is" : "are"} waiting on ${who}.` : live.some(isSigned) ? "All signed." : live.length || docs.files.length ? "Their papers." : sales && sales.quotes.length + sales.proposals.length ? "No agreement yet." : "No papers yet.";
  return (
    <PartPage profile={profile} at="papers" title={title}>
      <DocumentsTab profile={profile} />
      {sales === undefined ? <Skeleton className="h-32 rounded-3xl" /> : <SalesWork sales={sales} />}
      <BookedPrices profile={profile} />
    </PartPage>
  );
}

const PRICED: Record<string, string> = { quote: "From your services", plan: "The plan’s price", manual: "Typed by a person", none: "No price" };
/** What each visit was booked at, and where the price came from. Behind one press: it is only looked up now and then. */
function BookedPrices({ profile }: { profile: Profile }) {
  const { companyId, timezone } = useCompany();
  const [open, setOpen] = useState(false);
  const data = useQuery(api.clientDocuments.proposals, open ? { companyId, customerId: profile.id } : "skip");
  return (
    <section aria-label="Prices visits were booked at" className={cn("rounded-3xl p-4 @2xl/main:px-6", WHITE)}>
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cn("flex min-h-10 w-full items-center justify-between gap-3 text-left text-base font-semibold tracking-[-0.02em] text-strong", FOCUS)}>
        What each visit was booked at
        <ChevronDown aria-hidden className={cn("size-4 text-brand-300 transition-transform motion-reduce:transition-none", open && "rotate-180")} />
      </button>
      {!open ? null : data === undefined ? (
        <Skeleton className="mt-3 h-24 rounded-2xl" />
      ) : data.quotes.length ? (
        <ul className="mt-2 divide-y divide-[rgb(33_26_53/.08)] text-sm dark:divide-white/10">
          {data.quotes.map((q) => (
            <li key={q.jobId} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-2.5">
              <span className="min-w-0 text-strong">
                {when(q.startsAt, timezone)}
                <span className="block text-muted-foreground">
                  {q.service}, {q.property}
                </span>
              </span>
              <span className="text-right">
                <span className="block font-semibold text-strong tabular-nums">{q.totalCents !== null ? usd(q.totalCents) : "No price"}</span>
                <span className="block text-muted-foreground">
                  {q.source ? PRICED[q.source] : ""}
                  {q.version ? `, version ${q.version}` : ""}
                </span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className={cn(plainText, "mt-1")}>No visit has a price yet.</p>
      )}
    </section>
  );
}

export function DocumentsTab({ profile }: { profile: Profile }) {
  const { companyId } = useCompany();
  const docs = useQuery(api.clientDocuments.documents, { companyId, customerId: profile.id });
  const [showOld, setShowOld] = useState(false);
  if (docs === undefined) return <Skeleton className="h-80 rounded-3xl" aria-busy />;
  const { today } = docs;
  const current = docs.agreements.filter((a) => !a.archived && a.lifecycle !== "superseded");
  const old = docs.agreements.filter((a) => a.archived || a.lifecycle === "superseded");
  // What needs this person is drawn first; then what is in force; then the newest.
  const first = current.find((a) => a.standing.yours) ?? current.find((a) => a.standing.kind === "with_signer" || isSigned(a)) ?? current[0];
  const rest = current.filter((a) => a !== first);
  const coming = [
    ...current.flatMap((a) => [a.renewalOn ? { key: `${a.id}:renews`, on: a.renewalOn, title: a.title, words: "Decide on renewal", href: agreementPath(a.id) } : null, a.expiresOn ? { key: `${a.id}:ends`, on: a.expiresOn, title: a.title, words: "Ends", href: agreementPath(a.id) } : null]),
    ...docs.files.map((file) => (file.expiresOn ? { key: file.id, on: file.expiresOn, title: file.name, words: "Runs out", href: null } : null)),
  ]
    .filter((row) => row !== null)
    .filter((row) => daysBetween(today, row.on) <= SOON_DAYS)
    .sort((x, y) => x.on.localeCompare(y.on));
  const add = (
    <div className="flex flex-wrap gap-2">
      <Link href={`/app/agreements/new?customer=${profile.id}`} className={buttonClasses({ variant: "secondary", size: "lg", className: "flex-1 basis-48" })}>
        <Plus aria-hidden /> New agreement
      </Link>
      <Link href={`/app/agreements/new?mode=upload&customer=${profile.id}`} className={buttonClasses({ variant: "outline", size: "lg", className: "flex-1 basis-32 @2xl/main:flex-none" })}>
        <Upload aria-hidden /> Add a file
      </Link>
    </div>
  );
  return (
    <div className="grid min-w-0 gap-5">
      <section aria-label="Agreements" className={cn("grid gap-5 rounded-3xl p-4 @2xl/main:p-6", WHITE)}>
        {first ? <Paper a={first} today={today} /> : <Line icon={PenIcon} className="border-0 bg-transparent px-0 shadow-none" title="No agreements yet" detail={`One made for ${profile.name} or one of their places shows here, with its versions and signing.`} />}
        {coming.length ? (
          <ul aria-label={`Coming up in the next ${SOON_DAYS} days`} className="grid gap-2">
            {coming.map((row) => (
              <li key={row.key}>
                <Soon {...row} today={today} />
              </li>
            ))}
          </ul>
        ) : null}
        {rest.length ? (
          <ul aria-label="Other agreements" className="grid gap-2">
            {rest.map((a) => (
              <li key={a.id}>
                <Row a={a} today={today} />
              </li>
            ))}
          </ul>
        ) : null}
        {add}
        {old.length ? (
          <div>
            <button type="button" className={cn("min-h-9 text-sm font-medium text-brand-700 underline-offset-4 hover:underline dark:text-brand-300", FOCUS)} aria-expanded={showOld} onClick={() => setShowOld((value) => !value)}>
              {showOld ? "Hide" : "Show"} {old.length} replaced or put away
            </button>
            {showOld ? (
              <ul className="mt-2 grid gap-2">
                {old.map((a) => (
                  <li key={a.id}>
                    <Row a={a} today={today} />
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : null}
        <p className={plainText}>Only agreements your role may read are listed.</p>
      </section>

      <section aria-label="Files" className={cn("rounded-3xl p-4 @2xl/main:p-6", WHITE)}>
        <h3 className="text-lg font-semibold tracking-[-0.03em] text-strong">Files</h3>
        {docs.files.length === 0 ? <p className={cn(plainText, "mt-1")}>No files for this client or their places yet.</p> : <Files files={docs.files} today={today} />}
      </section>
    </div>
  );
}

function Soon({ on, title, words, href, today }: { on: string; title: string; words: string; href: string | null; today: string }) {
  const late = daysBetween(today, on) < 0;
  const says = `${words} ${late ? "was due " : ""}${shortDay(on, today)}`;
  return href ? <Choice icon={CalendarEndIcon} title={says} detail={title} href={href} /> : <Line icon={CalendarEndIcon} bad={late} title={late ? `Ran out ${shortDay(on, today)}` : says} detail={title} />;
}

/** The dates and the record behind it, a short line each. */
function factsOf(a: Agreement, today: string): string[] {
  const signed = isSigned(a);
  return [
    `${a.type === a.title ? "Version" : `${a.type}, version`} ${a.version}${a.signedVersion && a.signedVersion !== a.version ? `. Version ${a.signedVersion} is the signed one` : ""}`,
    a.properties.length ? a.properties.join(", ") : null,
    a.effectiveOn ? `${a.effectiveOn > today ? "Starts" : "Began"} ${shortDay(a.effectiveOn, today)}${a.expiresOn ? `, until ${shortDay(a.expiresOn, today)}` : ""}` : a.expiresOn ? `Until ${shortDay(a.expiresOn, today)}` : null,
    signed ? PROVENANCE[a.provenance]?.label : a.signing ? `${a.signing.signers.filter((s) => s.status === "signed").length} of ${a.signing.signers.length} signed` : null,
  ].filter((row): row is string => Boolean(row));
}

/** The one that matters now, as its paper. */
function Paper({ a, today }: { a: Agreement; today: string }) {
  const { timezone } = useCompany();
  const said = sayStanding(a.standing, today, timezone);
  return (
    <div className="grid items-center gap-5 @2xl/main:grid-cols-[auto_minmax(0,1fr)] @2xl/main:gap-8">
      <Link href={agreementPath(a.id)} aria-label={`Open ${a.title}`} className={cn("justify-self-center rounded-2xl transition-transform hover:-translate-y-px motion-reduce:transition-none motion-reduce:hover:translate-y-0", FOCUS)}>
        <SmallPaper size="lg" tilt={-1.8} over={howOften(a.money.frequency) ?? a.type} figure={priceOf(a.money)?.figure ?? null} signings={signingsOf(a)} />
      </Link>
      <div className="min-w-0">
        <p className="truncate text-sm text-muted-foreground">{a.title}</p>
        <p className={cn("text-2xl leading-tight font-semibold tracking-[-0.04em] first-letter:uppercase", said.bad ? "text-destructive-foreground" : "text-strong")}>{said.say}</p>
        <p className="mt-0.5 text-base text-muted-foreground first-letter:uppercase">{said.sub}</p>
        <ul className="mt-3 grid gap-0.5 text-sm text-muted-foreground">
          {factsOf(a, today).map((line) => (
            <li key={line}>{line}</li>
          ))}
          {a.next && isSigned(a) && a.next !== "Signed." ? <li className="mt-1 font-medium text-strong">{a.next}</li> : null}
        </ul>
        <Link href={agreementPath(a.id)} className={buttonClasses({ variant: a.standing.yours ? "primary" : "outline", className: "mt-4" })}>
          {a.standing.yours ? said.act : "Open it"}
        </Link>
      </div>
    </div>
  );
}

function Row({ a, today }: { a: Agreement; today: string }) {
  const { timezone } = useCompany();
  const said = sayStanding(a.standing, today, timezone);
  return (
    <Link href={agreementPath(a.id)} className={cn("flex min-w-0 items-center gap-4 rounded-2xl p-3", PRESS)}>
      <SmallPaper size="sm" figure={priceOf(a.money)?.figure ?? null} signings={signingsOf(a)} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-base font-semibold tracking-[-0.02em] text-strong">{a.title}</span>
        <span className={cn("block text-sm font-medium first-letter:uppercase", said.bad ? "text-destructive-foreground" : a.standing.yours ? "text-brand-700 dark:text-brand-300" : "text-muted-foreground")}>{said.say}</span>
        <span className="block text-sm text-muted-foreground">
          {CATEGORY[a.category] ?? a.category}. {factsOf(a, today).join(". ")}
        </span>
        {a.next && isSigned(a) && a.next !== "Signed." ? <span className="mt-0.5 block text-sm font-medium text-strong">{a.next}</span> : null}
      </span>
    </Link>
  );
}

function Files({ files, today }: { files: Docs["files"]; today: string }) {
  const { companyId } = useCompany();
  const download = useMutation(api.agreementFiles.downloadUrl);
  const { busy, error, run } = useRun();
  return (
    <>
      <ul className="mt-1 divide-y divide-[rgb(33_26_53/.08)] dark:divide-white/10">
        {files.map((file) => (
          <li key={file.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
            <IconTile icon={file.kind === "agreement" ? FileText : Paperclip} />
            <div className="min-w-0 flex-1 basis-40">
              <p className="truncate font-semibold text-strong">{file.name}</p>
              <p className="text-muted-foreground">
                {file.kind === "agreement" ? "Agreement file" : (SUPPORTING_KINDS.find((kind) => kind.key === file.supportingKind)?.label ?? "Supporting file")}, {file.about}, {Math.max(1, Math.round(file.size / 1024))} KB
                {file.expiresOn ? `. ${daysBetween(today, file.expiresOn) < 0 ? "Ran out" : "Runs out"} ${shortDay(file.expiresOn, today)}` : ""}
              </p>
            </div>
            {file.agreementId ? (
              <Link href={agreementPath(file.agreementId)} className="inline-flex min-h-9 items-center font-medium text-brand-700 underline-offset-4 hover:underline dark:text-brand-300">
                Open agreement
              </Link>
            ) : null}
            <Button size="sm" variant="outline" disabled={busy} aria-label={`Download ${file.name}`} onClick={() => void run(() => openInNewTab(async () => (await download({ companyId, fileId: file.id as Id<"agreementFiles"> })).url))}>
              <Download aria-hidden /> Download
            </Button>
          </li>
        ))}
      </ul>
      <FormError message={error} />
      <p className={cn(plainText, "mt-3")}>Downloads are recorded. A file is never marked verified or signed here: its agreement says what was checked.</p>
    </>
  );
}
