"use client";

/**
 * Starting an agreement: who it's for, then what kind. Or say it in your own words and Selestial writes it in Chat, or bring in
 * one you already have (upload.tsx). A client's page links here with the client already picked, which skips the first question.
 */
import { useMutation, useQuery } from "convex/react";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { Answer, BackLink, BIG, IconTile, plainText, PRESS, quietLink, Side, WHITE, Who } from "@/components/app/agreements/look";
import { Notice } from "@/components/app/agreements/shared";
import type { Catalog } from "@/components/app/agreements/types";
import { BringOneIn } from "@/components/app/agreements/upload";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Building2, CalendarIcon, FilesIcon, HardHatIcon, HomeLineIcon, KeyIcon, Lock, Sparkles, Upload, UserPlusIcon, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { cleanerOption, customerOption, SearchableSelect } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { agreementPath, AGREEMENTS_ROOT, READINESS } from "@/lib/app/agreements";
import { chatLink } from "@/lib/app/chat/links";
import { useRetryKey } from "@/lib/app/retry-key";
import { cn } from "@/lib/utils";
import Link from "next/link";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

type For = { table: "customers" | "cleaners"; id: string; name: string; kind: "home" | "business" | "worker" } | { table: null; name: string };
type Type = Catalog["types"][number];

export const NOT_ADVICE = "Selestial's drafts are built from your information and a starting template. They are not legal advice, and sensitive points are flagged for review where they come up.";

export function NewAgreement() {
  const params = useSearchParams();
  const { companyId } = useCompany();
  const catalog = useQuery(api.companyAgreements.catalog, { companyId });
  if (!catalog) return <Skeleton className="h-80 rounded-3xl" aria-busy />;
  if (!catalog.capabilities.includes("draft"))
    return (
      <div className="grid gap-5">
        <Answer title="Starting one isn't in your role." back={{ href: AGREEMENTS_ROOT, label: "Agreements" }} />
        <Notice>You can read agreements. An Owner or Manager can start one.</Notice>
      </div>
    );
  return params.get("mode") === "upload" ? <BringOneIn catalog={catalog} /> : <StartOne catalog={catalog} />;
}

/** One big press with a picture over its name. */
function Pick({ picture, title, detail, onPress, disabled }: { picture: React.ReactNode; title: string; detail?: React.ReactNode; onPress: () => void; disabled?: boolean }) {
  return (
    <button type="button" onClick={onPress} disabled={disabled} className={cn("flex min-h-24 min-w-0 flex-col items-start justify-center gap-2.5 rounded-3xl p-4 text-left disabled:opacity-60 @2xl/main:min-h-36 @2xl/main:items-center @2xl/main:text-center", PRESS)}>
      {picture}
      <span className="min-w-0 max-w-full">
        <span className="block text-base leading-tight font-semibold tracking-[-0.025em] text-strong">{title}</span>
        {detail ? <span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{detail}</span> : null}
      </span>
    </button>
  );
}

const KINDS: Record<"home" | "business" | "worker" | "none", readonly { key: string; icon: LucideIcon; title: string; detail: string }[]> = {
  home: [
    { key: "recurring_residential", icon: HomeLineIcon, title: "Regular home cleaning", detail: "Every week, 2 weeks or month" },
    { key: "one_time_residential", icon: CalendarIcon, title: "A one-time clean", detail: "One visit" },
    { key: "deep_cleaning", icon: Sparkles, title: "A deep clean", detail: "One visit, every room" },
    { key: "move_in_out", icon: KeyIcon, title: "Moving in or out", detail: "One visit, an empty home" },
    { key: "str_turnover", icon: Building2, title: "A rental", detail: "Between guests" },
  ],
  business: [
    { key: "office_janitorial", icon: Building2, title: "An office", detail: "Evenings or days" },
    { key: "commercial_msa", icon: FilesIcon, title: "Several sites", detail: "One agreement over all of them" },
    { key: "property_management", icon: KeyIcon, title: "Managed properties", detail: "Many addresses, one client" },
    { key: "post_construction", icon: HardHatIcon, title: "After building work", detail: "Read closely" },
    { key: "one_time_residential", icon: CalendarIcon, title: "A one-time clean", detail: "One visit" },
  ],
  worker: [
    { key: "contractor_agreement", icon: FilesIcon, title: "Contractor agreement", detail: "Works for themselves" },
    { key: "employee_offer", icon: UserPlusIcon, title: "Offer letter", detail: "Joins as an employee" },
    { key: "keys_access_ack", icon: KeyIcon, title: "Keys and codes", detail: "What they were given" },
    { key: "handbook_ack", icon: FilesIcon, title: "Handbook", detail: "They've read it" },
    { key: "safety_training_ack", icon: HardHatIcon, title: "Safety and training", detail: "What they were shown" },
  ],
  none: [],
};
KINDS.none = [KINDS.home[0], KINDS.home[1], KINDS.business[0], KINDS.home[4], KINDS.business[3]];

