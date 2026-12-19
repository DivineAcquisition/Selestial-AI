"use client";

/**
 * "See an example": a worked campaign built from fixtures, so an Owner can see what Prospector does before spending
 * anything. It reads and writes no records, searches nothing and sends nothing; every business, person and address on
 * it is made up and says so.
 */
import Link from "next/link";
import { useState } from "react";

import { AgentAvatar, eyebrow } from "@/components/app/agent";
import { PageHeader, Panel } from "@/components/app/shell";
import { ArrowRight, Info, Mail } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

import { PROSPECTOR_LEAD, PROSPECTOR_PATH } from "./shared";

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

export function ProspectorExample() {
  const [open, setOpen] = useState(false);
  const e = EXAMPLE;
  return (
    <>
      <PageHeader title="Example campaign" lead={PROSPECTOR_LEAD} crumbs={[{ label: "Prospector", href: PROSPECTOR_PATH }, { label: "Example" }]} />
      <div className="grid gap-5">
        <p className="flex items-start gap-2 rounded-xl border border-brand-500/30 bg-brand-500/8 px-3.5 py-2.5 text-sm text-foreground">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden /> An example. Every business, person and address here is made up. Nothing was searched, no credits were used and nothing is sent.
        </p>
        <section className="relative overflow-hidden rounded-2xl border border-border bg-card" aria-label="Example campaign">
          <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-28 bg-[radial-gradient(120%_140%_at_0%_0%,color-mix(in_oklab,var(--color-brand-500)_12%,transparent),transparent_70%)]" />
          <div className="relative flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-3">
              <AgentAvatar agent="prospector" size="md" />
              <div className="min-w-0">
                <p className={eyebrow}>Example</p>
                <h2 className="mt-1 font-heading text-xl text-strong">
                  {e.name} · {e.status}
                </h2>
                <p className="mt-1 text-sm text-foreground">
                  {e.selected} businesses selected. {e.verified} verified. {e.needContact} need a contact. {e.excluded} excluded.
                </p>
                <p className="mt-1 flex items-center gap-1.5 text-sm text-muted-foreground">
                  <Mail className="size-4" aria-hidden /> {e.sender}
                </p>
              </div>
            </div>
            <Button size="lg" onClick={() => setOpen(true)} aria-expanded={open}>
              Review first email <ArrowRight className="size-4" aria-hidden />
            </Button>
          </div>
        </section>

        {open ? (
          <Panel title="The first email">
            <div className="grid gap-3">
              <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
                <dt className="text-muted-foreground">To</dt>
                <dd className="text-foreground">{e.email.to}</dd>
                <dt className="text-muted-foreground">From</dt>
                <dd className="text-foreground">{e.sender}</dd>
                <dt className="text-muted-foreground">Subject</dt>
                <dd className="text-strong">{e.email.subject}</dd>
              </dl>
              <pre className="whitespace-pre-wrap break-words rounded-xl border border-border bg-background/70 p-3.5 font-sans text-sm leading-relaxed text-foreground">{e.email.body}</pre>
              <p className="text-sm text-muted-foreground">
                Why this email: the opening uses one fact from the practice&apos;s own website, with its source and date. Everything else comes from your published services and confirmed claims. The link is made by Selestial for this one thread; it carries no personal details.
              </p>
            </div>
          </Panel>
        ) : null}

        <Panel title="The businesses">
          <ul className="grid gap-2">
            {e.rows.map((row) => (
              <li key={row.name} className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-border bg-background/60 px-3.5 py-3">
                <div className="min-w-0">
                  <p className="font-medium text-strong">{row.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {row.place} · {row.buyer}
                  </p>
                  <p className="mt-1 text-sm text-muted-foreground">{row.why}</p>
                </div>
                <Badge variant={row.state === "Verified" ? "success" : row.state === "Excluded" ? "outline" : "warning"} size="sm">
                  {row.state}
                </Badge>
              </li>
            ))}
          </ul>
        </Panel>

        <div className="flex flex-wrap gap-2">
          <Button render={<Link href={PROSPECTOR_PATH} />}>Start your own</Button>
          <Button variant="ghost" render={<Link href={`${PROSPECTOR_PATH}/guide`} />}>
            Read the guide
          </Button>
        </div>
      </div>
    </>
  );
}
