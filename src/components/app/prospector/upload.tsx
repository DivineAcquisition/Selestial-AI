"use client";

import { listText, SPREADSHEET_ACCEPT } from "@/lib/app/spreadsheet";
import { InputNotice } from "@/lib/app/request-error";

/**
 * An uploaded list: how Prospector works with no paid data provider at all (convex/prospectorImports.ts). The
 * browser reads the CSV and matches its columns; the server previews what it would keep and why it skips the
 * rest, then imports on the person's say-so. A list carries no consent: every business still goes through the fit
 * checks, verification and the Owner's permission to write.
 */
import { useMutation } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { csvCell, download } from "@/components/app/migration/context";
import { FileSpreadsheet, Upload } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { parseCsv } from "@/lib/app/csv";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { plural } from "./shared";

type Row = { name: string; website?: string; email?: string; contactName?: string; title?: string; phone?: string; street?: string; city?: string; state?: string; postalCode?: string; employees?: string; optedOut?: string };
type Key = keyof Row;

const COLUMNS: { key: Key; guesses: string[] }[] = [
  { key: "name", guesses: ["business", "business name", "company", "company name", "organization", "account", "account name", "name"] },
  { key: "website", guesses: ["website", "web", "url", "domain", "site"] },
  { key: "email", guesses: ["email", "e-mail", "email address", "contact email"] },
  { key: "contactName", guesses: ["contact", "contact name", "full name", "person"] },
  { key: "title", guesses: ["title", "job title", "role", "position"] },
  { key: "phone", guesses: ["phone", "phone number", "telephone"] },
  { key: "street", guesses: ["address", "street", "street address", "address 1", "address line 1"] },
  { key: "city", guesses: ["city", "town"] },
  { key: "state", guesses: ["state", "province", "region"] },
  { key: "postalCode", guesses: ["zip", "zip code", "postal code", "postcode"] },
  { key: "employees", guesses: ["employees", "employee count", "size", "headcount", "# employees", "number of employees", "company size", "employee range"] },
  { key: "optedOut", guesses: ["unsubscribed", "unsubscribe", "opted out", "opt out", "opt-out", "email opt out", "email opt-out", "do not contact", "do not email", "dnc"] },
];

function mapColumns(header: string[]): Partial<Record<Key, number>> {
  const lower = header.map((h) => h.trim().toLowerCase());
  const out: Partial<Record<Key, number>> = {};
  const used = new Set<number>();
  for (const column of COLUMNS) {
    const index = column.guesses.map((g) => lower.indexOf(g)).find((i) => i >= 0 && !used.has(i));
    if (index !== undefined) {
      out[column.key] = index;
      used.add(index);
    }
  }
  return out;
}

export function rowsOf(table: string[][]): { rows: Row[]; problem: string | null } {
  const [header, ...body] = table;
  if (!header) return { rows: [], problem: "The file is empty." };
  const map = mapColumns(header);
  if (map.name === undefined) return { rows: [], problem: "No business name column was found. Name a column “Business name” or “Company”." };
  // A contact's name in two columns, as most exports have it.
  const lower = header.map((h) => h.trim().toLowerCase());
  const names = map.contactName === undefined ? [["first name", "first"], ["last name", "last", "surname"]].map((guesses) => guesses.map((g) => lower.indexOf(g)).find((i) => i >= 0)).filter((i) => i !== undefined) : [];
  const rows: Row[] = [];
  for (const cells of body) {
    if (!cells.some((cell) => cell.trim())) continue;
    const row: Row = { name: "" };
    for (const [key, index] of Object.entries(map) as [Key, number][]) {
      const value = (cells[index] ?? "").trim();
      if (value) row[key] = value;
    }
    const contact = names.map((i) => (cells[i] ?? "").trim()).filter(Boolean).join(" ");
    if (contact) row.contactName = contact;
    rows.push(row);
  }
  return { rows, problem: rows.length ? null : "The file has a header but no rows." };
}

/** The rows that were left out, as they were in the file, each with why: put them right and upload them again. Row 1 is the header. */
export function skippedCsv(rows: readonly Row[], skipped: readonly { row: number; reason: string }[]): string {
  const left = skipped.flatMap(({ row, reason }) => (rows[row - 2] ? [{ row: rows[row - 2]!, reason }] : []));
  const used = COLUMNS.filter(({ key }) => left.some(({ row }) => row[key]));
  return [[...used.map(({ guesses }) => guesses[0]!.replace(/^./, (letter) => letter.toUpperCase())), "Why it was left out"], ...left.map(({ row, reason }) => [...used.map(({ key }) => row[key] ?? ""), reason])].map((cells) => cells.map(csvCell).join(",")).join("\n");
}

