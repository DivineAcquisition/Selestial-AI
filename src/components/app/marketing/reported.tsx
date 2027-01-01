"use client";

import { listText, SPREADSHEET_ACCEPT } from "@/lib/app/spreadsheet";
import { InputNotice } from "@/lib/app/request-error";

/**
 * A campaign's reported results, day by day, with where each day came from: Google or Meta (read only), a file the
 * Owner imported, or what someone typed in. A day reported by the platform itself is the one counted; an import
 * beats a hand entry for the same day. What Selestial matched in its own records is never typed in here.
 */
import { useMutation } from "convex/react";
import { useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Trash2, Upload } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { centsFrom, longDay } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { calendarDate } from "@/lib/app/finance";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { ReadNow } from "./connections";
import { ImportLeads } from "./leads";
import { dollars } from "./shared";

const SOURCE: Record<string, string> = { google: "Google Ads", meta: "Meta", import: "Imported file", manual: "Entered by hand" };

export function ReportedResults({ campaignId, canRead }: { campaignId: Id<"marketingCampaigns">; canRead: boolean }) {
  const { companyId, timezone } = useCompany();
  const data = useStableQuery(api.marketingResults.reported, { companyId, campaignId });
  const remove = useMutation(api.marketingResults.removeResult);
  const removing = useRun();
  if (!data) return null;
  return (
    <section aria-labelledby="reported-days" className="grid gap-4 rounded-2xl border border-border p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 id="reported-days" className="text-sm font-semibold text-strong">
            Reported, day by day
          </h3>
          <p className="text-xs text-muted-foreground">{data.platform === "google" ? "Read from Google Ads when it is connected, or entered here." : data.platform === "meta" ? "Read from Meta when it is connected, or entered here." : "Local Services Ads and organic posts aren't read automatically: enter or import them here."}</p>
        </div>
        {data.platform ? <ReadNow canRead={canRead} campaignId={campaignId} /> : null}
      </div>
      {data.canEdit ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <EnterDay campaignId={campaignId} />
          <ImportFile campaignId={campaignId} />
          {data.channel === "meta_lead_form" ? <ImportLeads campaignId={campaignId} /> : null}
        </div>
      ) : null}
      {data.rows.length ? (
        <div className="relative overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead>
              <tr className="text-xs text-muted-foreground">
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  Day
                </th>
                <th scope="col" className="px-3 py-2 text-left font-medium">
                  From
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Spend
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Impressions
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Clicks
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Platform&apos;s leads
                </th>
                <th scope="col" className="px-3 py-2">
                  <span className="sr-only">Remove</span>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {data.rows.map((row) => (
                <tr key={row.id}>
                  <th scope="row" className="px-3 py-2 text-left font-medium whitespace-nowrap text-strong">
                    {calendarDate(row.day)}
                  </th>
                  <td className="px-3 py-2 text-xs whitespace-nowrap text-muted-foreground">{SOURCE[row.source] ?? row.source}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{dollars(row.spendCents)}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{row.impressions.toLocaleString("en-US")}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{row.clicks.toLocaleString("en-US")}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{row.platformLeads}</td>
                  <td className="px-3 py-2 text-right">
                    {data.canEdit && (row.source === "manual" || row.source === "import") ? (
                      <Button size="xs" variant="ghost" aria-label={`Remove ${calendarDate(row.day)} (${SOURCE[row.source]})`} loading={removing.busy} onClick={() => void removing.run(() => remove({ companyId, resultId: row.id }))}>
                        <Trash2 className="size-3.5" aria-hidden />
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No days reported yet.</p>
      )}
      <FormError message={removing.error} />
      {data.imports.length ? (
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer font-medium text-strong">Files imported ({data.imports.length})</summary>
          <ul className="mt-2 grid gap-1.5">
            {data.imports.map((file) => (
              <li key={file.id}>
                <span className="font-medium text-strong">{file.fileName}</span>, {longDay(file.createdAt, timezone)}: {file.accepted} day{file.accepted === 1 ? "" : "s"} added, {file.replaced} replaced{file.rejected ? `, ${file.rejected} skipped` : ""}.
                {file.problems.length ? <span className="block">{file.problems.slice(0, 3).join(" ")}</span> : null}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </section>
  );
}

function EnterDay({ campaignId }: { campaignId: Id<"marketingCampaigns"> }) {
  const { companyId } = useCompany();
  const enter = useMutation(api.marketingResults.enterResults);
  const { busy, error, run } = useRun();
  const [day, setDay] = useState("");
  const [spend, setSpend] = useState("");
  const [impressions, setImpressions] = useState("");
  const [clicks, setClicks] = useState("");
  const [leads, setLeads] = useState("");
  const [saved, setSaved] = useState<string | null>(null);
  const whole = (text: string) => (text.trim() ? Math.round(Number(text.replace(/,/g, ""))) : 0);
  return (
    <form
      className="grid gap-3 rounded-xl border border-border p-3"
      onSubmit={(event) => {
        event.preventDefault();
        setSaved(null);
        void run(async () => {
          const spendCents = spend.trim() ? centsFrom(spend) : 0;
          if (spendCents === null) throw new InputNotice("Spend: write an amount, like 42.50.");
          const out = await enter({ companyId, campaignId, day, spendCents, impressions: whole(impressions), clicks: whole(clicks), platformLeads: whole(leads) });
          setSaved(out.created ? `Saved ${calendarDate(day)}.` : `Replaced what was entered for ${calendarDate(day)}.`);
        });
      }}
    >
      <p className="text-sm font-medium text-strong">Enter a day by hand</p>
      <div className="grid grid-cols-2 gap-2 @2xl/main:grid-cols-4">
        <Field label="Day" className="col-span-2 @2xl/main:col-span-4">
          <TextInput type="date" value={day} onChange={(event) => setDay(event.target.value)} required />
        </Field>
        <Field label="Spend">
          <TextInput inputMode="decimal" value={spend} onChange={(event) => setSpend(event.target.value)} placeholder="0" />
        </Field>
        <Field label="Impressions">
          <TextInput inputMode="numeric" value={impressions} onChange={(event) => setImpressions(event.target.value)} placeholder="0" />
        </Field>
        <Field label="Clicks">
          <TextInput inputMode="numeric" value={clicks} onChange={(event) => setClicks(event.target.value)} placeholder="0" />
        </Field>
        <Field label="Leads">
          <TextInput inputMode="numeric" value={leads} onChange={(event) => setLeads(event.target.value)} placeholder="0" />
        </Field>
      </div>
      <p className="text-2xs text-muted-foreground">As the ad platform showed them. Leads are the platform&apos;s count, kept apart from the inquiries Selestial matched.</p>
      <FormError message={error} />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" loading={busy} disabled={!day}>
          Save the day
        </Button>
        {saved ? (
          <span role="status" className="text-xs text-success-foreground">
            {saved}
          </span>
        ) : null}
      </div>
    </form>
  );
}

function ImportFile({ campaignId }: { campaignId: Id<"marketingCampaigns"> }) {
  const { companyId } = useCompany();
  const importResults = useMutation(api.marketingResults.importResults);
  const { busy, error, run } = useRun();
  const file = useRef<HTMLInputElement>(null);
  const [outcome, setOutcome] = useState<{ days: number; replaced: number; problems: string[]; campaignsInFile: string[] } | null>(null);
  return (
    <div className="grid content-start gap-2 rounded-xl border border-border p-3">
      <p className="text-sm font-medium text-strong">Import a results file</p>
      <p className="text-xs text-muted-foreground">Export this campaign by day from Meta Ads Manager or Google Ads as Excel or CSV, with Day, Amount spent or Cost, Impressions, Clicks and Results or Conversions. Only dates and numbers are read.</p>
      <Button size="sm" variant="outline" className="justify-self-start" loading={busy} onClick={() => file.current?.click()}>
        <Upload className="size-4" aria-hidden /> Choose an Excel or CSV file
      </Button>
      <input
        ref={file}
        type="file"
        accept={SPREADSHEET_ACCEPT}
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(event) => {
          const chosen = event.target.files?.[0];
          event.target.value = "";
          if (!chosen) return;
          setOutcome(null);
          void run(async () => {
            if (chosen.size > 512 * 1024) throw new InputNotice("The file is larger than 512 KB. Export fewer days or columns.");
            const text = await listText(chosen);
            setOutcome(await importResults({ companyId, campaignId, fileName: chosen.name, text }));
          });
        }}
      />
      {outcome ? (
        <div role="status" className="grid gap-1 text-xs">
          <p className="text-success-foreground">
            {outcome.days} day{outcome.days === 1 ? "" : "s"} imported{outcome.replaced ? `, ${outcome.replaced} replacing earlier imports` : ""}.
          </p>
          {outcome.campaignsInFile.length > 1 ? <p className="text-warning-foreground">The file names {outcome.campaignsInFile.length} campaigns. All its rows were added to this campaign; export one campaign at a time.</p> : null}
          {outcome.problems.map((p) => (
            <p key={p} className="text-muted-foreground">
              {p}
            </p>
          ))}
        </div>
      ) : null}
      <FormError message={error} />
    </div>
  );
}
