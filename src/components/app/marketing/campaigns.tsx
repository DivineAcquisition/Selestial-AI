"use client";

/**
 * Marketing › Campaigns: every campaign with Selestial's own status and, once launched, what the platform reports,
 * kept apart. The offers view is what Promotions used to be: what each campaign promises and until when. A new
 * campaign starts from the company's records and opens in its builder.
 */
import { useMutation } from "convex/react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { PageHeader } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Plus } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { whenLabel } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { EmptyState } from "@/components/app/agentic";
import { trayGroup, trayOn } from "@/components/ui/selection/tokens";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { CHANNEL_WORDS, CHANNELS, GOAL_WORDS, GOALS, SERVICE_KIND_WORDS, SERVICE_KINDS, type Channel, type Goal, type ServiceKind } from "../../../../convex/lib/marketing/spec";
import { CampaignStatePill, campaignPath, dollars, ManualLaunchNote, PlatformPill, type CampaignList } from "./shared";

const VIEWS = [
  { id: "active", label: "Campaigns" },
  { id: "offers", label: "Offers" },
  { id: "archived", label: "Archived" },
] as const;
type View = (typeof VIEWS)[number]["id"];

function useView(): [View, (view: View) => void] {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const raw = params.get("view");
  const view: View = raw === "offers" || raw === "archived" ? raw : "active";
  return [view, (next) => router.replace(next === "active" ? pathname : `${pathname}?view=${next}`, { scroll: false })];
}

export function NewCampaign({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const create = useMutation(api.marketing.createCampaign);
  const { busy, error, run } = useRun();
  const [name, setName] = useState("");
  const [goal, setGoal] = useState<Goal | null>(null);
  const [serviceKind, setServiceKind] = useState<ServiceKind | null>(null);
  const [channel, setChannel] = useState<Channel | null>(null);
  return (
    <Modal open={open} onClose={onClose} title="New campaign" description="Choose what you know now. Everything else is filled in from your records where it can be, and every stage stays editable.">
      <form
        className="grid gap-4"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            const id = await create({ companyId, ...(name.trim() ? { name } : {}), ...(goal ? { goal } : {}), ...(serviceKind ? { serviceKind } : {}), ...(channel ? { channel } : {}) });
            router.push(campaignPath(id));
          });
        }}
      >
        <Field label="Goal" hint="Marketing never picks a goal for you.">
          <Select value={goal} onValueChange={setGoal} options={GOALS.map((g) => ({ value: g, label: GOAL_WORDS[g] }))} placeholder="Choose later" emptyLabel="Choose later" />
        </Field>
        <Field label="Service">
          <Select value={serviceKind} onValueChange={setServiceKind} options={SERVICE_KINDS.map((k) => ({ value: k, label: SERVICE_KIND_WORDS[k] }))} placeholder="Choose later" emptyLabel="Choose later" />
        </Field>
        <Field label="Channel" hint="One channel per campaign, so each has its own launch package and results. Duplicate it later for another channel.">
          <Select value={channel} onValueChange={setChannel} options={CHANNELS.map((c) => ({ value: c, label: CHANNEL_WORDS[c] }))} placeholder="Choose later" emptyLabel="Choose later" />
        </Field>
        <Field label="Name" hint="Optional. A name is made from the goal and channel if you leave it blank.">
          <TextInput value={name} onChange={(event) => setName(event.target.value)} maxLength={120} />
        </Field>
        <FormError message={error} />
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" loading={busy}>
            Create and open
          </Button>
        </div>
      </form>
    </Modal>
  );
}

