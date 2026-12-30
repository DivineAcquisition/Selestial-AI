"use client";

/**
 * Templates: the company's own as papers, and Selestial's starting texts on shelves beside them. One template is its parts on the
 * left and the part that is open on the right, with its blanks shown where they are (template.tsx).
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Answer, FOCUS, IconTile, plainText, PRESS, Side, TRACE } from "@/components/app/agreements/look";
import { KindList } from "@/components/app/agreements/new";
import { SmallPaper } from "@/components/app/agreements/paper";
import type { Catalog } from "@/components/app/agreements/types";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { BriefcaseBusiness, Building2, HandshakeIcon, HardHatIcon, HomeLineIcon, KeyIcon, Paperclip, Plus, TeamIcon, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { agreementPath, AGREEMENTS_ROOT, READINESS, templatePath } from "@/lib/app/agreements";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";

/** The catalog's families in this trade's words. One it doesn't name keeps its own. */
const SHELF: Record<string, { name: string; icon: LucideIcon }> = {
  "Customer service": { name: "Homes", icon: HomeLineIcon },
  Commercial: { name: "Offices", icon: Building2 },
  "Short-term rental": { name: "Rentals", icon: KeyIcon },
  Specialty: { name: "Special jobs", icon: HardHatIcon },
  Workforce: { name: "Your team", icon: TeamIcon },
  Supporting: { name: "Add-ons", icon: Paperclip },
  "Business relationships": { name: "Partners", icon: HandshakeIcon },
};

type Own = Catalog["templates"][number];
export const templateSays = (template: Pick<Own, "status" | "approvedVersion">) => (template.status === "archived" ? "Put away" : template.status === "approved" ? "Ready to use" : "Draft, needs a yes");
const TILT = [-2, 1.6] as const;

