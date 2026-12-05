"use client";

/**
 * The launch package for an approved version, and the record of the launch. Everything the Owner needs to set the
 * campaign up in Meta Ads Manager or Google Ads by hand: each field with a copy button, the files, the guide and a
 * checklist. Then they tell Selestial the ids of what they made, so results can be read and matched. Nothing here
 * talks to an ad platform.
 */
import { useMutation } from "convex/react";
import { useMemo, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { CheckCircle2, Download, ExternalLink, Rocket } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/selection";
import { longDay } from "@/lib/app/format";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { CopyButton, downloadText, ManualLaunchNote, useStoredValue, type CampaignDetail } from "./shared";

type Package = NonNullable<CampaignDetail["package"]>;

const PLATFORM_HOME: Record<string, { label: string; url: string } | null> = {
  meta: { label: "Open Meta Ads Manager", url: "https://adsmanager.facebook.com/" },
  google: { label: "Open Google Ads", url: "https://ads.google.com/" },
  organic: null,
};

/** The checklist is kept on this device for the person; Selestial checks nothing in the ad account. */
function useChecklist(key: string, ids: string[]) {
  const [raw, save] = useStoredValue(key);
  const done = useMemo(() => {
    try {
      return new Set(raw ? (JSON.parse(raw) as string[]).filter((id) => ids.includes(id)) : []);
    } catch {
      return new Set<string>();
    }
  }, [raw, ids]);
  const toggle = (id: string, on: boolean) => {
    const next = new Set(done);
    if (on) next.add(id);
    else next.delete(id);
    save(JSON.stringify([...next]));
  };
  return { done, toggle };
}

export function LaunchPackageView({ pkg, campaignId, versionId }: { pkg: Package; campaignId: string; versionId: string }) {
  const ids = useMemo(() => pkg.checklist.map((item) => item.id), [pkg.checklist]);
  const { done, toggle } = useChecklist(`selestial:launch-checklist:${campaignId}:${versionId}`, ids);
  const home = PLATFORM_HOME[pkg.platform];
  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="text-base font-semibold text-strong">{pkg.title}</h3>
          <p className="text-sm text-muted-foreground">
            {pkg.channelWords} · from approved version {pkg.version} · tracking code <code className="font-mono text-strong">{pkg.trackingCode}</code>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {pkg.files.map((file) => (
            <Button key={file.name} size="sm" variant="outline" onClick={() => downloadText(file.name, file.type, file.content)}>
              <Download className="size-4" aria-hidden /> {file.name}
            </Button>
          ))}
          {home ? (
            <Button size="sm" variant="outline" render={<a href={home.url} target="_blank" rel="noreferrer noopener" />}>
              <ExternalLink className="size-4" aria-hidden /> {home.label}
            </Button>
          ) : null}
        </div>
      </div>
      <ManualLaunchNote />
      {pkg.url ? (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-background px-3 py-2.5">
          <span className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Link with tracking</span>
          <code className="min-w-0 flex-1 font-mono text-xs break-all text-strong">{pkg.url}</code>
          <CopyButton value={pkg.url} />
        </div>
      ) : null}
      {pkg.sections.map((section) => (
        <section key={section.title} aria-label={section.title} className="overflow-hidden rounded-2xl border border-border">
          <h4 className="border-b border-border bg-muted/40 px-4 py-2 text-sm font-semibold text-strong">{section.title}</h4>
          <dl className="divide-y divide-border">
            {section.fields.map((field, index) => (
              <div key={`${field.label}:${index}`} className="grid gap-1 px-4 py-2.5 sm:grid-cols-[12rem_minmax(0,1fr)_auto] sm:items-start sm:gap-3">
                <dt className="text-xs font-medium text-muted-foreground sm:pt-0.5">{field.label}</dt>
                <dd className="min-w-0 text-sm whitespace-pre-wrap text-strong [overflow-wrap:anywhere]">
                  {field.value || <span className="text-muted-foreground">—</span>}
                  {field.note ? <span className="mt-0.5 block text-xs text-muted-foreground">{field.note}</span> : null}
                </dd>
                <dd>{field.copy && field.value ? <CopyButton value={field.value} /> : null}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
      <div className="grid gap-5 lg:grid-cols-2">
        <section aria-labelledby="launch-guide" className="rounded-2xl border border-border p-4">
          <h4 id="launch-guide" className="text-sm font-semibold text-strong">
            Step by step
          </h4>
          <ol className="mt-2 grid list-decimal gap-1.5 pl-5 text-sm text-foreground">
            {pkg.guide.map((step) => (
              <li key={step}>{step}</li>
            ))}
          </ol>
        </section>
        <section aria-labelledby="launch-checklist" className="rounded-2xl border border-border p-4">
          <h4 id="launch-checklist" className="text-sm font-semibold text-strong">
            Before you turn it on ({done.size} of {pkg.checklist.length})
          </h4>
          <p className="text-xs text-muted-foreground">Kept on this device for you. Selestial checks nothing in your ad account.</p>
          <ul className="mt-2 grid gap-2">
            {pkg.checklist.map((item) => (
              <li key={item.id}>
                <label className="flex items-start gap-2 text-sm">
                  <Checkbox checked={done.has(item.id)} onCheckedChange={(on) => toggle(item.id, on)} />
                  <span>
                    <span className="text-strong">{item.label}</span>
                    {item.detail ? <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">{item.detail}</span> : null}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}

/** After launching by hand: the ids from the ad platform, so results can be read and matched. */
export function RecordLaunch({ campaignId, pkg, launch, canEdit, timezone }: { campaignId: Id<"marketingCampaigns">; pkg: Package; launch: CampaignDetail["campaign"]["launch"]; canEdit: boolean; timezone: string }) {
  const { companyId } = useCompany();
  const mark = useMutation(api.marketing.markLaunched);
  const { busy, error, run } = useRun();
  const [campaign, setCampaign] = useState(launch?.externalCampaignId ?? "");
  const [adSets, setAdSets] = useState((launch?.externalAdSetIds ?? []).join(", "));
  const [ads, setAds] = useState((launch?.externalAdIds ?? []).join(", "));
  const [account, setAccount] = useState(launch?.accountId ?? "");
  const [on, setOn] = useState("");
  const [note, setNote] = useState(launch?.note ?? "");
  const [saved, setSaved] = useState(false);
  const split = (text: string) => text.split(/[,\s]+/).map((part) => part.trim()).filter(Boolean);
  const organic = pkg.platform === "organic";
  return (
    <section aria-labelledby="record-launch" className="grid gap-3 rounded-2xl border border-brand-500/30 bg-brand-500/[0.04] p-4">
      <div className="flex items-start gap-2">
        <Rocket className="mt-0.5 size-4 shrink-0 text-brand-300" aria-hidden />
        <div>
          <h3 id="record-launch" className="text-sm font-semibold text-strong">
            {launch ? "Launch record" : "After you launch it, tell Selestial"}
          </h3>
          <p className="text-xs text-muted-foreground">
            {launch
              ? `You recorded this launch on ${longDay(launch.at, timezone)}${launch.by ? `, by ${launch.by}` : ""}, from version ${launch.version}. Edit the ids if they were wrong.`
              : organic
                ? "Record the day you started posting. Nothing is read from your social accounts."
                : "Paste the ids from the ad platform so its results can be read and matched to this campaign. Selestial only reads; it never changes the campaign."}
          </p>
        </div>
      </div>
      {canEdit ? (
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            setSaved(false);
            void run(async () => {
              await mark({
                companyId,
                campaignId,
                ...(campaign.trim() ? { externalCampaignId: campaign.trim() } : {}),
                externalAdSetIds: split(adSets),
                externalAdIds: split(ads),
                ...(account.trim() ? { accountId: account.trim() } : {}),
                ...(note.trim() ? { note } : {}),
                ...(on ? { launchedOn: on } : {}),
              });
              setSaved(true);
            });
          }}
        >
          {!organic ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={pkg.capture.campaign} required={pkg.channel !== "google_lsa"}>
                <TextInput inputMode="numeric" value={campaign} onChange={(event) => setCampaign(event.target.value)} />
              </Field>
              <Field label="Ad account id" hint="Optional.">
                <TextInput inputMode="numeric" value={account} onChange={(event) => setAccount(event.target.value)} />
              </Field>
              {pkg.capture.adSets ? (
                <Field label={pkg.capture.adSets} hint="Optional. Separate several with commas.">
                  <TextInput value={adSets} onChange={(event) => setAdSets(event.target.value)} />
                </Field>
              ) : null}
              {pkg.capture.ads ? (
                <Field label={pkg.capture.ads} hint="Optional. Separate several with commas.">
                  <TextInput value={ads} onChange={(event) => setAds(event.target.value)} />
                </Field>
              ) : null}
            </div>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-[12rem_minmax(0,1fr)]">
            {!launch ? (
              <Field label="Launched on" hint="Leave blank for today.">
                <TextInput type="date" value={on} onChange={(event) => setOn(event.target.value)} />
              </Field>
            ) : null}
            <Field label="Note" hint="Optional.">
              <TextArea rows={2} value={note} onChange={(event) => setNote(event.target.value)} maxLength={300} />
            </Field>
          </div>
          <FormError message={error} />
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" loading={busy}>
              {launch ? "Save the ids" : "I launched it"}
            </Button>
            {saved ? (
              <span role="status" className="flex items-center gap-1 text-xs text-success-foreground">
                <CheckCircle2 className="size-3.5" aria-hidden /> Recorded. Selestial didn&apos;t change anything on the platform.
              </span>
            ) : null}
          </div>
        </form>
      ) : launch ? (
        <dl className="grid gap-1 text-sm">
          <div>
            <dt className="inline text-muted-foreground">Campaign id: </dt>
            <dd className="inline font-mono text-strong">{launch.externalCampaignId ?? "—"}</dd>
          </div>
        </dl>
      ) : (
        <p className="text-xs text-muted-foreground">An Owner or Manager records the launch.</p>
      )}
    </section>
  );
}
