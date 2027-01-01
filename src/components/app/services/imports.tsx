"use client";

/** What was read from a price list: sorted into services by Selestial, or every row as it was. Nothing becomes a draft until a person says so. */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { Answer } from "@/components/app/agreements/look";
import { HAIR, NEED, Row } from "@/components/app/buildings/look";
import { Box, Pills, Small } from "@/components/app/clients/look";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { FilesIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { buttonClasses } from "@/components/ui/button-variants";
import { useConfirm } from "@/components/ui/fields/confirm";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { plural } from "@/lib/app/client-words";
import { centsFrom, dollarsText, SERVICES_ROOT, servicePath } from "@/lib/app/services";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { shortCents } from "../../../../convex/lib/services/card";
import { CATEGORIES, CATEGORY_LABELS, type Category } from "../../../../convex/lib/services/spec";
import { Arranged, arrangedSays, type ImportView } from "./arranged";
import { Fold, SelLine, Tag, Words } from "./look";

type Method = "fixed" | "hourly_per_cleaner" | "hourly_per_crew" | "per_area" | "per_unit" | "recurring_package";
const UNITS: { id: Method; label: string }[] = [
  { id: "fixed", label: "A visit" },
  { id: "hourly_per_cleaner", label: "An hour, each cleaner" },
  { id: "hourly_per_crew", label: "An hour, the crew" },
  { id: "per_area", label: "A square foot" },
  { id: "per_unit", label: "Each one (room, window)" },
  { id: "recurring_package", label: "A month" },
];

export function ImportReview({ importId }: { importId: string }) {
  const { companyId } = useCompany();
  const data = useQuery(api.servicesImports.get, { companyId, importId: importId as Id<"serviceImports"> });
  const discard = useMutation(api.servicesImports.discard);
  const organize = useMutation(api.servicesImports.arrange);
  const { busy, error, run } = useRun();
  const { ask, element } = useConfirm();
  const [chosen, setChosen] = useState<"sorted" | "rows" | null>(null);
  if (!data)
    return (
      <div className="grid gap-4" role="status" aria-label="Opening your list">
        <Skeleton className="h-10 w-72 rounded-2xl" />
        <Skeleton className="h-80 rounded-3xl" />
      </div>
    );
  const pending = data.rows.filter((row) => row.decision === "pending").length;
  const sorted = data.arrangement;
  const view = !sorted ? "rows" : !data.rows.length ? "sorted" : (chosen ?? "sorted");
  const title = data.state === "failed" ? "It couldn’t be read." : data.state === "discarded" ? "You set this one aside." : view === "sorted" ? arrangedSays(data) : pending ? `${pending} ${pending === 1 ? "row" : "rows"} to check.` : "Every row is done.";
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {element}
      <Answer
        back={{ href: `${SERVICES_ROOT}/new?mode=import`, label: "Bring in prices" }}
        title={title}
        actions={sorted && data.rows.length && sorted.state !== "working" ? <Pills label="How to check it" items={[{ id: "sorted", label: "Sorted" }, { id: "rows", label: "Row by row" }]} at={view} onPick={setChosen} /> : null}
      />
      {data.state === "failed" ? (
        <Box trace label="What went wrong" className="grid justify-items-start gap-4">
          <SelLine title={data.error ?? "Nothing was brought in"} state="Needs you" />
          <Link href={`${SERVICES_ROOT}/new?mode=import`} className={buttonClasses({ variant: "primary" })}>
            Try another list
          </Link>
        </Box>
      ) : null}
      {!sorted && data.canArrange && data.canEdit ? (
        <Box trace label="Selestial" className="flex flex-wrap items-center justify-between gap-4">
          <SelLine title="It can find which rows go together" />
          <Button variant="primary" loading={busy} onClick={() => void run(async () => organize({ companyId, importId: data.id }))}>
            Sort it for me
          </Button>
        </Box>
      ) : null}
      {view === "sorted" ? <Arranged data={data} /> : data.rows.length ? <Rows data={data} /> : null}
      <FormError message={error} />
      <Fold icon={FilesIcon} title={data.name} detail={`Your list as you gave it. ${plural(data.source.split("\n").length, "line")}`}>
        <pre className="max-h-80 overflow-auto rounded-2xl bg-brand-500/[.05] p-3.5 text-sm whitespace-pre-wrap text-strong dark:bg-brand-500/12">{data.source}</pre>
        {data.state === "review" && data.canEdit ? (
          <Button
            variant="outline"
            className="justify-self-start"
            disabled={busy}
            onClick={() =>
              void ask({
                title: "Set the rest aside?",
                body: "Drafts you already made stay.",
                confirmLabel: "Set it aside",
                cancelLabel: "Keep checking",
                action: () => discard({ companyId, importId: data.id }),
              })
            }
          >
            Set the rest aside
          </Button>
        ) : null}
      </Fold>
    </div>
  );
}

