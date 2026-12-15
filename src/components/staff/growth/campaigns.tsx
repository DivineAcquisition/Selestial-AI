"use client";

/**
 * Staff › Growth › Campaigns: where prospects come from and how far each source gets them (captured, booked, held,
 * paid, activated), from Selestial's own records. What isn't connected says so: Meta lead forms and ad spend are not
 * read; Purchase and Schedule events go to Meta only through the existing tracking integration, never twice.
 * Facebook groups are worked by people, not scraped or posted to automatically.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { Field, FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { FilterTabs, ListSkeleton } from "@/components/staff/ui";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { SOURCE_OPTIONS, selectClass } from "./shared";

type Data = NonNullable<ReturnType<typeof useQuery<typeof api.growthCampaigns.overview>>>;
type Campaign = Data["campaigns"][number];
type Funnel = Campaign["funnel"];

const SOURCE_LABEL: Record<string, string> = { ...Object.fromEntries(SOURCE_OPTIONS.map((s) => [s.value, s.label])), import: "Import" };
const STEPS: (keyof Funnel)[] = ["captured", "booked", "held", "paid", "activated"];
const STEP_LABEL: Record<keyof Funnel, string> = { captured: "Captured", booked: "Booked", held: "Call held", paid: "Paid", activated: "Activated" };

function FunnelRow({ label, funnel }: { label: string; funnel: Funnel }) {
  return (
    <tr>
      <th scope="row" className="px-3 py-2 text-left font-medium text-strong">
        {label}
      </th>
      {STEPS.map((step) => (
        <td key={step} className="px-3 py-2 text-right tabular-nums">
          {funnel[step]}
          {step !== "captured" && funnel.captured ? <span className="ml-1 text-[11px] text-muted-foreground">{Math.round((funnel[step] / funnel.captured) * 100)}%</span> : null}
        </td>
      ))}
    </tr>
  );
}

function CampaignForm({ initial, onDone }: { initial?: Campaign; onDone: () => void }) {
  const save = useMutation(api.growthCampaigns.save);
  const { run, busy, error } = useRun();
  const [form, setForm] = useState({
    name: initial?.name ?? "",
    channel: initial?.channel ?? "meta",
    status: initial?.status ?? "planned",
    offer: initial?.offer ?? "",
    destination: initial?.destination ?? "",
    audienceNotes: initial?.audienceNotes ?? "",
    creativeRefs: (initial?.creativeRefs ?? []).join("\n"),
    utmCampaigns: (initial?.utmCampaigns ?? []).join(", "),
    metaCampaignIds: (initial?.metaCampaignIds ?? []).join(", "),
  });
  const list = (s: string, sep: RegExp) => s.split(sep).map((x) => x.trim()).filter(Boolean);
  return (
    <form
      className="grid gap-3 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void run(async () => {
          await save({
            ...(initial ? { id: initial.id as Id<"growthCampaigns"> } : {}),
            name: form.name,
            channel: form.channel as "meta",
            status: form.status as "planned",
            offer: form.offer || undefined,
            destination: form.destination || undefined,
            audienceNotes: form.audienceNotes || undefined,
            creativeRefs: list(form.creativeRefs, /\n/),
            utmCampaigns: list(form.utmCampaigns, /,/),
            metaCampaignIds: list(form.metaCampaignIds, /,/),
          });
          onDone();
        });
      }}
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Name">
          <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
        </Field>
        <Field label="Channel">
          <select className={selectClass} value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value as "meta" })}>
            {SOURCE_OPTIONS.filter((s) => s.value !== "website" && s.value !== "booking").map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Status">
          <select className={selectClass} value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value as "planned" })}>
            <option value="planned">Planned</option>
            <option value="active">Active</option>
            <option value="paused">Paused</option>
            <option value="ended">Ended</option>
          </select>
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Offer or angle">
          <Input value={form.offer} onChange={(e) => setForm({ ...form, offer: e.target.value })} />
        </Field>
        <Field label="Destination" hint="https:// link they land on">
          <Input value={form.destination} onChange={(e) => setForm({ ...form, destination: e.target.value })} />
        </Field>
        <Field label="UTM campaign values" hint="Comma separated; matched to each prospect's first touch">
          <Input value={form.utmCampaigns} onChange={(e) => setForm({ ...form, utmCampaigns: e.target.value })} />
        </Field>
        <Field label="Meta campaign ids" hint="Comma separated numbers">
          <Input value={form.metaCampaignIds} onChange={(e) => setForm({ ...form, metaCampaignIds: e.target.value })} />
        </Field>
      </div>
      <Field label="Audience notes">
        <Textarea rows={2} value={form.audienceNotes} onChange={(e) => setForm({ ...form, audienceNotes: e.target.value })} />
      </Field>
      <Field label="Creative and Loom links" hint="One per line">
        <Textarea rows={2} value={form.creativeRefs} onChange={(e) => setForm({ ...form, creativeRefs: e.target.value })} />
      </Field>
      <FormError message={error} />
      <div className="flex gap-2">
        <Button size="sm" type="submit" disabled={busy}>
          Save campaign
        </Button>
        <Button size="sm" type="button" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export function GrowthCampaigns() {
  const [days, setDays] = useState<"30" | "90" | "365">("90");
  const data = useQuery(api.growthCampaigns.overview, { days: Number(days) });
  const [editing, setEditing] = useState<string | null>(null);
  const sources = data ? Object.entries(data.bySource).sort((a, b) => b[1].captured - a[1].captured) : [];
  return (
    <div className="grid gap-5">
      <PageHeader title="Campaigns" lead="Where prospects come from, and how far each source carries them toward a working account." actions={<FilterTabs label="Window" value={days} onChange={setDays} options={[{ value: "30", label: "30 days" }, { value: "90", label: "90 days" }, { value: "365", label: "12 months" }]} />} />
      {data === undefined ? (
        <ListSkeleton rows={3} />
      ) : (
        <>
          <Panel title="By source" action={data.capped ? <Badge variant="warning">First 3,000 prospects only</Badge> : null} flush>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[36rem] text-sm">
                <thead className="bg-muted/50 text-xs text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2 text-left font-medium">Source</th>
                    {STEPS.map((s) => (
                      <th key={s} className="px-3 py-2 text-right font-medium">
                        {STEP_LABEL[s]}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {sources.length ? sources.map(([key, funnel]) => <FunnelRow key={key} label={SOURCE_LABEL[key] ?? key} funnel={funnel} />) : (
                    <tr>
                      <td colSpan={6} className="px-3 py-6 text-center text-muted-foreground">
                        No prospects captured in this window.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <p className="border-t border-border px-4 py-2.5 text-xs text-muted-foreground">The recorded first source wins; otherwise the first touch&apos;s UTM and click id; otherwise how they arrived. Paid means a payment verified by billing.</p>
          </Panel>
          <Panel title="Campaigns" action={data.can.edit ? <Button size="xs" variant="outline" onClick={() => setEditing("new")}>New campaign</Button> : null}>
            {editing === "new" ? <CampaignForm onDone={() => setEditing(null)} /> : null}
            {data.campaigns.length === 0 && editing !== "new" ? <p className="p-4 text-sm text-muted-foreground">No campaigns recorded. Add one to see its funnel and tie spend to it.</p> : null}
            <ul className="divide-y divide-border">
              {data.campaigns.map((c) =>
                editing === c.id ? (
                  <li key={c.id}>
                    <CampaignForm initial={c} onDone={() => setEditing(null)} />
                  </li>
                ) : (
                  <li key={c.id} className="grid gap-2 px-4 py-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-strong">{c.name}</span>
                        <Badge size="sm" variant="outline">{SOURCE_LABEL[c.channel] ?? c.channel}</Badge>
                        <Badge size="sm" variant={c.status === "active" ? "success" : "outline"}>{c.status}</Badge>
                      </span>
                      {data.can.edit ? (
                        <Button size="xs" variant="ghost" onClick={() => setEditing(c.id)}>
                          Edit
                        </Button>
                      ) : null}
                    </div>
                    {c.offer ? <p className="text-xs text-muted-foreground">{c.offer}</p> : null}
                    <p className="text-xs tabular-nums">
                      {STEPS.map((s) => `${STEP_LABEL[s]} ${c.funnel[s]}`).join(" → ")}
                    </p>
                  </li>
                ),
              )}
            </ul>
          </Panel>
          <Panel flush title="Connections">
            <dl className="grid gap-3 p-4 text-sm sm:grid-cols-3 sm:p-5">
              <div>
                <dt className="text-xs font-medium text-muted-foreground">Meta Conversions API</dt>
                <dd className="text-strong">{data.meta.conversionsApi}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-muted-foreground">Meta lead forms</dt>
                <dd className="text-strong">{data.meta.leadForms}</dd>
              </div>
              <div>
                <dt className="text-xs font-medium text-muted-foreground">Ad spend</dt>
                <dd className="text-strong">{data.meta.spend}</dd>
              </div>
            </dl>
            <p className="border-t border-border px-4 py-2.5 text-xs text-muted-foreground sm:px-5">Facebook groups and referrals are recorded by hand when someone reaches out. Nothing here reads, scrapes or posts to Facebook.</p>
          </Panel>
        </>
      )}
    </div>
  );
}
