"use client";

import { listText, SPREADSHEET_ACCEPT } from "@/lib/app/spreadsheet";
import { InputNotice } from "@/lib/app/request-error";

/**
 * Importing leads from a Meta instant form: the CSV a person downloads from Meta becomes one inquiry per lead for
 * Sales, once per Meta lead id. Nothing about permission to text or email is assumed from the file.
 */
import { useMutation } from "convex/react";
import { useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, useRun } from "@/components/app/form";
import { Upload } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

type Kind = "residential" | "commercial" | "short_term_rental";
const KINDS: { value: Kind; label: string }[] = [
  { value: "residential", label: "Home cleaning" },
  { value: "commercial", label: "Commercial or office cleaning" },
  { value: "short_term_rental", label: "Short-term rental turnovers" },
];

export function ImportLeads({ campaignId }: { campaignId?: Id<"marketingCampaigns"> }) {
  const { companyId } = useCompany();
  const importLeads = useMutation(api.marketingLeads.importLeads);
  const { busy, error, run } = useRun();
  const file = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<Kind>("residential");
  const [outcome, setOutcome] = useState<{ added: number; duplicates: number; rejected: number; matched: number; problems: string[] } | null>(null);
  return (
    <div className="grid content-start gap-2 rounded-xl border border-border p-3">
      <p className="text-sm font-medium text-strong">Import leads from a Meta instant form</p>
      <p className="text-xs text-muted-foreground">
        In Meta Business Suite or Ads Manager, open the form&apos;s leads and download them. Each lead becomes an inquiry for Sales, once, which Sales handles like any other inquiry under your Sales settings. The file doesn&apos;t record permission to text or email them, and none is assumed.
        {campaignId ? "" : " Leads are matched to a campaign by the Meta campaign id you recorded at launch."}
      </p>
      <Field label="What they asked about">
        <Select value={kind} onValueChange={(value) => value && setKind(value as Kind)} options={KINDS} />
      </Field>
      <Button size="sm" variant="outline" className="justify-self-start" loading={busy} onClick={() => file.current?.click()}>
        <Upload className="size-4" aria-hidden /> Choose the leads file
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
            if (chosen.size > 512 * 1024) throw new InputNotice("The file is larger than 512 KB. Download fewer leads at a time.");
            setOutcome(await importLeads({ companyId, ...(campaignId ? { campaignId } : {}), fileName: chosen.name, text: await listText(chosen), kind }));
          });
        }}
      />
      {outcome ? (
        <div role="status" className="grid gap-1 text-xs">
          <p className="text-success-foreground">
            {outcome.added} new inquir{outcome.added === 1 ? "y" : "ies"} for Sales{outcome.duplicates ? `; ${outcome.duplicates} already imported` : ""}
            {campaignId ? "" : `; ${outcome.matched} matched to a campaign`}.
          </p>
          {outcome.problems.slice(0, 5).map((p) => (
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
