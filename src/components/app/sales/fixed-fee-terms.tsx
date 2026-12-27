"use client";

/** The choices a fixed monthly fee needs before a proposal can go. Neither is chosen for the person: the client reads both. */
import type { ProposalDraft } from "../../../../convex/lib/sales/draft";
import { Field } from "@/components/app/form";
import { CentsField } from "@/components/ui/fields";
import { Select } from "@/components/ui/selection";

type Terms = NonNullable<ProposalDraft["terms"]["fixedMonthly"]>;

export function FixedFeeTerms({ sites, value, onChange }: { sites: number; value: Terms; onChange: (next: Terms) => void }) {
  return (
    <div className="grid gap-3 rounded-xl border border-border p-3 sm:grid-cols-2">
      <Field label="Invoice each month">
        <Select value={value.timing ?? ""} placeholder="Choose" onValueChange={(next) => onChange({ ...value, timing: (next || undefined) as Terms["timing"] })} options={[{ value: "start", label: "At the start of the month" }, { value: "end", label: "At the end of the month" }]} />
      </Field>
      <Field label="A part month" hint="When service starts or ends partway through one.">
        <Select value={value.partMonth ?? ""} placeholder="Choose" onValueChange={(next) => onChange({ ...value, partMonth: (next || undefined) as Terms["partMonth"] })} options={[{ value: "days", label: "Billed by the day" }, { value: "full", label: "Billed in full" }]} />
      </Field>
      {sites > 1 ? (
        <Field className="sm:col-span-2" label="One price for all sites (optional)" hint="Leave it empty to add up each site's monthly price. One price has no share for each site until you divide it, so no site's margin is worked out.">
          <CentsField cents={value.cents ?? null} onCents={(cents) => onChange({ ...value, cents: cents ?? undefined })} />
        </Field>
      ) : null}
      <p className="text-xs text-muted-foreground sm:col-span-2">Each month&apos;s invoice is a draft you review. The visits in it are never invoiced separately.</p>
    </div>
  );
}
