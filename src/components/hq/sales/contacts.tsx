"use client";

/**
 * HQ › Sales › Contacts: every prospect and customer Selestial is working with, as saved views (Triage and No
 * next step among them), a search, manual capture and the reviewed CSV import. A row opens the contact workspace.
 */
import { useMutation, usePaginatedQuery, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { Field, FormError, useRun } from "@/components/app/form";
import { PageHeader } from "@/components/app/shell";
import { Download, Plus, Search, Upload } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Textarea } from "@/components/ui/textarea";
import { EmptyState, FilterTabs, ListSkeleton, Monogram, ago } from "@/components/staff/ui";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { IMPLEMENTATION_WORDS, LEVEL_WORDS, SOURCE_OPTIONS, selectClass } from "./shared";

const VIEWS = [
  { value: "open", label: "Open" },
  { value: "triage", label: "Triage" },
  { value: "no_next_step", label: "No next step" },
  { value: "needs_reply", label: "Needs reply" },
  { value: "mine", label: "Mine" },
  { value: "customers", label: "Customers" },
  { value: "paused", label: "Automation paused" },
  { value: "all", label: "All" },
] as const;
type View = (typeof VIEWS)[number]["value"];

type Row = NonNullable<ReturnType<typeof useQuery<typeof api.growth.search>>>["rows"][number];

function TriageDots({ triage }: { triage: Row["triage"] }) {
  if (!triage) return <Badge size="sm" variant="outline">Not triaged</Badge>;
  return (
    <span className="inline-flex flex-wrap gap-1">
      {(["fit", "need", "readiness"] as const).map((key) => (
        <Badge key={key} size="sm" variant={LEVEL_WORDS[triage[key]]?.variant ?? "outline"}>
          {key === "fit" ? "Fit" : key === "need" ? "Need" : "Ready"}: {LEVEL_WORDS[triage[key]]?.label}
        </Badge>
      ))}
      {triage.missing ? <Badge size="sm" variant="outline">{triage.missing} unknown</Badge> : null}
    </span>
  );
}

function ContactRow({ row, now }: { row: Row; now: number }) {
  return (
    <li>
      <Link href={`/sales/contacts/${row.id}`} className="grid gap-2 rounded-xl border border-border bg-card px-4 py-3 hover:border-brand-500/45 focus-visible:outline-2 focus-visible:outline-brand-500 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1.3fr)_auto] md:items-center">
        <span className="flex min-w-0 items-center gap-3">
          <Monogram name={row.title} />
          <span className="min-w-0">
            <span className="flex items-center gap-2">
              <span className="truncate text-sm font-semibold text-strong">{row.title}</span>
              {row.unread ? <Badge size="sm" variant="error">{row.unread} unread</Badge> : null}
              {row.takeover ? <Badge size="sm" variant="warning">Taken over</Badge> : row.paused ? <Badge size="sm" variant="outline">Paused</Badge> : null}
            </span>
            <span className="block truncate text-xs text-muted-foreground">{[row.company && row.name ? row.name : null, row.email ?? row.phone, row.source].filter(Boolean).join(" · ") || "—"}</span>
          </span>
        </span>
        <span className="min-w-0 text-xs">
          <span className="block font-medium text-strong">{row.stageName}</span>
          <span className="block text-muted-foreground">{row.implementation !== "none" ? IMPLEMENTATION_WORDS[row.implementation] : row.owner ? `Owner: ${row.owner}` : "No owner"}</span>
        </span>
        <span className="min-w-0">
          <TriageDots triage={row.triage} />
        </span>
        <span className="text-xs text-muted-foreground md:text-right">
          {row.nextActionDueAt ? <span className={row.nextActionDueAt < now ? "text-warning-foreground" : undefined}>Next: {new Date(row.nextActionDueAt).toLocaleDateString("en-US", { month: "short", day: "numeric" })}</span> : <span>No next step</span>}
          <span className="block">Updated {ago(row.updatedAt, now)}</span>
        </span>
      </Link>
    </li>
  );
}