function StartOne({ catalog }: { catalog: Catalog }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const params = useSearchParams();
  const customers = useQuery(api.customers.list, { companyId });
  const cleaners = useQuery(api.cleaners.list, { companyId });
  const create = useMutation(api.companyAgreements.create);
  const send = useMutation(api.chat.send);
  const chatKey = useRetryKey("new-agreement");
  const { busy, error, run } = useRun();
  const [picked, setPicked] = useState<For | null>(null);
  const [side, setSide] = useState<"who" | "kinds" | null>(null);
  const [words, setWords] = useState("");
  const asked = params.get("customer");
  const from = asked ? customers?.find((row) => row._id === asked) : undefined;
  const clientFor = (row: NonNullable<typeof customers>[number]): For => ({ table: "customers", id: row._id, name: row.name, kind: row.kind === "home" ? "home" : "business" });
  const forWho: For | null = picked ?? (from ? clientFor(from) : null);
  const customerId = forWho?.table === "customers" ? forWho.id : null;
  const place = useQuery(api.customers.get, customerId ? { companyId, customerId: customerId as Id<"customers"> } : "skip");

  const start = (docType: string, templateId?: string) =>
    void run(async () => {
      const links: { table: "customers" | "properties" | "cleaners"; id: string }[] = [];
      if (forWho?.table) links.push({ table: forWho.table, id: forWho.id });
      // Their one place goes with them, so its address is filled in. With several, a person says which.
      if (place && place.properties.length === 1) links.push({ table: "properties", id: place.properties[0]._id });
      router.push(agreementPath(await create({ companyId, docType, templateId, links: links.length ? links : undefined })));
    });
  const write = () =>
    void run(async () => {
      const who = forWho?.table === "customers" ? ` It is for the customer ${forWho.name} (customer id ${forWho.id}).` : forWho?.table === "cleaners" ? ` It is for the worker ${forWho.name} (cleaner id ${forWho.id}).` : "";
      const message = `${words.trim() || "Help me build an agreement."}${who}`;
      const sent = await send({ companyId, text: message, clientKey: chatKey.key(message), page: AGREEMENTS_ROOT, context: customerId ? [{ table: "customers", id: customerId as Id<"customers"> }] : undefined });
      chatKey.done();
      router.push(chatLink({ kind: "general", id: sent.conversationId }));
    });

  const types = new Map(catalog.types.map((type) => [type.key, type]));
  const may = (key: string) => types.get(key)?.canDraft === true;
  const group = KINDS[forWho?.table ? forWho.kind : "none"].filter((kind) => may(kind.key));
  const own = catalog.templates.filter((template) => template.status === "approved" && may(template.docType) && (!forWho?.table || (types.get(template.docType)?.counterparty === "worker") === (forWho.kind === "worker")));
  // Your own templates first, then the usual ones. Six at most: the rest are one press away.
  const shown = [...own.slice(0, 3).map((template) => ({ id: template.id, key: template.docType, icon: FilesIcon, title: template.title, detail: "Your template" })), ...group.filter((kind) => !own.some((template) => template.docType === kind.key)).map((kind) => ({ id: undefined, ...kind }))].slice(0, 5);
  const rest = catalog.types.filter((type) => type.canDraft).length - shown.filter((kind) => !kind.id).length;
  const worker = catalog.types.some((type) => type.counterparty === "worker" && type.canDraft) ? cleaners?.[0] : undefined;
  const recent = (customers ?? []).slice(0, worker ? 4 : 5);
  const second = forWho !== null;

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <header className="flex flex-wrap items-center gap-3">
        {second && !from ? (
          <button type="button" aria-label="Back to who it's for" onClick={() => setPicked(null)} className={cn("grid size-10 shrink-0 place-items-center rounded-full pointer-coarse:size-11", PRESS)}>
            <span aria-hidden className="size-2.5 -rotate-45 border-t-2 border-l-2 border-current text-strong" />
          </button>
        ) : (
          <BackLink href={from ? `/app/clients/${from._id}` : AGREEMENTS_ROOT} label="Back" />
        )}
        <h1 className={cn(BIG, "min-w-0 flex-1")}>{second ? "What kind?" : "Who is it for?"}</h1>
        {second ? (
          <Button variant="secondary" onClick={() => (from && !picked ? setSide("who") : setPicked(null))} title="Pick someone else">
            {forWho.name}
          </Button>
        ) : null}
      </header>
      <p className="sr-only" role="status">{second ? `For ${forWho.name}. Question 2 of 2.` : "Question 1 of 2."}</p>
      <FormError message={error} />

      {!second ? (
        customers === undefined ? (
          <Skeleton className="h-72 rounded-3xl" aria-busy />
        ) : (
          <div className="grid grid-cols-2 gap-3 @2xl/main:grid-cols-3">
            {recent.map((row) => (
              <Pick key={row._id} picture={<Who name={row.name} className="size-11 text-base @2xl/main:size-14 @2xl/main:text-lg" />} title={row.name} detail={row.kind === "home" ? "Home" : "Business"} onPress={() => setPicked(clientFor(row))} />
            ))}
            {worker ? <Pick picture={<Who name={worker.name} className="size-11 text-base @2xl/main:size-14 @2xl/main:text-lg" />} title={worker.name} detail="On your team" onPress={() => setPicked({ table: "cleaners", id: worker._id, name: worker.name, kind: "worker" })} /> : null}
            <Pick picture={<IconTile icon={UserPlusIcon} className="size-11 @2xl/main:size-14" />} title="Someone else" detail="A client, a cleaner or a supplier" onPress={() => setSide("who")} />
          </div>
        )
      ) : (
        <div className="grid grid-cols-2 gap-3 @2xl/main:grid-cols-3">
          {shown.map((kind) => (
            <Pick key={kind.id ?? kind.key} disabled={busy || (customerId !== null && place === undefined)} picture={<IconTile icon={kind.icon} className="size-11 @2xl/main:size-14" />} title={kind.title} detail={kind.detail} onPress={() => start(kind.key, kind.id)} />
          ))}
          <Pick picture={<IconTile icon={FilesIcon} className="size-11 @2xl/main:size-14" />} title="Something else" detail={`${rest} more kinds`} onPress={() => setSide("kinds")} />
        </div>
      )}

      <form
        className={cn("flex flex-wrap items-center gap-2.5 rounded-3xl p-4", WHITE)}
        onSubmit={(event) => {
          event.preventDefault();
          write();
        }}
      >
        <TextInput aria-label="Say what you need, in your own words" value={words} onChange={(event) => setWords(event.target.value)} placeholder="Or say what you need, in your own words" className="min-h-control-lg min-w-0 flex-1 basis-64 rounded-xl" />
        <Button type="submit" variant="primary" size="lg" loading={busy} className="flex-1 basis-36 @2xl/main:flex-none">
          <Sparkles aria-hidden /> Write it for me
        </Button>
        <Link href={`${AGREEMENTS_ROOT}/new?mode=upload${customerId ? `&customer=${customerId}` : ""}`} className={quietLink("flex-1 @2xl/main:flex-none")}>
          <Upload aria-hidden /> Bring one in
        </Link>
      </form>
      <p className={plainText}>{NOT_ADVICE}</p>

      <Side open={side === "who"} onClose={() => setSide(null)} title="Someone else">
        <div className="grid gap-5">
          <Field label="A client">
            <SearchableSelect value="" onValueChange={(id) => { const row = customers?.find((entry) => entry._id === id); if (row) { setPicked(clientFor(row)); setSide(null); } }} options={(customers ?? []).map(customerOption)} loading={customers === undefined} placeholder="Search by name" />
          </Field>
          {worker ? (
            <Field label="A cleaner">
              <SearchableSelect value="" onValueChange={(id) => { const row = cleaners?.find((entry) => entry._id === id); if (row) { setPicked({ table: "cleaners", id: row._id, name: row.name, kind: "worker" }); setSide(null); } }} options={(cleaners ?? []).map(cleanerOption)} loading={cleaners === undefined} placeholder="Search by name" />
            </Field>
          ) : null}
          <div className="grid gap-2 border-t border-border pt-5">
            <Button variant="outline" size="lg" onClick={() => (setPicked({ table: null, name: "No one yet" }), setSide(null))}>
              No one yet
            </Button>
            <p className={plainText}>For a supplier, a partner or someone who isn&apos;t in Selestial, start it blank and type their name in.</p>
          </div>
        </div>
      </Side>
      <Side open={side === "kinds"} onClose={() => setSide(null)} title="Every kind" wide>
        <KindList types={catalog.types} busy={busy} onStart={(key) => start(key)} templates={own} onTemplate={(template) => start(template.docType, template.id)} />
      </Side>
    </div>
  );
}

