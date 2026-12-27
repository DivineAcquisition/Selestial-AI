"use client";

/**
 * The example in "How a campaign works" (guide.tsx): a worked campaign built from fixtures, so an Owner can see what Prospector does before spending
 * anything. It reads and writes no records, searches nothing and sends nothing; every business, person and address on
 * it is made up and says so.
 */
import { useState } from "react";

import { Info } from "@/components/icons";
import { Badge } from "@/components/ui/badge";

import { BuildingThumb } from "./look";

export const EXAMPLE = {
  name: "Baltimore dental offices",
  status: "Waiting for your review",
  selected: 18,
  verified: 12,
  needContact: 4,
  excluded: 2,
  sender: "Avery Cleaning Co. <outreach@averycleaning.example>",
  rows: [
    { name: "Harborview Family Dental", place: "Baltimore, MD", buyer: "Office manager", state: "Verified", why: "Dental office in your service area, two locations." },
    { name: "Fells Point Orthodontics", place: "Baltimore, MD", buyer: "Practice administrator", state: "Verified", why: "Opened a second office this year, per its website." },
    { name: "Roland Park Pediatric Dentistry", place: "Baltimore, MD", buyer: "Not found yet", state: "Needs a contact", why: "Fits; no buyer's work address yet." },
    { name: "Canton Smiles", place: "Baltimore, MD", buyer: "Office manager", state: "Excluded", why: "Already one of your customers." },
  ],
  email: {
    to: "Dana Ruiz, Office manager <dana@harborviewdental.example>",
    subject: "Evening cleaning for Harborview Family Dental",
    body: `Hi Dana,

I saw that Harborview Family Dental opened its second office on Boston Street this spring. We provide after-hours medical office cleaning and disinfection for dental practices in Baltimore, and we're licensed and insured.

Would a short walkthrough be useful? It takes about 45 minutes, and you'll have a written estimate within two business days.

Schedule a walkthrough: https://app.selestial.example/c/visit/example

Thanks,
Avery Cleaning Co.

—
Avery Cleaning Co. · 410 Example Ave, Baltimore, MD 21201
This is a business offer. Don't want these emails? https://app.selestial.example/u/example`,
  },
} as const;

/** The first part of "How a campaign works" (guide.tsx): one made-up business, what is known, and the email it gets. */
export function ExampleCampaign() {
  const e = EXAMPLE;
  const [open, setOpen] = useState(false);
  return (
    <section aria-label="Example campaign" className="grid min-w-0 gap-4">
      <p className="flex items-start gap-2 text-sm text-muted-foreground">
        <Info className="mt-0.5 size-4 shrink-0" aria-hidden /> An example. Every business, person and address here is made up. Nothing was searched, no credits were used and nothing is sent.
      </p>
      <div className="grid min-w-0 items-start gap-4 @4xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
        <div className="rounded-[1.5rem] border border-border bg-card p-4 shadow-(--elevation-xs) sm:p-5">
          <p className="font-heading text-xl font-semibold tracking-[-0.03em] text-strong">{e.name}</p>
          <p className="mt-1 text-sm text-muted-foreground">
            {e.selected} businesses selected. {e.verified} verified. {e.needContact} need a contact. {e.excluded} excluded.
          </p>
          <ul className="mt-3 grid divide-y divide-border">
            {e.rows.map((row) => (
              <li key={row.name} className="flex min-w-0 items-center gap-3 py-3">
                <BuildingThumb target="dental" size="sm" />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-base font-semibold text-strong">{row.name}</p>
                  <p className="text-sm text-muted-foreground">{row.why}</p>
                </div>
                <Badge variant={row.state === "Verified" ? "success" : row.state === "Excluded" ? "outline" : "warning"} size="sm">
                  {row.state}
                </Badge>
              </li>
            ))}
          </ul>
        </div>
        <div className="rounded-[1.5rem] border border-border bg-card p-4 shadow-(--elevation-sm) sm:p-6">
          <p className="text-sm text-muted-foreground">To {e.email.to}</p>
          <p className="text-sm text-muted-foreground">From {e.sender}</p>
          <p className="mt-3 font-heading text-xl leading-tight font-semibold tracking-[-0.03em] text-strong">{e.email.subject}</p>
          <p className="mt-3 text-base leading-relaxed whitespace-pre-line text-foreground [overflow-wrap:anywhere]">{e.email.body}</p>
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="mt-3 min-h-9 text-sm font-semibold text-brand-300 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
            Why this email?
          </button>
          {open ? <p className="mt-1 text-sm text-muted-foreground">The opening uses one fact from the practice&apos;s own website, with its source and date. Everything else comes from your published services and confirmed claims. The link is made by Selestial for this one thread; it carries no personal details.</p> : null}
        </div>
      </div>
    </section>
  );
}