function NewContact({ open, onClose }: { open: boolean; onClose: () => void }) {
  const create = useMutation(api.growth.create);
  const campaigns = useQuery(api.growthCampaigns.options, open ? {} : "skip");
  const router = useRouter();
  const { run, busy, error } = useRun();
  const [form, setForm] = useState({ name: "", company: "", email: "", phone: "", website: "", source: "direct_outreach", sourceDetail: "", campaignId: "", referrer: "", note: "", consentSms: false, consentEmail: false, consentSource: "verbal", evidence: "" });
  const [duplicate, setDuplicate] = useState<Id<"prospects"> | null>(null);
  const set = (key: keyof typeof form) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setForm({ ...form, [key]: e.target.type === "checkbox" ? (e.target as HTMLInputElement).checked : e.target.value });
  const submit = () =>
    run(async () => {
      const consent = form.consentSms || form.consentEmail ? { sms: form.consentSms, email: form.consentEmail, source: form.consentSource as "verbal", evidence: form.evidence } : undefined;
      const result = await create({
        name: form.name || undefined,
        company: form.company || undefined,
        email: form.email || undefined,
        phone: form.phone || undefined,
        website: form.website || undefined,
        source: form.source as "direct_outreach",
        sourceDetail: form.sourceDetail || undefined,
        campaignId: (form.campaignId || undefined) as Id<"growthCampaigns"> | undefined,
        referrer: form.referrer || undefined,
        note: form.note || undefined,
        consent,
      });
      if (result.duplicate) setDuplicate(result.prospectId);
      else {
        onClose();
        router.push(`/sales/contacts/${result.prospectId}`);
      }
    });
  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()}>
      <SheetPopup side="right" className="w-full max-w-[34rem] bg-card p-0">
        <div className="border-b border-border py-4 pr-12 pl-5">
          <SheetTitle className="text-base font-semibold text-strong">New contact</SheetTitle>
          <p className="text-xs text-muted-foreground">An email or a phone number, and a name or company. Someone already on record is never created twice.</p>
        </div>
        <form
          className="grid gap-4 overflow-y-auto p-5"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          {duplicate ? (
            <div className="rounded-xl border border-info/35 bg-info/8 p-3 text-sm">
              This person is already on record, so no second contact was made. The new source{form.note.trim() ? " and your note are" : " is"} on their record.{form.consentSms || form.consentEmail ? " Consent was not changed: record it there." : ""}{" "}
              <Link className="font-medium text-strong underline underline-offset-4" href={`/sales/contacts/${duplicate}`}>
                Open their record
              </Link>
            </div>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Name">
              <Input value={form.name} onChange={set("name")} autoComplete="off" />
            </Field>
            <Field label="Company">
              <Input value={form.company} onChange={set("company")} autoComplete="off" />
            </Field>
            <Field label="Email">
              <Input type="email" value={form.email} onChange={set("email")} autoComplete="off" />
            </Field>
            <Field label="Mobile">
              <Input type="tel" value={form.phone} onChange={set("phone")} autoComplete="off" />
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Where they came from">
              <select className={selectClass} value={form.source} onChange={set("source")}>
                {SOURCE_OPTIONS.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Detail" hint="Group name, Loom video, ad name…">
              <Input value={form.sourceDetail} onChange={set("sourceDetail")} />
            </Field>
            {campaigns && campaigns.length ? (
              <Field label="Campaign">
                <select className={selectClass} value={form.campaignId} onChange={set("campaignId")}>
                  <option value="">None</option>
                  {campaigns.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </Field>
            ) : null}
            {form.source === "referral" ? (
              <Field label="Referred by">
                <Input value={form.referrer} onChange={set("referrer")} />
              </Field>
            ) : null}
          </div>
          <Field label="Note">
            <Textarea rows={2} value={form.note} onChange={set("note")} />
          </Field>
          <fieldset className="grid gap-2 rounded-xl border border-border p-3">
            <legend className="px-1 text-xs font-medium text-muted-foreground">Permission to message (only what they actually gave)</legend>
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2">
                <input type="checkbox" className="size-4" checked={form.consentSms} onChange={set("consentSms")} /> Texts
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" className="size-4" checked={form.consentEmail} onChange={set("consentEmail")} /> Email
              </label>
            </div>
            {form.consentSms || form.consentEmail ? (
              <div className="grid gap-2 sm:grid-cols-[10rem_1fr]">
                <select aria-label="How they gave it" className={selectClass} value={form.consentSource} onChange={set("consentSource")}>
                  <option value="verbal">Said so on a call</option>
                  <option value="written">In writing</option>
                  <option value="form_opt_in">Opt-in form</option>
                  <option value="inbound_message">They messaged first</option>
                </select>
                <Input aria-label="Evidence" placeholder="Where and when (required)" value={form.evidence} onChange={set("evidence")} />
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">Left unticked, permission stays unknown and no automated message is sent.</p>
            )}
          </fieldset>
          <FormError message={error} />
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>
              Save contact
            </Button>
            <Button type="button" variant="ghost" onClick={onClose}>
              Cancel
            </Button>
          </div>
        </form>
      </SheetPopup>
    </Sheet>
  );
}

function SearchResults({ text, now }: { text: string; now: number }) {
  const data = useQuery(api.growth.search, { text });
  if (!data) return <ListSkeleton rows={2} />;
  return (
    <div className="grid gap-2">
      {data.rows.length ? (
        <ul className="grid gap-2">
          {data.rows.map((row) => (
            <ContactRow key={row.id} row={row} now={now} />
          ))}
        </ul>
      ) : (
        <EmptyState title="No contact matches" body="Search looks at names, companies, email, phone and tags." />
      )}
      {!data.complete ? <p className="text-xs text-muted-foreground">Searched the {data.scanned.toLocaleString()} most recently updated contacts; an exact email or phone is always found.</p> : null}
    </div>
  );
}

export function GrowthContacts() {
  const params = useSearchParams();
  const router = useRouter();
  const [view, setView] = useState<View>((VIEWS.find((v) => v.value === params.get("view"))?.value ?? "open") as View);
  const [source, setSource] = useState("");
  const [text, setText] = useState("");
  const [now] = useState(() => Date.now());
  const exportCsv = useMutation(api.growth.exportCsv);
  const { run, busy, error } = useRun();
  const list = usePaginatedQuery(api.growth.contacts, text.trim().length >= 2 ? "skip" : { view, ...(source ? { source } : {}) }, { initialNumItems: 30 });
  const creating = params.get("new") === "1";
  const download = () =>
    run(async () => {
      const result = await exportCsv({ view });
      const blob = new Blob([result.csv], { type: "text/csv" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `growth-${view}-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    });
  return (
    <div className="grid gap-5">
      <PageHeader
        title="Contacts"
        lead="Prospects and customers, with where they came from, what we know and what happens next."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" render={<Link href="/sales/contacts/import" />}>
              <Upload className="size-4" aria-hidden /> Import CSV
            </Button>
            <Button size="sm" variant="primary" onClick={() => router.push("/sales/contacts?new=1")}>
              <Plus className="size-4" aria-hidden /> New contact
            </Button>
          </div>
        }
      />
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-56 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input aria-label="Search contacts" placeholder="Search name, company, email, phone or tag" value={text} onChange={(e) => setText(e.target.value)} className="pl-9" />
        </div>
        <select aria-label="Source" className={selectClass} value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">Every source</option>
          {SOURCE_OPTIONS.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
          <option value="import">Import</option>
        </select>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void download()}>
          <Download className="size-4" aria-hidden /> Export
        </Button>
      </div>
      <FormError message={error} />
      {text.trim().length >= 2 ? (
        <SearchResults text={text} now={now} />
      ) : (
        <>
          <FilterTabs label="Saved views" value={view} onChange={setView} options={VIEWS} />
          {view === "triage" ? <p className="-mt-2 text-xs text-muted-foreground">Open opportunities where triage can&apos;t read every answer yet. Unknown stays unknown until someone learns it.</p> : null}
          {list.status === "LoadingFirstPage" ? (
            <ListSkeleton rows={4} />
          ) : list.results.length === 0 ? (
            <EmptyState title="No contacts in this view" body="Add one by hand, import a reviewed CSV, or wait for bookings and website capture." />
          ) : (
            <ul className="grid gap-2">
              {list.results.map((row) => (
                <ContactRow key={row.id} row={row} now={now} />
              ))}
            </ul>
          )}
          {list.status === "CanLoadMore" ? (
            <Button variant="outline" size="sm" className="justify-self-center" onClick={() => list.loadMore(30)}>
              Load more
            </Button>
          ) : null}
          {list.status === "Exhausted" && list.results.length ? <p className="text-center text-xs text-muted-foreground">That&apos;s everyone in this view.</p> : null}
        </>
      )}
      <NewContact open={creating} onClose={() => router.replace("/sales/contacts")} />
    </div>
  );
}