/** Every document the catalog offers, by family, each with how ready its words are. */
export function KindList({ types, busy, onStart, templates = [], onTemplate }: { types: readonly Type[]; busy: boolean; onStart: (key: string) => void; templates?: Catalog["templates"]; onTemplate?: (template: Catalog["templates"][number]) => void }) {
  const families = [...types.reduce((all, type) => all.set(type.family, [...(all.get(type.family) ?? []), type]), new Map<string, Type[]>())];
  return (
    <div className="grid gap-6">
      {templates.length ? (
        <section>
          <h3 className="text-sm font-semibold text-muted-foreground">Your templates</h3>
          <ul className="mt-1 divide-y divide-border">
            {templates.map((template) => (
              <li key={template.id} className="flex items-center justify-between gap-3 py-3">
                <span className="min-w-0">
                  <span className="block font-semibold tracking-[-0.015em] text-strong">{template.title}</span>
                  <span className="block text-sm text-muted-foreground">
                    Version {template.approvedVersion}
                    {template.review ? `, reviewed by ${template.review.reviewer}` : ", no recorded legal review"}
                  </span>
                </span>
                <Button size="sm" variant="primary" disabled={busy} onClick={() => onTemplate?.(template)}>
                  Use it
                </Button>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {families.map(([family, rows]) => (
        <section key={family}>
          <h3 className={cn("text-sm font-semibold text-muted-foreground", families.length === 1 && !templates.length && "sr-only")}>{family}</h3>
          <ul className="mt-1 divide-y divide-border">
            {rows.map((type) => (
              <li key={type.key} className="flex items-start justify-between gap-3 py-3">
                <span className="min-w-0">
                  <span className="flex items-center gap-1.5 font-semibold tracking-[-0.015em] text-strong">
                    {type.label}
                    {type.access !== "company" ? <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-label={type.access === "restricted" ? "Owner only" : "Owners and Managers"} /> : null}
                  </span>
                  {type.readiness !== "template" || type.note ? (
                    <span className="mt-0.5 block text-sm text-muted-foreground">
                      {type.readiness === "template" ? null : <span className={cn("font-medium", type.readiness === "specialist_review" && "text-strong")}>{READINESS[type.readiness]?.label}. </span>}
                      {type.note}
                    </span>
                  ) : null}
                </span>
                {type.canDraft ? (
                  <Button size="sm" variant="outline" disabled={busy} aria-label={`Start ${type.label}`} onClick={() => onStart(type.key)}>
                    Start
                  </Button>
                ) : (
                  <span className="text-sm text-muted-foreground">Not in your role</span>
                )}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
