"use client";

/**
 * Results › Ad accounts › Meta Ads (docs/marketing/04-meta-ads.md): one place to set Meta up, whichever screen sent you here. The
 * violet panel names the one thing to do next, in the order Connect, Choose, Map, Test, Finish. Below it each capability
 * stands alone: what it is, what it is connected to, when it was last checked, what stands in the way and one button.
 * Connecting one never grants another, and "Working" is said only when something really arrived.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { IntegrationMark } from "@/components/app/integration-mark";
import { StatusPill, type StatusTone } from "@/components/app/agentic/status";
import { ActionMenu } from "@/components/app/clients/menu";
import { useCompany } from "@/components/app/company";
import { Field, FormError, useRun } from "@/components/app/form";
import { onViolet, VioletPanel } from "@/components/app/one-answer";
import { Parts } from "@/components/app/sales/look";
import { useNow } from "@/components/app/use-now";
import { BarChart3, Check, Globe, Megaphone, MessagesSquare, Palette, TrendingUp, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/fields";
import { RadioGroup, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { longDay, whenLabel } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { MARKETING_PATH } from "./shared";

export type MetaOverview = FunctionReturnType<typeof api.marketingMetaAccess.overview>;
export type Capability = MetaOverview["capabilities"][number];
type Key = Capability["key"];
type GrantKey = "leads" | "conversions" | "ads";
type Connections = FunctionReturnType<typeof api.marketingResults.connections>;
type FormsData = FunctionReturnType<typeof api.marketingLeadDelivery.forms>;
type CampaignsData = FunctionReturnType<typeof api.marketingAdCampaigns.list>;

export const CONNECTIONS_PATH = `${MARKETING_PATH}/results?view=connections`;
export const FORMS_PATH = `${MARKETING_PATH}/results?view=forms`;
export const META_CAMPAIGNS_PATH = `${MARKETING_PATH}/results?view=campaigns-meta`;

const ICON: Record<Key, LucideIcon> = { reporting: BarChart3, leads: MessagesSquare, attribution: Globe, conversions: TrendingUp, ads: Megaphone, organic: Palette };
export const STATE_TONE: Record<Capability["state"], StatusTone> = { unavailable: "neutral", configured: "neutral", connected: "attention", awaiting_test: "attention", active: "done", delayed: "attention", revoked: "failed", disconnected: "neutral" };

/** What Meta's own screen will ask, in words. The names Meta gives the permissions come from the server, which asks for them. */
const ASKS: Partial<Record<Key, string>> = {
  reporting: "Asks Meta only for permission to read ads (ads_read). Reading can't change, pause or pay for anything.",
  leads: "Lets Selestial see your Pages, be told when a form is filled in, and read those answers. Meta names its forms permission after ads; Selestial makes no ads with it.",
  conversions: "Lets Selestial send events to the dataset you choose. Nothing is sent until you test it and switch it on.",
  ads: "Lets Selestial create and change campaigns in the ad account you choose. It touches only campaigns it made, and needs your spending limit before anything runs.",
  organic: "Lets Selestial post what you approved to your Page and Instagram. It can't advertise.",
};

const OUTCOME: Record<string, string> = {
  failed: "Meta didn't finish connecting, so nothing was connected. Try again, or enter results by hand.",
  declined: "You said no on Meta's screen, so nothing was connected.",
  expired: "That Meta sign-in took too long or was already used. Start again.",
};
/** What to try when Meta gave back less than was asked. */
const MISSING: Record<string, string> = {
  reporting: "Meta didn't grant permission to read ads (ads_read), so nothing was kept. Start again and allow it.",
  leads: "Meta didn't grant every permission for form leads, so nothing was kept. Start again, choose your Page, and leave every box on.",
  conversions: "Meta didn't grant access to your dataset, so nothing was kept. Start again and leave every box on.",
  ads: "Meta didn't grant every permission for running campaigns, so nothing was kept. Start again and leave every box on.",
};
export const outcomeWords = (outcome: string | null, capability: string | null): string | null => (outcome === "no_permission" ? (MISSING[capability ?? "reporting"] ?? MISSING.reporting) : ((outcome && OUTCOME[outcome]) ?? null));

