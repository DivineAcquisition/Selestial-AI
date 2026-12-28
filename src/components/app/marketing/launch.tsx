"use client";

/**
 * The launch package for an approved version, and the record of the launch. Everything the Owner needs to set the
 * campaign up in Meta Ads Manager or Google Ads by hand: each field with a copy button, the files, the guide and a
 * checklist. Then they tell Selestial the ids of what they made, so results can be read and matched. Nothing here
 * talks to an ad platform.
 */
import { useMutation } from "convex/react";
import { useMemo, useState, type ReactNode } from "react";

import { BrandMark, IntegrationMark } from "@/components/app/integration-mark";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Check, CheckCircle2, Copy, Download, ExternalLink, Rocket } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/selection";
import { useCopy } from "@/lib/app/clipboard";
import { longDay } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { downloadText, useStoredValue, type CampaignDetail } from "./shared";

type Package = NonNullable<CampaignDetail["package"]>;

const PLATFORM_HOME: Record<string, { mark: string; label: string; url: string } | null> = {
  meta: { mark: "meta", label: "Open Meta Ads Manager", url: "https://adsmanager.facebook.com/" },
  google: { mark: "google-ads", label: "Open Google Ads", url: "https://ads.google.com/" },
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

const press = "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-xl px-3.5 text-sm font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500";

/** One thing to carry across: what it is, its value, and Copy. Copying ticks it; it can be ticked by hand too. */
function CopyRow({ label, value, note, done, next, onDone }: { label: string; value: string; note?: string; done: boolean; next: boolean; onDone: () => void }) {
  const { state, copy } = useCopy(1800);
  return (
    <li className={cn("flex min-w-0 items-start gap-3 rounded-[1.35rem] border bg-card p-3 sm:gap-4 sm:p-4", next ? "border-brand-500 ring-2 ring-brand-500/45" : "border-border")}>
      <span aria-hidden className={cn("mt-1.5 grid size-7 shrink-0 place-items-center rounded-full", done ? "bg-[#19916b] text-white" : next ? "ring-2 ring-brand-500 ring-inset" : "ring-2 ring-line-strong ring-inset")}>
        {done ? <Check className="size-4" /> : null}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm text-muted-foreground">
          {label}
          {done ? <span className="sr-only"> (copied)</span> : null}
        </span>
        <span className="block text-base font-medium whitespace-pre-wrap text-strong [overflow-wrap:anywhere]">{value}</span>
        {note ? <span className="mt-0.5 block text-sm text-muted-foreground">{note}</span> : null}
      </span>
      <button
        type="button"
        aria-label={`${done ? "Copy again" : "Copy"}: ${label}`}
        className={cn(press, next ? "ui-btn-primary bg-brand-500 text-white" : "bg-brand-soft text-brand-300")}
        onClick={async () => {
          if (await copy(value)) onDone();
        }}
      >
        <Copy className="size-4" aria-hidden />
        <span aria-live="polite">{state === "copied" ? "Copied" : state === "failed" ? "Select it" : done ? "Again" : "Copy"}</span>
      </button>
    </li>
  );
}

/** Copy each part into the ad platform, in order, with the ad it makes beside it. Ticks are kept on this device. */
export function LaunchPackageView({ pkg, campaignId, versionId, launched, aside }: { pkg: Package; campaignId: string; versionId: string; launched: boolean; aside: ReactNode }) {
  const ids = useMemo(() => pkg.checklist.map((item) => item.id), [pkg.checklist]);
  const { done, toggle } = useChecklist(`selestial:launch-checklist:${campaignId}:${versionId}`, ids);
  const parts = useMemo(() => {
    const rows = pkg.sections.flatMap((section, at) => section.fields.map((field, index) => ({ id: `${at}:${index}`, section: section.title, ...field })));
    return [...(pkg.url ? [{ id: "url", section: "Link with tracking", label: "The link the ad uses", value: pkg.url, copy: true, note: undefined as string | undefined }] : []), ...rows];
  }, [pkg.sections, pkg.url]);
  const toCopy = useMemo(() => parts.filter((part) => part.copy && part.value), [parts]);
  const copyIds = useMemo(() => toCopy.map((part) => part.id), [toCopy]);
  const copied = useChecklist(`selestial:launch-copied:${campaignId}:${versionId}`, copyIds);
  const nextId = toCopy.find((part) => !copied.done.has(part.id))?.id ?? null;
  const groups = [...new Set(toCopy.map((part) => part.section))];
  const rest = parts.filter((part) => !(part.copy && part.value));
  const home = PLATFORM_HOME[pkg.platform];
  const all = toCopy.length > 0 && copied.done.size === toCopy.length;
  return (
    <div className="grid min-w-0 gap-5">
      <div className="grid min-w-0 items-start gap-6 @4xl/main:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] @4xl/main:gap-9">
        <section aria-labelledby="launch-copy" className="min-w-0">
          <p className="text-sm font-medium text-muted-foreground">
            <BrandMark words={pkg.channelWords} className="mr-1.5 -mt-0.5 inline-flex align-middle" />
            {pkg.channelWords}, from approved version {pkg.version}
          </p>
          <h2 id="launch-copy" className="mt-1 font-heading text-[2.1rem] leading-[1.04] font-semibold tracking-[-0.045em] text-balance text-strong @2xl/main:text-[3rem]">
            {launched ? "Launched." : !toCopy.length ? "Set it up in Google." : all ? "Copied. Now turn it on." : "Copy, paste, done."}
          </h2>
          <div className="mt-4 flex flex-wrap gap-2">
            {home ? (
              <Button size="lg" variant={launched ? "outline" : "primary"} render={<a href={home.url} target="_blank" rel="noreferrer noopener" />}>
                <IntegrationMark id={home.mark} size="xs" /> {home.label} <ExternalLink className="size-4" aria-hidden />
              </Button>
            ) : null}
            {pkg.files.map((file) => (
              <Button key={file.name} size="lg" variant="outline" onClick={() => downloadText(file.name, file.type, file.content)}>
                <Download className="size-4" aria-hidden /> {file.name}
              </Button>
            ))}
          </div>
          {toCopy.length ? (
            <div role="progressbar" aria-label="Parts copied" aria-valuemin={0} aria-valuemax={toCopy.length} aria-valuenow={copied.done.size} className="mt-5 h-2.5 overflow-hidden rounded-full bg-brand-500/14">
              <span className="block h-full rounded-full bg-[#19916b] transition-[width] motion-reduce:transition-none" style={{ width: `${Math.round((copied.done.size / toCopy.length) * 100)}%` }} />
            </div>
          ) : null}
          {groups.map((group) => (
            <section key={group} aria-label={group} className="mt-5">
              <h3 className="text-sm font-semibold text-strong">{group}</h3>
              <ol className="mt-2 grid gap-2.5">
                {toCopy
                  .filter((part) => part.section === group)
                  .map((part) => (
                    <CopyRow key={part.id} label={part.label} value={part.value} note={part.note} done={copied.done.has(part.id)} next={part.id === nextId && !launched} onDone={() => copied.toggle(part.id, true)} />
                  ))}
              </ol>
            </section>
          ))}
        </section>
        <div className="grid min-w-0 gap-4 @4xl/main:sticky @4xl/main:top-20">
          {aside}
          {rest.length ? (
            <section aria-labelledby="launch-settings" className="rounded-[1.75rem] border border-border bg-card p-4 sm:p-5">
              <h3 id="launch-settings" className="text-base font-semibold text-strong">
                Settings to choose there
              </h3>
              <dl className="mt-2 grid gap-2.5 text-sm">
                {rest.map((part) => (
                  <div key={part.id}>
                    <dt className="text-muted-foreground">
                      {part.section}: {part.label}
                    </dt>
                    <dd className="font-medium text-strong [overflow-wrap:anywhere]">
                      {part.value || "—"}
                      {part.note ? <span className="block font-normal text-muted-foreground">{part.note}</span> : null}
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          ) : null}
        </div>
      </div>
      <div className="grid gap-5 @3xl/main:grid-cols-2">
        <section aria-labelledby="launch-guide" className="rounded-[1.75rem] border border-border bg-card p-4 sm:p-5">
          <h3 id="launch-guide" className="text-base font-semibold text-strong">
            Step by step
          </h3>
          <ol className="mt-3 grid gap-2.5 text-sm text-foreground">
            {pkg.guide.map((step, index) => (
              <li key={step} className="flex items-start gap-3">
                <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-brand-soft text-xs font-semibold text-brand-300">
                  {index + 1}
                </span>
                <span className="min-w-0 [overflow-wrap:anywhere]">{step}</span>
              </li>
            ))}
          </ol>
        </section>
        <section aria-labelledby="launch-checklist" className="rounded-[1.75rem] border border-border bg-card p-4 sm:p-5">
          <h3 id="launch-checklist" className="text-base font-semibold text-strong">
            Before you turn it on ({done.size} of {pkg.checklist.length})
          </h3>
          <p className="text-sm text-muted-foreground">Kept on this device for you. Selestial checks nothing in your ad account.</p>
          <ul className="mt-2 grid gap-1">
            {pkg.checklist.map((item) => (
              <li key={item.id}>
                <label className="flex min-h-11 items-start gap-3 rounded-xl px-1.5 py-2 text-sm hover:bg-state-hover">
                  <Checkbox checked={done.has(item.id)} onCheckedChange={(on) => toggle(item.id, on)} />
                  <span>
                    <span className="text-strong">{item.label}</span>
                    {item.detail ? <span className="block text-muted-foreground [overflow-wrap:anywhere]">{item.detail}</span> : null}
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
    <section aria-labelledby="record-launch" className="grid gap-4 rounded-[1.75rem] border border-brand-500/35 bg-card p-4 shadow-(--elevation-xs) sm:p-6">
      <div className="flex items-start gap-2">
        <Rocket className="mt-0.5 size-4 shrink-0 text-brand-300" aria-hidden />
        <div>
          <h2 id="record-launch" className="font-heading type-section text-strong">
            {launch ? "Launch record" : "After you launch it, tell Selestial"}
          </h2>
          <p className="text-sm text-muted-foreground">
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
            <Button type="submit" variant="primary" size="lg" loading={busy}>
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