type RowEdit = { name?: string; price?: string; method?: Method };
const priceText = (row: ImportView["rows"][number]) => (row.priceCents === null ? "" : row.method === "per_area" ? (row.priceCents / 100_000).toString() : dollarsText(row.priceCents));

/** Every row as it was read, each made a draft or skipped on its own. */
function Rows({ data }: { data: ImportView }) {
  const { companyId } = useCompany();
  const decide = useMutation(api.servicesImports.decide);
  const { busy, error, run } = useRun();
  const [category, setCategory] = useState<Category>("residential");
  const [edits, setEdits] = useState<Record<string, RowEdit>>({});
  return (
    <>
      {data.state === "review" && data.canEdit ? (
        <label className="grid max-w-xs gap-2">
          <span className="font-semibold tracking-[-0.02em] text-strong">Kind of cleaning</span>
          <Select value={category} onValueChange={(next) => setCategory((next ?? "residential") as Category)} options={CATEGORIES.map((c) => ({ value: c, label: CATEGORY_LABELS[c] }))} />
        </label>
      ) : null}
      <ul className="grid gap-3">
        {data.rows.map((row) => {
          const edit = edits[row.id] ?? {};
          const set = (patch: RowEdit) => setEdits((now) => ({ ...now, [row.id]: { ...now[row.id], ...patch } }));
          const price = edit.price ?? priceText(row);
          const method = edit.method ?? row.method ?? "";
          if (row.decision !== "pending" || !data.canEdit)
            return (
              <li key={row.id}>
                <Row title={row.name} detail={`${row.priceCents === null ? "No price" : row.method === "per_area" ? `$${row.priceCents / 100_000} a sq ft` : shortCents(row.priceCents)}. ${row.sourceRef}`} right={<Tag on={row.decision === "drafted"}>{row.decision === "drafted" ? "Draft made" : row.decision === "skipped" ? "Skipped" : "To check"}</Tag>} {...(row.serviceId ? { href: servicePath(row.serviceId) } : {})} />
              </li>
            );
          return (
            <li key={row.id}>
              <Box label={row.name} className="grid gap-4">
                <p className={cn("text-sm", row.flagWords.length ? NEED : "text-muted-foreground")}>
                  {row.sourceRef}
                  {row.flagWords.length ? `. ${row.flagWords.join(". ")}` : ""}
                </p>
                <div className="grid gap-3 @2xl/main:grid-cols-3">
                  <Words label="Its name" value={edit.name ?? row.name} max={80} onChange={(name) => set({ name })} />
                  <Words label={method === "per_area" ? "Dollars a sq ft" : "Price"} value={price} max={20} placeholder="Not in the list" onChange={(next) => set({ price: next })} />
                  <label className="grid content-start gap-2">
                    <span className="font-semibold tracking-[-0.02em] text-strong">For</span>
                    <Select value={method} onValueChange={(next) => set({ method: (next ?? undefined) as Method | undefined })} options={UNITS.map((unit) => ({ value: unit.id, label: unit.label }))} emptyLabel="Not clear, pick one" placeholder="Not clear, pick one" />
                    {row.unitRaw ? <span className="text-sm text-muted-foreground">Your list says “{row.unitRaw}”</span> : null}
                  </label>
                </div>
                <p className={cn("rounded-xl bg-brand-500/[.05] px-3.5 py-2.5 text-sm text-strong [overflow-wrap:anywhere] dark:bg-brand-500/12", HAIR)}>{row.raw}</p>
                {row.scope ? <Small>What it covers: {row.scope}</Small> : null}
                {method === "" && price ? <Small>Without what it’s for, the price stays an example until you say.</Small> : null}
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="primary"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        const picked = (edit.method ?? row.method ?? null) as Method | null;
                        const cents = price.trim() === "" ? null : picked === "per_area" ? Math.round(Number(price) * 100_000) : centsFrom(price);
                        await decide({ companyId, importId: data.id, rowId: row.id, decision: "draft", category, ...(edit.name ? { name: edit.name } : {}), ...(edit.price !== undefined ? { priceCents: cents } : {}), ...(edit.method ? { method: edit.method } : {}) });
                      })
                    }
                  >
                    Make it a draft
                  </Button>
                  <Button variant="outline" disabled={busy} onClick={() => void run(async () => decide({ companyId, importId: data.id, rowId: row.id, decision: "skip" }))}>
                    Skip it
                  </Button>
                </div>
              </Box>
            </li>
          );
        })}
      </ul>
      <FormError message={error} />
    </>
  );
}