export function CampaignsScreen() {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const [view, setView] = useView();
  const list = useStableQuery(api.marketing.campaigns, { companyId, view: view === "archived" ? "archived" : "active" });
  const [creating, setCreating] = useState(false);
  const canWork = Boolean(list?.canEdit && list.access.ok);

  return (
    <>
      <PageHeader
        title="Campaigns"
        lead="Every campaign Marketing prepared and you approved, launched or ended. Selestial's own status and what the ad platform reports are shown apart."
        actions={
          canWork ? (
            <Button size="sm" onClick={() => setCreating(true)}>
              <Plus className="size-4" aria-hidden /> New campaign
            </Button>
          ) : null
        }
      />
      <div className="grid gap-4">
        <div role="tablist" aria-label="Campaign views" className={trayGroup}>
          {VIEWS.map((option) => (
            <button key={option.id} type="button" role="tab" aria-selected={view === option.id} onClick={() => setView(option.id)} className={cn("inline-flex h-9 items-center rounded-[var(--tray-item-radius,calc(var(--radius)*0.8))] px-3 text-sm font-medium", view === option.id ? trayOn : "text-muted-foreground hover:text-strong")}>
              {option.label}
            </button>
          ))}
        </div>
        {list && !list.access.ok ? <p className="rounded-xl border border-warning/40 bg-warning/5 px-3.5 py-3 text-sm text-strong">{list.access.reason}</p> : null}
        {!list ? (
          <div className="grid gap-3" aria-busy="true" aria-label="Loading campaigns">
            <Skeleton className="h-20 rounded-2xl" />
            <Skeleton className="h-20 rounded-2xl" />
          </div>
        ) : view === "offers" ? (
          <Offers campaigns={list.campaigns} />
        ) : list.campaigns.length === 0 ? (
          <EmptyState art="megaphone" title={view === "archived" ? "Nothing archived" : "No campaigns yet"} detail={view === "archived" ? "Campaigns you archive stay here, readable, with their versions and results." : "Build your first campaign. Marketing fills in what your records show and you edit every stage before approving it."} action={
                                        view !== "archived" && canWork ? (
                                          <Button size="sm" onClick={() => setCreating(true)}>
                                            <Plus className="size-4" aria-hidden /> Build my first campaign
                                          </Button>
                                        ) : undefined
                                      } />
        ) : (
          <ul className="grid gap-3">
            {list.campaigns.map((c) => (
              <li key={c.id}>
                <a href={campaignPath(c.id)} className="grid gap-2 rounded-2xl border border-border bg-card p-4 transition-colors hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center sm:p-5">
                  <span className="min-w-0">
                    <span className="block text-base font-semibold text-strong [overflow-wrap:anywhere]">{c.name}</span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {c.goalWords ? `${c.goalWords} · ` : ""}
                      {c.channelWords}
                      {c.version ? ` · version ${c.version.number}${c.version.origin === "agent" ? ", drafted by Marketing" : ""}` : ""}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      Tracking code <code className="font-mono text-strong">{c.trackingCode}</code>
                      {now ? ` · updated ${whenLabel(c.updatedAt, now, timezone)}` : ""}
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center gap-1.5 sm:justify-end">
                    <CampaignStatePill state={c.state} words={c.stateWords} />
                    {c.state === "launched" || c.state === "ended" ? <PlatformPill platform={c.platform} now={now} /> : null}
                  </span>
                </a>
              </li>
            ))}
          </ul>
        )}
        <ManualLaunchNote />
      </div>
      <NewCampaign open={creating} onClose={() => setCreating(false)} />
    </>
  );
}

function Offers({ campaigns }: { campaigns: CampaignList["campaigns"] }) {
  const withOffers = campaigns.filter((c) => c.offer);
  if (!withOffers.length) return <EmptyState art="pricing" title="No offers yet" detail="An offer is part of a campaign: a dollar amount off the first clean, a recurring-plan discount, a free add-on, or a fast quote with no discount. It is checked against the discount limits in Marketing's Playbook before approval." />;
  return (
    <ul className="grid gap-3 md:grid-cols-2">
      {withOffers.map((c) => {
        const o = c.offer!;
        const value = o.amountCents !== null ? `${dollars(o.amountCents)} off` : o.percent !== null ? `${o.percent}% off` : o.addOn ? `Free ${o.addOn}` : null;
        return (
          <li key={c.id}>
            <a href={`${campaignPath(c.id)}?stage=offer`} className="grid gap-1.5 rounded-2xl border border-border bg-card p-4 hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500">
              <span className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-sm font-semibold text-strong">{o.headline || o.kindWords}</span>
                <CampaignStatePill state={c.state} words={c.stateWords} />
              </span>
              <span className="text-xs text-muted-foreground">
                {c.name}
                {value ? ` · ${value}` : ""}
                {o.expiresOn ? ` · until ${o.expiresOn}` : " · no end date"}
              </span>
              {o.terms ? <span className="text-xs text-foreground [overflow-wrap:anywhere]">Terms: {o.terms}</span> : <span className="text-xs text-warning-foreground">No terms written yet</span>}
            </a>
          </li>
        );
      })}
    </ul>
  );
}