type Preview = { rows: number; kept: number; duplicates: number; skipped: { row: number; reason: string }[]; preview?: { name: string; domain: string | null; email: string | null; city: string | null }[] };

/** `campaignId`: the list is offered in that campaign for choosing. Uploading chooses nobody and emails nobody. */
export function UploadList({ canManage, campaignId }: { canManage: boolean; campaignId?: Id<"prospectorCampaigns"> }) {
  const { companyId, prospectorViews } = useCompany();
  const importRows = useMutation(api.prospectorImports.importRows);
  const { busy, error, run, setError } = useRun();
  const [file, setFile] = useState<{ name: string; key: string; rows: Row[] } | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [done, setDone] = useState<Preview | null>(null);

  const read = (picked: File | undefined) =>
    run(async () => {
      setPreview(null);
      setDone(null);
      if (!picked) return;
      if (picked.size > 5 * 1024 * 1024) throw new InputNotice("The file is larger than 5 MB. Split it and upload the parts.");
      const text = await listText(picked);
      const { rows, problem } = rowsOf(parseCsv(text));
      if (problem) {
        setError(problem);
        return;
      }
      const key = `${picked.name}:${picked.size}:${picked.lastModified}`;
      setFile({ name: picked.name, key, rows });
      setPreview(await importRows({ companyId, key, fileName: picked.name, rows, dryRun: true, ...(campaignId ? { campaignId } : {}) }));
    });

  const commit = () =>
    run(async () => {
      if (!file) return;
      setDone(await importRows({ companyId, key: file.key, fileName: file.name, rows: file.rows, dryRun: false, ...(campaignId ? { campaignId } : {}) }));
      setPreview(null);
      setFile(null);
    });

  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted-foreground">
        Upload a spreadsheet of businesses you&apos;d like approached: a chamber of commerce list, a trade show&apos;s exhibitors, your own research. It needs a business name column; a website, email, contact and address help. Uploads cost no credits.
      </p>
      {canManage ? (
        <label className="flex w-fit cursor-pointer items-center gap-2 rounded-lg border border-border bg-background px-3 py-2 text-sm font-medium text-strong hover:bg-muted/50 focus-within:outline-2 focus-within:outline-brand-500">
          <Upload className="size-4" aria-hidden />
          Choose an Excel or CSV file
          <input type="file" accept={SPREADSHEET_ACCEPT} className="sr-only" onChange={(e) => void read(e.target.files?.[0])} disabled={busy} />
        </label>
      ) : (
        <p className="text-sm text-muted-foreground">An Owner or manager can upload lists.</p>
      )}
      <FormError message={error} />
      {preview && file ? (
        <div className="grid gap-3 rounded-xl border border-border bg-background/60 p-3.5">
          <p className="flex items-center gap-2 text-sm text-strong">
            <FileSpreadsheet className="size-4 text-muted-foreground" aria-hidden />
            {file.name}: {plural(preview.kept, "business", "businesses")} to research out of {plural(preview.rows, "row")}
            {preview.duplicates ? `, ${plural(preview.duplicates, "duplicate")} left out` : ""}.
          </p>
          {preview.preview?.length ? (
            <ul className="grid gap-1 text-xs text-muted-foreground">
              {preview.preview.slice(0, 8).map((row) => (
                <li key={`${row.name}-${row.domain ?? row.email ?? ""}`} className="truncate">
                  <span className="text-foreground">{row.name}</span>
                  {row.domain ? ` · ${row.domain}` : ""}
                  {row.city ? ` · ${row.city}` : ""}
                </li>
              ))}
              {preview.kept > 8 ? <li>and {plural(preview.kept - 8, "more")}</li> : null}
            </ul>
          ) : null}
          {preview.skipped.length ? (
            <details className="text-xs text-muted-foreground">
              <summary className="cursor-pointer text-foreground">{plural(preview.skipped.length, "row")} skipped</summary>
              <ul className="mt-1 grid gap-0.5">
                {preview.skipped.slice(0, 50).map((row) => (
                  <li key={row.row}>
                    Row {row.row}: {row.reason}
                  </li>
                ))}
              </ul>
              {prospectorViews ? (
                <Button size="sm" variant="outline" className="mt-2" onClick={() => download("left-out.csv", skippedCsv(file.rows, preview.skipped))}>
                  Download these rows
                </Button>
              ) : null}
            </details>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" loading={busy} disabled={!preview.kept} onClick={() => void commit()}>
              Add {plural(preview.kept, "business", "businesses")}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => (setPreview(null), setFile(null))}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
      {done ? (
        <p className="text-sm text-foreground">
          Added {plural(done.kept, "business", "businesses")}. Prospector checks each one for fit before anything else; none is contacted because it was on a list.
        </p>
      ) : null}
    </div>
  );
}