/** Sends the Owner to Meta's own sign-in, and back to this page. */
function useMetaSignIn() {
  const { companyId } = useCompany();
  const reporting = useMutation(api.marketingMeta.startConnect);
  const others = useMutation(api.marketingMetaAccess.startConnect);
  return async (key: Key) => {
    const returnTo = window.location.origin;
    const { url } = key === "reporting" ? await reporting({ companyId, returnTo }) : await others({ companyId, capability: key as GrantKey, returnTo });
    window.location.assign(url);
  };
}

export function MetaAds({ connections, outcome, pending, capability }: { connections: Connections; outcome: string | null; pending: string | null; capability: string | null }) {
  const { companyId } = useCompany();
  const data = useStableQuery(api.marketingMetaAccess.overview, { companyId });
  const words = outcomeWords(outcome, capability);
  return (
    <section aria-labelledby="meta-ads" className="grid min-w-0 gap-4">
      <div className="flex items-center gap-3">
        <IntegrationMark id="meta" />
        <div className="min-w-0">
          <h2 id="meta-ads" className="text-base leading-tight font-semibold tracking-[-0.015em] text-strong">
            Meta
          </h2>
          <p className="text-sm text-muted-foreground">Facebook and Instagram ads</p>
        </div>
      </div>
      {pending ? capability === "leads" || capability === "conversions" || capability === "ads" ? <ChooseAsset token={pending} /> : <ChooseAccount token={pending} /> : null}
      {!pending && words ? (
        <p role="status" className="rounded-2xl border border-warning/40 bg-warning/5 px-4 py-3 text-sm text-strong">
          {words}
        </p>
      ) : null}
      {!data ? (
        <div className="grid gap-3" aria-busy="true" aria-label="Loading Meta">
          <Skeleton className="h-52 rounded-[1.75rem]" />
          <Skeleton className="h-96 rounded-[1.75rem]" />
        </div>
      ) : (
        <>
          {pending ? null : <NextUp data={data} />}
          <ul aria-label="What Meta is connected for" className="grid min-w-0 divide-y divide-line-subtle rounded-[1.75rem] border border-border bg-card shadow-(--elevation-xs)">
            {data.capabilities.map((c) => (
              <CapabilityRow key={c.key} c={c} data={data} connections={connections} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

// ── The one thing to do next ─────────────────────────────────────────────────────────────────────

const STEPS = ["Connect", "Choose", "Map", "Test", "Finish"] as const;
export type Plan = { done: boolean[]; current: number; title: string; words: string; button: { label: string; href?: string; connect?: Key } | null };

/** Where setup stands, from the records alone. Lead forms are passed over where Selestial can't receive them yet, and that is said. */
export function setupPlan(capabilities: readonly Capability[], forms: Pick<FormsData, "forms"> | null | undefined, campaigns: Pick<CampaignsData, "campaigns" | "connected"> | null | undefined): Plan {
  const of = (key: Key) => capabilities.find((c) => c.key === key)!;
  const reporting = of("reporting");
  const leads = of("leads");
  const lost = capabilities.find((c) => c.state === "revoked");
  const canLead = leads.state !== "unavailable";
  const undecided = forms?.forms.filter((f) => f.state === "unassigned" || f.state === "needs_review").length ?? 0;
  const used = forms?.forms.filter((f) => f.state === "active" || f.state === "needs_review").length ?? 0;
  const following = campaigns?.campaigns.some((c) => c.followed) ?? false;
  const nothingToFollow = campaigns?.connected === true && campaigns.campaigns.length === 0;
  const connected = reporting.asset !== null;
  const chosen = connected && (following || nothingToFollow) && (!canLead || leads.asset !== null);
  const mapped = chosen && canLead && used > 0 && undecided === 0;
  // A lead that arrived once proves the way, whatever has gone wrong since.
  const tested = mapped && (leads.state === "active" || leads.state === "delayed");
  const done = [connected, chosen, mapped, tested, chosen && (tested || !canLead)];
  const at = (current: number, title: string, words: string, button: Plan["button"]): Plan => ({ done, current, title, words, button });
  if (lost) return at(done.indexOf(false) < 0 ? 4 : done.indexOf(false), "Meta needs you to sign in again.", `${lost.title}: ${lost.blocker ?? "Meta no longer accepts Selestial's access."} What was already here stays.`, lost.key === "organic" ? { label: "Open posts", href: lost.next.href } : { label: "Reconnect", connect: lost.key });
  if (reporting.state === "unavailable") return at(0, "Meta isn't ready here yet.", "Selestial's own Meta app isn't set up on this deployment. Enter results by hand or import a file below; both keep working.", null);
  if (!connected) return at(0, "Connect your ad account.", "Keep your campaigns as they are. You sign in with Facebook, pick the account, and Selestial reads what it spent and brought.", { label: "Connect an ad account", connect: "reporting" });
  if (!following && !nothingToFollow) return at(1, "Choose the campaigns to follow.", "Your ad account is connected. Pick the campaigns whose leads and bookings you want to see through to paid jobs.", { label: "Choose campaigns", href: META_CAMPAIGNS_PATH });
  if (canLead && !leads.asset) return at(1, "Now the Page your form is on.", "So people who fill in your form on Facebook or Instagram reach Sales in about a minute.", { label: "Connect a Page", connect: "leads" });
  if (canLead && !mapped) return at(2, undecided > 1 ? `Say what ${undecided} forms are for.` : "Say what your form is for.", used ? "A form changed or a new one appeared. Its leads wait until you look." : "Match its questions once. Leads that already arrived are waiting for this.", { label: "Map the form", href: FORMS_PATH });
  if (canLead && !tested) return at(3, "Send one test lead.", "Meta has a free tool for it. Selestial checks it arrived and doesn't add a made-up person to Sales.", { label: "Show me how", href: `${FORMS_PATH}#test` });
  if (leads.state === "delayed") return at(4, "Some leads need you.", `${leads.blocker ?? "A lead didn't reach Sales."} Nothing is lost: Meta keeps each lead for 90 days.`, { label: "See what's stuck", href: FORMS_PATH });
  return at(4, canLead ? "Meta is set up." : "Your results are connected.", canLead ? "New leads reach Sales, and each campaign is followed from what it cost to what customers paid." : "Leads from Facebook forms can't arrive on their own yet. Download them from Meta and import the file below until they can.", { label: "See your campaigns", href: META_CAMPAIGNS_PATH });
}

function NextUp({ data }: { data: MetaOverview }) {
  const { companyId } = useCompany();
  const forms = useQuery(api.marketingLeadDelivery.forms, { companyId });
  const campaigns = useQuery(api.marketingAdCampaigns.list, { companyId });
  const signIn = useMetaSignIn();
  const { busy, error, run } = useRun();
  const plan = setupPlan(data.capabilities, forms, campaigns);
  const { button } = plan;
  const ownerOnly = Boolean(button?.connect) && !data.canConnect;
  return (
    <VioletPanel label="Set up Meta" className="p-5 sm:p-7 @3xl/main:p-9">
      <Parts label="Setting up Meta" parts={STEPS} done={plan.done} current={plan.current} onViolet className="max-w-xl" />
      <h3 className="mt-6 max-w-2xl font-heading text-[2rem] leading-[1.05] font-semibold tracking-[-0.045em] text-balance @2xl/main:text-[2.7rem]">{plan.title}</h3>
      <p className="mt-2 max-w-xl text-base leading-snug text-white/90">{plan.words}</p>
      {button && !ownerOnly ? (
        <div className="mt-5">
          {button.href ? (
            <Link href={button.href} className={onViolet}>
              {button.label}
            </Link>
          ) : (
            <button type="button" className={onViolet} disabled={busy} onClick={() => void run(() => signIn(button.connect!))}>
              {button.label}
            </button>
          )}
        </div>
      ) : null}
      {ownerOnly ? <p className="mt-5 text-sm font-medium">The Owner does this part.</p> : null}
      {error ? (
        <p role="alert" className="mt-3 text-sm font-medium">
          {error}
        </p>
      ) : null}
    </VioletPanel>
  );
}

// ── Each capability ──────────────────────────────────────────────────────────────────────────────

const NAMES: Partial<Record<Key, string>> = { reporting: "ad results", leads: "form leads", conversions: "your dataset", ads: "running campaigns" };
const ENDS: Partial<Record<Key, string>> = {
  reporting: "Selestial stops reading your ad account. Your campaigns keep running and spending in Meta. Results already here stay.",
  leads: "New leads stop reaching Sales. They stay in Meta for 90 days. People already in Sales stay.",
  conversions: "Nothing more is sent to Meta. Meta keeps what it already received.",
  ads: "Selestial pauses what it runs first, then gives up its access. Campaigns you made yourself in Meta are not touched and keep spending.",
};

function CapabilityRow({ c, data, connections }: { c: Capability; data: MetaOverview; connections: Connections }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const signIn = useMetaSignIn();
  const read = useMutation(api.marketingAdCampaigns.readNow);
  const choose = useMutation(api.marketingMeta.chooseAccount);
  const endReporting = useMutation(api.marketingMeta.disconnect);
  const endOther = useMutation(api.marketingMetaAccess.disconnect);
  const { ask, element } = useConfirm();
  const { busy, error, run } = useRun();
  const [note, setNote] = useState<string | null>(null);
  const Icon = ICON[c.key];
  const linked = c.asset !== null && c.key !== "attribution";
  const { next } = c;
  const connects = next.action === "connect" || next.action === "reconnect";
  const readsNow = c.key === "reporting" && next.action === "open" && (c.state === "awaiting_test" || c.state === "delayed");
  const asks = ASKS[c.key];
  const accounts = connections.meta.accounts;

  async function disconnect(leaveRunning = false) {
    const key = c.key as "reporting" | GrantKey;
    let left = false;
    const ok = await ask({
      title: leaveRunning ? "Disconnect and leave them running?" : `Disconnect ${NAMES[key]}?`,
      body: leaveRunning ? "Meta hasn't confirmed the pause. If you disconnect now, Selestial can no longer pause these campaigns or see what they spend. Turn them off in Ads Manager yourself." : ENDS[key],
      confirmLabel: leaveRunning ? "Disconnect anyway" : "Disconnect",
      cancelLabel: "Keep it",
      tone: "danger",
      action: async () => {
        if (key === "reporting") return endReporting({ companyId });
        const out = await endOther({ companyId, capability: key, ...(leaveRunning ? { leaveRunning: true } : {}) });
        if (!out.disconnected) {
          left = true;
          setNote(`Pausing ${out.pausing.join(", ")} first. Disconnect again once Meta confirms they are off.`);
        }
      },
    });
    if (ok && !left) setNote(null);
  }

  const actions = !data.canConnect || !linked || c.key === "organic" ? [] : [
    ...(c.state === "revoked" ? [] : [{ label: "Sign in again", onSelect: () => void run(() => signIn(c.key)) }]),
    ...(note && c.key === "ads" ? [{ label: "Disconnect without pausing", danger: true, onSelect: () => void disconnect(true) }] : []),
    { label: "Disconnect", danger: true, onSelect: () => void disconnect() },
  ];
  return (
    <li className="grid min-w-0 gap-3 p-4 sm:p-5">
      <div className="flex min-w-0 flex-wrap items-start gap-x-4 gap-y-3">
        <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-2xl bg-brand-soft text-brand-300">
          <Icon className="size-5" />
        </span>
        <div className="min-w-0 flex-[1_1_14rem]">
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h3 className="text-base font-semibold tracking-[-0.015em] text-strong">{c.title}</h3>
            <StatusPill tone={STATE_TONE[c.state]} icon={c.state === "active" ? Check : undefined} label={c.words} />
            {c.simulated ? <StatusPill tone="info" label="Simulated" /> : null}
          </div>
          <p className="mt-0.5 text-sm text-muted-foreground">{c.purpose}</p>
          {c.asset ? (
            <p className="mt-1.5 text-sm font-medium text-strong [overflow-wrap:anywhere]">
              {c.asset.name}
              {c.asset.id ? <span className="font-normal text-muted-foreground"> · {c.asset.id}</span> : null}
            </p>
          ) : null}
          {(linked || c.dataAt) && now ? <p className="text-xs text-muted-foreground">{freshness(c, now, timezone)}</p> : null}
        </div>
        <div className="flex items-center gap-1.5 max-sm:w-full">
          {next.action === "none" ? null : connects ? (
            data.canConnect && c.state !== "unavailable" ? (
              <Button variant="outline" className="max-sm:h-11 max-sm:flex-1" loading={busy} onClick={() => void run(() => signIn(c.key))}>
                {next.label}
              </Button>
            ) : null
          ) : readsNow ? (
            data.canManage ? (
              <Button
                variant="outline"
                className="max-sm:h-11 max-sm:flex-1"
                loading={busy}
                onClick={() =>
                  void run(async () => {
                    const { queued } = await read({ companyId });
                    setNote(queued ? "Reading now. It takes about a minute." : "A read is already under way.");
                  })
                }
              >
                Read now
              </Button>
            ) : null
          ) : (
            <Button variant="outline" className="max-sm:h-11 max-sm:flex-1" render={<Link href={next.action === "choose_forms" ? FORMS_PATH : next.action === "test_lead" ? `${FORMS_PATH}#test` : (next.href ?? CONNECTIONS_PATH)} />}>
              {next.label}
            </Button>
          )}
          <ActionMenu label={`More for ${c.title}`} actions={actions} className="max-sm:size-11" />
        </div>
      </div>
      {c.blocker ? <p className={cn("rounded-xl px-3.5 py-2.5 text-sm text-strong", c.state === "revoked" || c.state === "delayed" ? "bg-warning/10" : "bg-muted/60")}>{c.blocker}</p> : null}
      {c.key === "reporting" && data.canConnect && linked && accounts.length > 1 ? (
        <Field label="Ad account" className="max-w-md">
          <Select value={connections.meta.accountId} onValueChange={(accountId) => accountId && void run(() => choose({ companyId, accountId }))} options={accounts.map((a) => ({ value: a.id, label: a.name || a.id, meta: a.id }))} />
        </Field>
      ) : null}
      {asks && c.state !== "unavailable" ? (
        <details className="text-sm text-muted-foreground">
          <summary className="inline-flex min-h-8 cursor-pointer items-center font-medium">What this lets Selestial do</summary>
          <p className="mt-1 max-w-2xl">{asks}</p>
          <p className="mt-1 text-xs [overflow-wrap:anywhere]">Meta calls it: {c.scopes.join(", ")}</p>
          {c.person ? <p className="mt-1 text-xs">Signed in as {c.person}{c.key === "reporting" && connections.meta.expiresAt ? `. Access lasts until ${longDay(connections.meta.expiresAt, timezone)}` : ""}.</p> : null}
        </details>
      ) : null}
      {connects && !data.canConnect && c.state !== "unavailable" ? <p className="text-xs text-muted-foreground">The Owner connects this.</p> : null}
      {note ? (
        <p role="status" className="text-sm text-muted-foreground">
          {note}
        </p>
      ) : null}
      <FormError message={error} />
      {element}
    </li>
  );
}

function freshness(c: Capability, now: number, timezone: string): string {
  const checked = c.checkedAt ? `Checked ${whenLabel(c.checkedAt, now, timezone)}` : null;
  const arrived = c.dataAt ? `${c.key === "attribution" ? "Last visit" : c.key === "leads" ? "Last lead" : c.key === "conversions" ? "Last sent" : c.key === "organic" ? "Last post" : "Last results"} ${whenLabel(c.dataAt, now, timezone)}` : c.key === "leads" ? "No lead yet" : null;
  return [checked, arrived && !(checked && c.checkedAt === c.dataAt) ? arrived : null].filter(Boolean).join(" · ") || "Not checked yet";
}

// ── Back from Meta ───────────────────────────────────────────────────────────────────────────────

function Confirming({ title, children, onConfirm, onCancel, confirmLabel, disabled, busy, error }: { title: string; children: React.ReactNode; onConfirm: () => void; onCancel: () => void; confirmLabel: string; disabled: boolean; busy: boolean; error: string | null }) {
  return (
    <section aria-labelledby="meta-confirm" className="grid gap-4 rounded-[1.75rem] border border-brand-500/50 bg-card p-4 shadow-(--elevation-xs) sm:p-6">
      <Parts label="Setting up Meta" parts={STEPS} done={0} current={1} className="max-w-xl" />
      <h3 id="meta-confirm" className="font-heading text-[1.9rem] leading-tight font-semibold tracking-[-0.045em] text-balance text-strong">
        {title}
      </h3>
      {children}
      <FormError message={error} />
      <div className="flex flex-wrap gap-2">
        <Button size="lg" variant="primary" disabled={disabled} loading={busy} className="max-sm:flex-1" onClick={onConfirm}>
          {confirmLabel}
        </Button>
        <Button size="lg" variant="ghost" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </section>
  );
}
const GONE = "That Meta sign-in isn't waiting any more, or it was started by someone else. Nothing was connected.";
function Gone() {
  return (
    <p role="status" className="rounded-2xl border border-warning/40 bg-warning/5 px-4 py-3 text-sm text-strong">
      {GONE}
    </p>
  );
}

/** Back from Meta: the Owner who started sees who signed in and picks the ad account. Nothing is read before this. */
function ChooseAccount({ token }: { token: string }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const pending = useQuery(api.marketingMeta.pending, { companyId, token });
  const confirm = useMutation(api.marketingMeta.confirmConnect);
  const cancel = useMutation(api.marketingMeta.cancelConnect);
  const { busy, error, run } = useRun();
  const [accountId, setAccountId] = useState<string | null>(null);
  const done = () => router.replace(CONNECTIONS_PATH, { scroll: false });
  if (pending === undefined) return <Skeleton className="h-52 rounded-[1.75rem]" />;
  if (pending === null) return <Gone />;
  const chosen = accountId ?? (pending.accounts.length === 1 ? pending.accounts[0].id : null);
  return (
    <Confirming
      title="Which ad account is yours?"
      confirmLabel="Connect, read only"
      disabled={!chosen}
      busy={busy}
      error={error}
      onConfirm={() => void run(async () => { await confirm({ companyId, token, accountId: chosen! }); done(); })}
      onCancel={() => void run(async () => { await cancel({ companyId, token }); done(); })}
    >
      <p className="text-sm text-muted-foreground">
        Signed in as <span className="font-medium text-strong">{pending.person || "a Meta user"}</span>, with permission to read ads only.
      </p>
      {pending.accounts.length ? (
        <Field label="Ad account">
          <Select value={chosen} onValueChange={setAccountId} searchable="auto" options={pending.accounts.map((a) => ({ value: a.id, label: a.name || a.id, meta: a.id }))} placeholder="Choose an ad account" />
        </Field>
      ) : (
        <p className="text-sm text-strong">Meta listed no ad accounts this person can read. Sign in as someone with access to the ad account, or import results from Ads Manager.</p>
      )}
    </Confirming>
  );
}

const ASSET_WORDS: Record<GrantKey, { title: string; none: string; confirm: string }> = {
  leads: { title: "Which Page is your form on?", none: "Meta listed no Pages for this person. Start again and pick your Page on Meta's screen, or have a Page admin sign in.", confirm: "Connect this Page" },
  conversions: { title: "Which dataset is yours?", none: "Meta listed no datasets this person can use. Create one in Meta Events Manager, then start again.", confirm: "Use this dataset" },
  ads: { title: "Which ad account may Selestial use?", none: "Meta listed no ad accounts this person can manage.", confirm: "Use this ad account" },
};

/** The same for a Page, a dataset or the ad account campaigns are made in. One Meta won't allow is shown with the reason. */
function ChooseAsset({ token }: { token: string }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const pending = useQuery(api.marketingMetaAccess.pending, { companyId, token });
  const confirm = useMutation(api.marketingMetaAccess.confirmConnect);
  const cancel = useMutation(api.marketingMetaAccess.cancelConnect);
  const { busy, error, run } = useRun();
  const [assetId, setAssetId] = useState<string | null>(null);
  if (pending === undefined) return <Skeleton className="h-52 rounded-[1.75rem]" />;
  if (pending === null) return <Gone />;
  const words = ASSET_WORDS[pending.capability];
  const usable = pending.assets.filter((a) => a.usable);
  const chosen = assetId ?? (usable.length === 1 ? usable[0].id : null);
  const done = () => router.replace(pending.capability === "leads" && chosen ? FORMS_PATH : CONNECTIONS_PATH, { scroll: false });
  return (
    <Confirming
      title={words.title}
      confirmLabel={words.confirm}
      disabled={!chosen}
      busy={busy}
      error={error}
      onConfirm={() => void run(async () => { await confirm({ companyId, token, assetId: chosen! }); done(); })}
      onCancel={() => void run(async () => { await cancel({ companyId, token }); router.replace(CONNECTIONS_PATH, { scroll: false }); })}
    >
      <p className="text-sm text-muted-foreground">
        Signed in as <span className="font-medium text-strong">{pending.person || "a Meta user"}</span>. {pending.capability === "ads" ? "This allows no spending yet." : pending.capability === "conversions" ? "Nothing is sent yet." : "Choose the Page your ads come from."}
      </p>
      {pending.assets.length ? (
        <RadioGroup aria-label={words.title} value={chosen} onValueChange={setAssetId} options={pending.assets.map((a) => ({ value: a.id, label: a.name || a.id, description: [a.detail, `…${a.id.slice(-4)}`].filter(Boolean).join(" · "), disabled: !a.usable, disabledReason: a.why }))} />
      ) : (
        <p className="text-sm text-strong">{words.none}</p>
      )}
    </Confirming>
  );
}
