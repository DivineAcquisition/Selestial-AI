"use client";

/**
 * Staff › Growth › Contacts › Import: a reviewed CSV import in four steps (upload, map, preview, add) with a
 * summary at the end. Nothing is created until the preview is approved. An import never opts anyone in: a
 * consent column is kept as a claim to check, and imported contacts don't start journeys.
 */
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { Field, FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { EmptyState, FilterTabs, ListSkeleton, StatTile, formatWhen } from "@/components/staff/ui";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { SOURCE_OPTIONS, selectClass } from "./shared";

const MAX_BYTES = 1_500_000;

function Upload() {
  const upload = useMutation(api.growthImports.upload);
  const recent = useQuery(api.growthImports.list, {});
  const campaigns = useQuery(api.growthCampaigns.options, {});
  const router = useRouter();
  const { run, busy, error, setError } = useRun();
  const [file, setFile] = useState<File | null>(null);
  const [source, setSource] = useState("import");
  const [detail, setDetail] = useState("");
  const [campaign, setCampaign] = useState("");
  return (
    <div className="grid gap-5">
      <Panel title="1. Upload a CSV">
        <form
          className="grid gap-3 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (!file) return;
            if (file.size > MAX_BYTES) {
              setError("That file is too large. Split it into files under 1.5 MB.");
              return;
            }
            void run(async () => {
              const csv = await file.text();
              const id = await upload({ name: file.name, csv, source: source as "import", sourceDetail: detail || undefined, campaignId: (campaign || undefined) as Id<"growthCampaigns"> | undefined });
              router.replace(`/staff/growth/contacts/import?id=${id}`);
            });
          }}
        >
          <Field label="File" hint="A header row, then one contact per row. Up to 2,000 rows.">
            <input type="file" accept=".csv,text/csv" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" />
          </Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Where these contacts came from">
              <select className={selectClass} value={source} onChange={(e) => setSource(e.target.value)}>
                <option value="import">A list (import)</option>
                {SOURCE_OPTIONS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Detail">
              <Input value={detail} onChange={(e) => setDetail(e.target.value)} placeholder="Event, list or group name" />
            </Field>
            {campaigns?.length ? (
              <Field label="Campaign">
                <select className={selectClass} value={campaign} onChange={(e) => setCampaign(e.target.value)}>
                  <option value="">None</option>
                  {campaigns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">Importing never gives permission to message anyone. Imported contacts are not enrolled in journeys.</p>
          <FormError message={error} />
          <Button type="submit" size="sm" className="w-fit" disabled={busy || !file}>
            Upload and map columns
          </Button>
        </form>
      </Panel>
      <Panel title="Recent imports">
        {recent === undefined ? (
          <div className="p-4">
            <ListSkeleton rows={1} />
          </div>
        ) : recent.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">No imports yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {recent.map((r) => (
              <li key={r.id}>
                <Link href={`/staff/growth/contacts/import?id=${r.id}`} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-sm hover:bg-muted/40">
                  <span className="font-medium text-strong">{r.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {r.state} · {r.counts.rows} rows · {r.counts.created} added · {formatWhen(r.createdAt)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

const STATUS_VARIANT: Record<string, "outline" | "success" | "error" | "warning" | "info"> = { valid: "success", invalid: "error", duplicate: "warning", created: "success", updated: "info", skipped: "outline" };

function Review({ importId }: { importId: Id<"growthImports"> }) {
  const data = useQuery(api.growthImports.get, { importId });
  const review = useMutation(api.growthImports.review);
  const commit = useMutation(api.growthImports.commit);
  const discard = useMutation(api.growthImports.discard);
  const router = useRouter();
  const { run, busy, error } = useRun();
  const [mapping, setMapping] = useState<Record<string, string> | null>(null);
  const [policy, setPolicy] = useState<"skip" | "update_empty" | null>(null);
  const [filter, setFilter] = useState<"all" | "invalid" | "duplicate">("all");
  if (data === undefined) return <ListSkeleton rows={3} />;
  if (data === null) return <EmptyState title="That import doesn't exist" />;
  const map = mapping ?? data.mapping;
  const dup = policy ?? data.duplicatePolicy;
  const editable = data.state === "mapping" || data.state === "previewed";
  const processed = data.counts.created + data.counts.updated + data.counts.skipped;
  const total = data.counts.valid + data.counts.duplicates;
  const shownRows = data.rows.filter((r) => filter === "all" || r.status === filter);
  return (
    <div className="grid gap-5">
      <div className="grid gap-3 sm:grid-cols-4">
        <StatTile label="Rows" value={data.counts.rows} />
        <StatTile label="Ready to add" value={data.state === "mapping" ? "—" : data.counts.valid} tone="success" />
        <StatTile label="Already on record" value={data.state === "mapping" ? "—" : data.counts.duplicates} tone={data.counts.duplicates ? "warning" : "neutral"} />
        <StatTile label="Can't be added" value={data.state === "mapping" ? "—" : data.counts.invalid} tone={data.counts.invalid ? "danger" : "neutral"} />
      </div>
      {editable ? (
        <Panel flush title="2. Map the columns">
          <div className="grid gap-3 p-4 sm:p-5">
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {data.headers.map((h) => (
                <label key={h} className="grid gap-1 text-sm">
                  <span className="truncate text-xs text-muted-foreground">Column “{h}”</span>
                  <select className={selectClass} value={map[h] ?? ""} onChange={(e) => setMapping({ ...map, [h]: e.target.value })}>
                    <option value="">Don&apos;t import</option>
                    {data.fields.map((f) => (
                      <option key={f.key} value={f.key}>
                        {f.words}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
            <Field label="Someone already on record (same email or phone)">
              <select className={selectClass} value={dup} onChange={(e) => setPolicy(e.target.value as "skip")}>
                <option value="skip">Skip them</option>
                <option value="update_empty">Fill in only what their record is missing</option>
              </select>
            </Field>
            <p className="text-xs text-muted-foreground">Matching is on exact email or mobile only, never on company name or website. A consent column is kept as a claim to verify; nobody is opted in.</p>
            <Button size="sm" className="w-fit" disabled={busy} onClick={() => void run(() => review({ importId, mapping: map, duplicatePolicy: dup }))}>
              {data.state === "previewed" ? "Check again" : "Check every row"}
            </Button>
          </div>
        </Panel>
      ) : null}
      {data.state !== "mapping" ? (
        <Panel title={data.state === "committed" ? "Result" : "3. Preview"} action={<FilterTabs label="Rows" value={filter} onChange={setFilter} options={[{ value: "all", label: "All" }, { value: "invalid", label: "Problems", count: data.counts.invalid }, { value: "duplicate", label: "On record", count: data.counts.duplicates }]} />} flush>
          {data.state === "committed" ? (
            <div className="grid gap-1 border-b border-border px-4 py-3 text-sm">
              <p>
                {processed < total ? `Adding… ${processed} of ${total}` : "Done."} <span className="font-medium text-strong">{data.counts.created} added</span>, {data.counts.updated} updated, {data.counts.skipped} skipped, {data.counts.invalid} not added because of problems.
              </p>
              <Link href="/staff/growth/contacts?view=all" className="text-xs underline underline-offset-4">
                See them in Contacts
              </Link>
            </div>
          ) : null}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm">
              <thead className="bg-muted/50 text-left text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Row</th>
                  <th className="px-3 py-2 font-medium">Contact</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {shownRows.map((r) => {
                  const pick = (field: string) => Object.entries(map).find(([, f]) => f === field)?.[0];
                  const label = [pick("name"), pick("company"), pick("email"), pick("phone")].map((h) => (h ? r.values[h] : undefined)).filter(Boolean).join(" · ");
                  return (
                    <tr key={r.index}>
                      <td className="px-3 py-2 text-xs text-muted-foreground tabular-nums">{r.index + 2}</td>
                      <td className="max-w-80 truncate px-3 py-2">{label || "—"}</td>
                      <td className="px-3 py-2">
                        <Badge size="sm" variant={STATUS_VARIANT[r.status] ?? "outline"}>
                          {r.status}
                        </Badge>
                      </td>
                      <td className="px-3 py-2 text-xs text-muted-foreground">
                        {r.issues.join("; ")}
                        {r.match ? (
                          <>
                            {r.issues.length ? " · " : ""}
                            <Link href={`/staff/growth/contacts/${r.match.id}`} className="underline underline-offset-2">
                              {r.match.title}
                            </Link>
                          </>
                        ) : null}
                        {r.prospectId && !r.match ? (
                          <Link href={`/staff/growth/contacts/${r.prospectId}`} className="underline underline-offset-2">
                            Open
                          </Link>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          {data.shown < data.counts.rows ? <p className="px-4 py-2 text-xs text-muted-foreground">Showing the first {data.shown} rows; the counts above cover all {data.counts.rows}.</p> : null}
        </Panel>
      ) : null}
      {data.state === "previewed" ? (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" disabled={busy || total === 0} onClick={() => void run(() => commit({ importId }))}>
            4. Add {data.counts.valid} contact{data.counts.valid === 1 ? "" : "s"}
            {data.counts.duplicates && dup === "update_empty" ? ` and fill in ${data.counts.duplicates}` : ""}
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(async () => { await discard({ importId }); router.replace("/staff/growth/contacts/import"); })}>
            Discard
          </Button>
        </div>
      ) : null}
      {data.state === "discarded" ? <p className="text-sm text-muted-foreground">This import was discarded. Nothing was added.</p> : null}
      <FormError message={error} />
    </div>
  );
}

export function GrowthImport() {
  const params = useSearchParams();
  const id = params.get("id") as Id<"growthImports"> | null;
  return (
    <div className="grid gap-5">
      <PageHeader title="Import contacts" crumbs={[{ label: "Contacts", href: "/staff/growth/contacts" }, { label: "Import" }]} lead="Upload, map, preview, then add. Nothing is created until you approve the preview." />
      {id ? <Review key={id} importId={id} /> : <Upload />}
    </div>
  );
}