export function Templates() {
  const { companyId } = useCompany();
  const router = useRouter();
  const catalog = useQuery(api.companyAgreements.catalog, { companyId });
  const start = useMutation(api.companyAgreements.create);
  const { busy, error, run } = useRun();
  const [shelf, setShelf] = useState<string | null>(null);
  const [last, setLast] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  if (shelf && shelf !== last) setLast(shelf);
  if (!catalog) return <Skeleton className="h-80 rounded-3xl" aria-busy />;
  const canEdit = catalog.capabilities.includes("editTemplates");
  const families = [...catalog.types.reduce((all, type) => all.set(type.family, [...(all.get(type.family) ?? []), type]), new Map<string, Catalog["types"]>())];
  const own = catalog.templates.filter((template) => template.status !== "archived");
  const away = catalog.templates.filter((template) => template.status === "archived");
  const label = (template: Own) => catalog.types.find((type) => type.key === template.docType)?.label ?? template.docType;
  const at = shelf ?? last;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-6">
      <Answer back={{ href: AGREEMENTS_ROOT, label: "Agreements" }} title={own.length ? `${own.length} of your own.` : "None of your own yet."} />
      <FormError message={shelf ? null : error} />
      <div className="grid items-start gap-6 @4xl/main:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
        <div className="grid min-w-0 gap-4">
          <ul aria-label="Your templates" className="grid grid-cols-2 gap-3 @2xl/main:grid-cols-3">
            {own.map((template, index) => (
              <li key={template.id} className="min-w-0">
                <Link href={templatePath(template.id)} className={cn("flex h-full min-w-0 flex-col gap-4 rounded-3xl p-3.5 @2xl/main:p-4.5", PRESS)}>
                  <span className="grid flex-1 place-items-center py-2">
                    <SmallPaper tilt={TILT[index % TILT.length]} over={`Version ${template.currentVersion}`} figure={SHELF[catalog.types.find((type) => type.key === template.docType)?.family ?? ""]?.name.replace(/s$/, "") ?? "Yours"} />
                  </span>
                  <span className="min-w-0">
                    <span className="line-clamp-2 text-base leading-tight font-semibold tracking-[-0.025em] text-strong">{template.title}</span>
                    <span className="mt-1 block text-sm leading-snug text-muted-foreground">
                      {templateSays(template)}
                      {template.review ? `. Reviewed by ${template.review.reviewer}` : ""}
                      {template.defaultFor.length ? `. Used for ${template.defaultFor.join(", ")}` : ""}
                    </span>
                    {template.title === label(template) ? null : <span className="sr-only">{label(template)}</span>}
                  </span>
                </Link>
              </li>
            ))}
            {canEdit ? (
              <li className="min-w-0">
                <button type="button" onClick={() => setMaking(true)} className={cn("flex h-full w-full min-w-0 flex-col gap-4 rounded-3xl p-3.5 text-left @2xl/main:p-4.5", PRESS, own.length === 0 && TRACE)}>
                  <span aria-hidden className="grid flex-1 place-items-center py-2">
                    <span className="grid h-36 w-[8.6rem] place-items-center rounded-xl border-2 border-dashed border-[#a78bfa] text-brand-500 dark:text-brand-300">
                      <Plus className="size-7" />
                    </span>
                  </span>
                  <span>
                    <span className="block text-base leading-tight font-semibold tracking-[-0.025em] text-strong">Make your own</span>
                    <span className="mt-1 block text-sm leading-snug text-muted-foreground">From any starting text</span>
                  </span>
                </button>
              </li>
            ) : null}
          </ul>
          {own.length === 0 && !canEdit ? <p className={plainText}>An Owner or Manager can make one.</p> : null}
          {away.length ? (
            <details className="text-sm">
              <summary className={cn("min-h-9 cursor-pointer font-medium text-brand-700 underline-offset-2 hover:underline dark:text-brand-300", FOCUS)}>{away.length} put away</summary>
              <ul className="mt-1 grid gap-1">
                {away.map((template) => (
                  <li key={template.id}>
                    <Link href={templatePath(template.id)} className="inline-flex min-h-9 items-center text-strong underline-offset-2 hover:underline">
                      {template.title}
                    </Link>
                  </li>
                ))}
              </ul>
            </details>
          ) : null}
          <p className={plainText}>Every starting text is a draft from Selestial&apos;s clause library, not legal advice, and none has recorded legal review. Your own template shows &ldquo;reviewed&rdquo; only when someone records who reviewed that exact version.</p>
        </div>
        <section aria-label="Selestial's starting texts" className="grid min-w-0 gap-2">
          <h2 className="px-1 text-lg font-semibold tracking-[-0.03em] text-strong">Starting texts</h2>
          <ul className="grid gap-2 @2xl/main:grid-cols-2 @4xl/main:grid-cols-1">
            {families.map(([family, rows]) => (
              <li key={family}>
                <button type="button" onClick={() => setShelf(family)} className={cn("flex w-full items-center gap-3.5 rounded-2xl px-3.5 py-2.5 text-left", PRESS)}>
                  <IconTile icon={SHELF[family]?.icon ?? BriefcaseBusiness} />
                  <span className="min-w-0 flex-1 truncate font-semibold tracking-[-0.02em] text-strong">{SHELF[family]?.name ?? family}</span>
                  <span className="pr-1 text-base font-semibold text-brand-700 tabular-nums dark:text-brand-300">
                    {rows.length}
                    <span className="sr-only"> texts</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      </div>
      <Side open={shelf !== null} onClose={() => setShelf(null)} title={at ? (SHELF[at]?.name ?? at) : "Starting texts"} lead="Start one, or read it first by making it your own." wide>
        <div className="grid gap-5">
          <FormError message={error} />
          <KindList types={catalog.types.filter((type) => type.family === at)} busy={busy} onStart={(key) => void run(async () => router.push(agreementPath(await start({ companyId, docType: key }))))} />
          <dl className="grid gap-2 border-t border-border pt-4 text-sm">
            {Object.entries(READINESS).map(([key, look]) => (
              <div key={key}>
                <dt className="inline font-medium text-strong">{look.label}. </dt>
                <dd className="inline text-muted-foreground">{look.meaning}</dd>
              </div>
            ))}
          </dl>
        </div>
      </Side>
      <Side open={making} onClose={() => setMaking(false)} title="Make your own">
        <MakeOne types={catalog.types} onMade={(id) => router.push(templatePath(id))} />
      </Side>
    </div>
  );
}

function MakeOne({ types, onMade }: { types: Catalog["types"]; onMade: (id: string) => void }) {
  const { companyId } = useCompany();
  const create = useMutation(api.agreementTemplates.create);
  const { busy, error, run } = useRun();
  const [title, setTitle] = useState("");
  const [docType, setDocType] = useState("");
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => onMade(await create({ companyId, title, docType, fromCatalog: true })));
      }}
    >
      <Field label="Start from">
        <Select value={docType} onValueChange={(next) => (setDocType(next ?? ""), setTitle((now) => now || (types.find((type) => type.key === next)?.label ?? "")))} options={types.filter((type) => type.canDraft).map((type) => ({ value: type.key, label: type.label }))} emptyLabel="Pick a starting text" placeholder="Pick a starting text" required searchable="auto" />
      </Field>
      <Field label="Its name">
        <TextInput value={title} onChange={(event) => setTitle(event.target.value)} required />
      </Field>
      <FormError message={error} />
      <div>
        <Button type="submit" variant="primary" size="lg" loading={busy} disabled={!docType || !title.trim()}>
          Make it
        </Button>
      </div>
      <p className={plainText}>You get your own copy of the words. Change any part, have it reviewed, then approve it. Agreements made from it keep the words they were made with.</p>
    </form>
  );
}
