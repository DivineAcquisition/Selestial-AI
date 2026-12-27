"use client";

/**
 * What the Launch ads screens share (docs/marketing/04-launch.md): the three steps, a fact that opens to be changed, the
 * change box, the previews, and connecting an ad account without leaving the draft. The server holds the draft, checks
 * every change and decides who may do what; nothing here is the only guard.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState, type ReactNode } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { AlertTriangle, Check, CheckCircle2, CircleDashed, Hourglass, Loader2, RotateCcw, Search, XCircle } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { trayGroup, trayOn } from "@/components/ui/selection/tokens";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Channel } from "../../../../../convex/lib/marketing/spec";
import { AdPicture, roomFor } from "../look";
import { dollars } from "../shared";

export type Launch = NonNullable<FunctionReturnType<typeof api.marketingLaunches.get>>;
export type LaunchChannel = Launch["channels"][number];
export type Step = "what" | "plan" | "review" | "live";
export const LAUNCH_PATH = "/app/agents/marketing/launch";
export const card = "rounded-[1.75rem] border border-border bg-card p-4 shadow-(--elevation-xs) sm:p-6";
export const isMeta = (channel: Channel) => channel.startsWith("meta");

/** Which screen, kept in the address so a refresh, a phone or a link from someone else opens the same one. */
export function useStep(launch: Launch | null | undefined): [Step, (step: Step) => void] {
  const router = useRouter();
  const pathname = usePathname();
  const raw = useSearchParams().get("step");
  const natural: Step = launch?.ran || launch?.authorization ? "live" : launch?.approval && !launch.approval.problem ? "review" : launch?.brief.questions.length ? "what" : "plan";
  const step: Step = raw === "what" || raw === "plan" || raw === "review" ? raw : raw === "live" && launch && (launch.ran || launch.authorization) ? "live" : natural;
  return [step, (next) => router.replace(`${pathname}?step=${next}`, { scroll: true })];
}

const STEPS: { id: Step; label: string; short?: string }[] = [
  { id: "what", label: "What you want" },
  { id: "plan", label: "The ads" },
  { id: "review", label: "Review and launch", short: "Review" },
];
export function Steps({ step, onStep, live }: { step: Step; onStep: (step: Step) => void; live: boolean }) {
  const at = STEPS.findIndex((s) => s.id === step);
  return (
    <nav aria-label="Launch steps" className="mb-5">
      <ol className="grid grid-cols-3 gap-1.5 sm:flex sm:gap-2">
        {STEPS.map((s, i) => (
          <li key={s.id} className="min-w-0">
            <button type="button" aria-current={step === s.id ? "step" : undefined} onClick={() => onStep(s.id)} className={cn("flex min-h-11 w-full items-center gap-2 rounded-xl px-2.5 text-left text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 sm:px-3.5", step === s.id ? "bg-brand-soft text-brand-300" : "text-muted-foreground hover:text-strong")}>
              <span aria-hidden className={cn("grid size-6 shrink-0 place-items-center rounded-full text-xs font-semibold", step === s.id ? "bg-brand-500 text-white" : i < at || live ? "bg-success/15 text-success-foreground" : "ring-1 ring-line-strong ring-inset")}>
                {i < at || live ? <Check className="size-3.5" /> : i + 1}
              </span>
              <span className={cn("line-clamp-2 leading-tight", s.short && "max-sm:hidden")}>{s.label}</span>
              {s.short ? <span className="leading-tight sm:hidden">{s.short}</span> : null}
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}

/** Sends changes for this launch, always against the version on screen. A change made from an older one is refused by the server. */
export function useLaunchEdit(launch: Launch) {
  const { companyId } = useCompany();
  const editLaunch = useMutation(api.marketingLaunches.edit);
  const reviseLaunch = useMutation(api.marketingLaunches.revise);
  const restoreLaunch = useMutation(api.marketingLaunches.restore);
  const state = useRun();
  const base = { companyId, launchId: launch.id };
  type Edits = Parameters<typeof editLaunch>[0]["edits"];
  return {
    ...state,
    edit: (...edits: Edits) => state.run(async () => (await editLaunch({ ...base, version: launch.version, edits }), true)),
    revise: (words: string) => state.run(async () => (await reviseLaunch({ ...base, version: launch.version, words }), true)),
    undo: () => state.run(async () => (await restoreLaunch({ ...base, number: launch.version - 1 }), true)),
    back: (number: number) => state.run(async () => (await restoreLaunch({ ...base, number }), true)),
  };
}
export type Editing = ReturnType<typeof useLaunchEdit>;

/** One fact of the plan. Pressing Change opens its own small form, and only that fact changes. */
export function Fact({ label, value, note, changed, children, can }: { label: string; value: ReactNode; note?: ReactNode; changed?: string | null; children?: (close: () => void) => ReactNode; can: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="py-3 first:pt-0 last:pb-0">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm text-muted-foreground">{label}</p>
          <p className="mt-0.5 text-base leading-snug font-medium text-strong [overflow-wrap:anywhere]">{value}</p>
          {changed ? <p className="mt-1 inline-block rounded-md bg-brand-soft px-1.5 py-0.5 text-xs font-medium text-brand-300">Was {changed}</p> : null}
          {note ? <p className="mt-0.5 text-sm text-muted-foreground">{note}</p> : null}
        </div>
        {can && children ? (
          <Button variant="ghost" size="sm" className="shrink-0 max-sm:h-11" aria-expanded={open} aria-label={`${open ? "Close" : "Change"}: ${label}`} onClick={() => setOpen(!open)}>
            {open ? "Close" : "Change"}
          </Button>
        ) : null}
      </div>
      {open && children ? <div className="mt-3 rounded-2xl border border-border bg-muted/30 p-3.5">{children(() => setOpen(false))}</div> : null}
    </li>
  );
}

/** The last version's old value for one fact, when it is what just changed. */
export function wasOf(launch: Launch, field: string, channel?: string): string | null {
  const change = launch.history[0]?.changes.find((c) => c.field === field && (channel === undefined || c.channel === channel));
  return change?.before ? change.before.slice(0, 80) : null;
}

/** The change box: the plan in words, with what just changed and a way back. */
export function ChangeBox({ launch, editing }: { launch: Launch; editing: Editing }) {
  const [words, setWords] = useState("");
  const last = launch.history[0];
  const examples = [launch.brief.place ? "Only target one town" : "Only target Towson", `Change the total to ${dollars(Math.max(10_000, Math.round(launch.plan.totalCents / 2 / 1000) * 1000))}`, launch.channels.length > 1 ? "Show me Google only" : "Add Facebook", "Start Monday"];
  const send = (text: string) => void editing.revise(text).then((ok) => (ok ? setWords("") : undefined));
  return (
    <section aria-labelledby="change-words" className={cn(card, "grid gap-3")}>
      <h2 id="change-words" className="text-base font-semibold text-strong">
        Change anything
      </h2>
      <form
        className="flex gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (words.trim()) send(words);
        }}
      >
        <TextInput aria-label="What to change" value={words} onChange={(event) => setWords(event.target.value)} maxLength={1000} placeholder="Say it in your words" className="min-w-0 flex-1" />
        <Button type="submit" variant="outline" loading={editing.busy} disabled={!words.trim()} className="max-sm:h-11">
          Change
        </Button>
      </form>
      <div className="flex flex-wrap gap-1.5">
        {examples.map((example) => (
          <button key={example} type="button" onClick={() => setWords(example)} className="min-h-9 rounded-full border border-border px-3 text-sm text-muted-foreground hover:border-brand-500/50 hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500 max-sm:min-h-11">
            {example}
          </button>
        ))}
      </div>
      <FormError message={editing.error} />
      <div aria-live="polite">
        {last && launch.version > 1 ? (
          <div className="rounded-2xl bg-brand-soft/60 p-3 text-sm">
            <div className="flex items-start justify-between gap-3">
              <p className="min-w-0 font-medium text-strong [overflow-wrap:anywhere]">{last.changes.length ? "What changed" : last.note}</p>
              <Button variant="ghost" size="sm" disabled={editing.busy} onClick={() => void editing.undo()} className="shrink-0 max-sm:h-11">
                <RotateCcw className="size-3.5" aria-hidden /> Undo
              </Button>
            </div>
            <ul className="mt-1 grid gap-1">
              {last.changes.slice(0, 6).map((c, i) => (
                <li key={`${c.channel ?? ""}${c.field}${i}`} className="text-muted-foreground [overflow-wrap:anywhere]">
                  <span className="text-strong">
                    {c.label}
                    {c.channel ? ` on ${c.channel === "google_search" ? "Google" : "Facebook and Instagram"}` : ""}:
                  </span>{" "}
                  <s className="decoration-muted-foreground/60">{c.before.length > 70 ? `${c.before.slice(0, 70)}…` : c.before}</s> <span aria-label="now">→</span> <span className="font-medium text-strong">{c.after.length > 90 ? `${c.after.slice(0, 90)}…` : c.after}</span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </section>
  );
}

// ── Previews ─────────────────────────────────────────────────────────────────────────────────────

const frame = "w-full max-w-[21.5rem] overflow-hidden rounded-[1.4rem] bg-white text-left text-[#17102b] shadow-[0_26px_46px_-26px_rgb(20_8_70/.65),0_0_0_1px_rgb(60_35_140/.08)]";
const hostOf = (url: string | null) => (url ? url.replace(/^https:\/\/(www\.)?/, "").split(/[/?#]/)[0] : "");

function GooglePreview({ channel }: { channel: LaunchChannel }) {
  const { headlines, descriptions, keywords } = channel.copy;
  return (
    <figure className="grid w-full justify-items-center gap-2">
      <span className={frame}>
        <span className="block p-4 sm:p-5">
          <span className="flex h-10 items-center gap-2.5 rounded-full px-3.5 text-sm ring-1 ring-[#d9d2ea] ring-inset">
            <Search aria-hidden className="size-4 shrink-0 text-[#5729d2]" />
            <span className="truncate">{keywords[0]}</span>
          </span>
          <span className="mt-4 block truncate text-xs text-[#4d4563]">
            <b className="font-semibold text-[#17102b]">Sponsored</b> {hostOf(channel.link)}
          </span>
          <span className="mt-1 line-clamp-3 text-lg leading-tight font-medium tracking-[-0.02em] text-[#2437b8] [overflow-wrap:anywhere]">{headlines.slice(0, 3).join(" · ")}</span>
          <span className="mt-1.5 line-clamp-4 text-sm leading-snug text-[#4d4563] [overflow-wrap:anywhere]">{descriptions.slice(0, 2).join(" ")}</span>
        </span>
      </span>
      <figcaption className="text-center text-xs opacity-80">An example. Google picks which headlines to show each time.</figcaption>
    </figure>
  );
}

const PLACES = [
  { id: "facebook", label: "Facebook", shape: "aspect-[1.91/1]" },
  { id: "instagram", label: "Instagram", shape: "aspect-square" },
] as const;
/** The same ad as each feed crops it. Instagram is offered only when the ad would really run there. */
function MetaPreview({ channel, kind }: { channel: LaunchChannel; kind: Launch["brief"]["serviceKind"] }) {
  const { name } = useCompany();
  const [place, setPlace] = useState<(typeof PLACES)[number]["id"]>("facebook");
  const instagram = channel.page?.instagramUsed ?? false;
  const shown = PLACES.find((p) => p.id === (instagram ? place : "facebook"))!;
  const long = channel.copy.text.length > 125;
  return (
    <figure className="grid w-full justify-items-center gap-2">
      {instagram ? (
        <div role="tablist" aria-label="Where it shows" className={trayGroup}>
          {PLACES.map((p) => (
            <button key={p.id} type="button" role="tab" aria-selected={shown.id === p.id} onClick={() => setPlace(p.id)} className={cn("min-h-9 rounded-lg px-3 text-sm font-medium max-sm:min-h-11", shown.id === p.id ? trayOn : "text-muted-foreground")}>
              {p.label}
            </button>
          ))}
        </div>
      ) : null}
      <span className={frame}>
        <span className="flex items-center gap-2.5 px-4 pt-3.5 pb-2.5">
          <span aria-hidden className="grid size-9 place-items-center rounded-full bg-[#0f8a7a] text-sm font-bold text-white">
            {name.slice(0, 1).toUpperCase()}
          </span>
          <span className="min-w-0 leading-tight">
            <span className="block truncate text-sm font-semibold">{channel.page?.name ?? name}</span>
            <span className="block text-xs text-[#665e7c]">Sponsored</span>
          </span>
        </span>
        {shown.id === "facebook" ? <span className="block px-4 pb-3"><span className="line-clamp-4 text-sm leading-snug whitespace-pre-line [overflow-wrap:anywhere]">{channel.copy.text}</span></span> : null}
        <AdPicture picture={channel.ad?.picture ?? null} room={roomFor(channel.channel, kind)} className={cn("w-full", shown.shape)} />
        <span className="flex items-center gap-3 bg-[#f5f2fb] px-4 py-3">
          <span className="line-clamp-2 min-w-0 flex-1 text-base leading-tight font-semibold tracking-[-0.02em] [overflow-wrap:anywhere]">{channel.copy.headlines[0]}</span>
          <span className="shrink-0 rounded-xl bg-[#e4ddf5] px-3 py-2 text-sm font-semibold">{channel.ad?.button ?? "Learn more"}</span>
        </span>
        {shown.id === "instagram" ? <span className="block px-4 pt-2.5 pb-3.5"><span className="line-clamp-3 text-sm leading-snug whitespace-pre-line [overflow-wrap:anywhere]">{channel.copy.text}</span></span> : null}
      </span>
      <figcaption className="text-center text-xs opacity-80">
        An example in the {shown.label} feed. Other places crop the photo differently{long ? ', and long text is cut with "See more"' : ""}.
      </figcaption>
    </figure>
  );
}
export function Preview({ channel, launch }: { channel: LaunchChannel; launch: Launch }) {
  return channel.channel === "google_search" ? <GooglePreview channel={channel} /> : <MetaPreview channel={channel} kind={launch.brief.serviceKind} />;
}

// ── Ready for what ───────────────────────────────────────────────────────────────────────────────

const CHECK_LOOK = { ok: { icon: CheckCircle2, tone: "text-success-foreground", words: "Ready" }, blocked: { icon: XCircle, tone: "text-destructive-foreground", words: "Needed" }, unknown: { icon: CircleDashed, tone: "text-muted-foreground", words: "Not known" }, warn: { icon: AlertTriangle, tone: "text-warning-foreground", words: "Worth knowing" } } as const;
export function Checks({ channel, onFix, busy, can }: { channel: LaunchChannel; onFix: (action: string) => void; busy: boolean; can: boolean }) {
  return (
    <ul className="grid gap-2.5">
      {channel.checks.map((check) => {
        const look = CHECK_LOOK[check.state];
        const Icon = look.icon;
        return (
          <li key={check.id} data-check={check.id} data-state={check.state} className="flex flex-wrap items-start gap-x-2.5 gap-y-1.5 text-sm">
            <Icon className={cn("mt-0.5 size-4 shrink-0", look.tone)} aria-hidden />
            <span className="min-w-0 flex-1 basis-44">
              <span className="font-medium text-strong">{check.label}</span>
              <span className="sr-only"> ({look.words})</span> <span className="text-muted-foreground">{check.words}</span>
            </span>
            {check.fix && can ? (
              check.fix.href ? (
                <Button size="sm" variant="outline" className="max-sm:h-11" render={<a href={check.fix.href} {...(check.fix.href.startsWith("http") ? { target: "_blank", rel: "noreferrer noopener" } : {})} />}>
                  {check.fix.label}
                </Button>
              ) : (
                <Button size="sm" variant="outline" className="max-sm:h-11" disabled={busy} onClick={() => onFix(check.fix!.action!)}>
                  {check.fix.label}
                </Button>
              )
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

const STATE_LOOK: Record<string, { icon: typeof Check; tone: string; spin?: boolean }> = {
  preparing: { icon: Loader2, tone: "bg-brand-soft text-brand-300", spin: true },
  starting: { icon: Loader2, tone: "bg-brand-soft text-brand-300", spin: true },
  checking: { icon: Hourglass, tone: "bg-brand-soft text-brand-300" },
  in_review: { icon: Hourglass, tone: "bg-info/12 text-info-foreground" },
  scheduled: { icon: Hourglass, tone: "bg-info/12 text-info-foreground" },
  paused_ready: { icon: Check, tone: "bg-success/12 text-success-foreground" },
  eligible: { icon: Check, tone: "bg-success/12 text-success-foreground" },
  delivering: { icon: Check, tone: "bg-success/12 text-success-foreground" },
  failed: { icon: XCircle, tone: "bg-destructive/10 text-destructive-foreground" },
  rejected: { icon: XCircle, tone: "bg-destructive/10 text-destructive-foreground" },
  changed: { icon: AlertTriangle, tone: "bg-warning/15 text-warning-foreground" },
  blocked: { icon: AlertTriangle, tone: "bg-warning/15 text-warning-foreground" },
  pause_pending: { icon: AlertTriangle, tone: "bg-destructive/10 text-destructive-foreground" },
};
export function ChannelStanding({ channel }: { channel: LaunchChannel }) {
  const look = STATE_LOOK[channel.state] ?? { icon: CircleDashed, tone: "bg-muted text-muted-foreground" };
  const Icon = look.icon;
  return (
    <span data-channel-state={channel.state} className={cn("inline-flex min-h-7 items-center gap-1.5 rounded-full px-2.5 text-xs font-semibold whitespace-nowrap", look.tone)}>
      <Icon className={cn("size-3.5", look.spin && "animate-spin motion-reduce:animate-none")} aria-hidden /> {channel.stateWords}
    </span>
  );
}

// ── Accounts, without leaving the draft ──────────────────────────────────────────────────────────

/** Google Ads accounts the Owner connected. More than one is asked, never guessed, and none has to be disconnected. */
export function GoogleAccount({ channel, editing }: { channel: LaunchChannel; editing: Editing }) {
  const { companyId } = useCompany();
  const accounts = useQuery(api.marketingLaunches.accounts, { companyId });
  if (!accounts?.length) return null;
  return (
    <Field label="Google Ads account" hint="Google charges this account directly.">
      <Select value={channel.account?.id ?? null} placeholder="Choose one" disabled={editing.busy} onValueChange={(accountId) => (accountId ? void editing.edit({ op: "target", channel: channel.channel, target: { accountId } }) : undefined)} options={accounts.map((a) => ({ value: a.id, label: `${a.name} (${a.masked}${a.through ? `, through ${a.through}` : ""})` }))} />
    </Field>
  );
}

/** Connecting Meta for running ads: its own consent, then the account and Page. The draft is where it was afterwards. */
export function MetaAccount({ launch, channel, editing }: { launch: Launch; channel: LaunchChannel; editing: Editing }) {
  const { companyId } = useCompany();
  const connection = useQuery(api.marketingMetaAds.connection, { companyId });
  const start = useMutation(api.marketingMetaAds.startConnect);
  const test = useMutation(api.marketingMetaAds.testLeadPath);
  const { busy, error, run } = useRun();
  const disconnect = useMutation(api.marketingMetaAds.disconnect);
  const [sent, setSent] = useState(false);
  if (!connection) return null;
  const connect = () =>
    void run(async () => {
      const { url } = await start({ companyId, launchId: launch.id, returnTo: window.location.origin });
      window.location.assign(url);
    });
  if (connection.status !== "connected")
    return (
      <div className="grid gap-2">
        <p className="text-sm text-muted-foreground">{connection.available ? "Meta shows its own page and asks to manage ads. Connecting makes and spends nothing, and your draft stays here." : "Running ads on Facebook and Instagram through Selestial isn't open yet. You can launch on Google now, or use the launch package for this one."}</p>
        {connection.available && connection.canConnect ? (
          <Button variant="outline" loading={busy} onClick={connect} className="justify-self-start max-sm:h-11 max-sm:w-full">
            {connection.status === "needs_attention" ? "Connect Meta again" : "Connect Meta"}
          </Button>
        ) : connection.available ? (
          <p className="text-sm font-medium text-strong">Only the Owner can connect it.</p>
        ) : null}
        <FormError message={error} />
      </div>
    );
  const set = (target: { accountId?: string; pageId?: string; instagramId?: string; formId?: string }) => void editing.edit({ op: "target", channel: channel.channel, target });
  const page = connection.pages.find((p) => p.id === channel.page?.id);
  const form = channel.channel === "meta_lead_form";
  const arrived = connection.leads?.testArrivedAt;
  return (
    <div className="grid gap-3.5 sm:grid-cols-2">
      <Field label="Meta ad account" hint="Meta charges this account directly.">
        <Select value={channel.account?.id ?? null} disabled={editing.busy} onValueChange={(accountId) => (accountId ? set({ accountId }) : undefined)} options={connection.accounts.map((a) => ({ value: a.id, label: `${a.name || "Ad account"} (${a.masked})` }))} />
      </Field>
      <Field label="Runs as this Page">
        <Select value={channel.page?.id ?? null} disabled={editing.busy} onValueChange={(pageId) => (pageId ? set({ pageId }) : undefined)} options={connection.pages.map((p) => ({ value: p.id, label: p.name }))} />
      </Field>
      {page?.instagramId ? (
        <label className="flex min-h-11 items-center gap-2.5 text-sm font-medium text-strong sm:col-span-2">
          <input type="checkbox" className="size-4.5 accent-brand-500" checked={channel.page?.instagramUsed ?? false} disabled={editing.busy} onChange={(event) => set({ instagramId: event.target.checked ? page.instagramId! : "" })} />
          Also show it on Instagram as @{page.instagram}
        </label>
      ) : (
        <p className="text-sm text-muted-foreground sm:col-span-2">This Page has no Instagram account linked. The ad runs on Facebook, which is enough.</p>
      )}
      {form ? (
        <>
          <Field label="Instant form" hint="Published on your Page in Meta. Selestial uses it as it is.">
            <Select value={channel.form?.id ?? null} placeholder={connection.forms.length ? "Choose one" : "None published"} disabled={editing.busy || !connection.forms.length} onValueChange={(formId) => (formId ? set({ formId }) : undefined)} options={connection.forms.map((f) => ({ value: f.id, label: f.name }))} />
          </Field>
          <div className="grid content-end gap-1.5">
            <Button
              variant="outline"
              loading={busy}
              disabled={!channel.form}
              className="max-sm:h-11"
              onClick={() =>
                void run(async () => {
                  await test({ companyId, formId: channel.form!.id });
                  setSent(true);
                })
              }
            >
              Send a test lead
            </Button>
            <p aria-live="polite" className="text-sm text-muted-foreground">
              {arrived ? "The test lead arrived." : sent || connection.leads?.testSentAt ? "Sent. Waiting for it to come back." : "It proves leads reach Sales. Nobody is contacted."}
            </p>
          </div>
        </>
      ) : null}
      {connection.canConnect ? (
        <button type="button" disabled={busy} onClick={() => void run(() => disconnect({ companyId }))} className="min-h-9 justify-self-start text-sm font-medium text-muted-foreground underline-offset-2 hover:text-strong hover:underline focus-visible:outline-2 focus-visible:outline-brand-500 max-sm:min-h-11 sm:col-span-2">
          Disconnect Meta
        </button>
      ) : null}
      <FormError message={error} />
    </div>
  );
}

/** Back from Meta's own page: the Owner who started says which account and Page. Everyone else sees nothing. */
export function MetaReturn({ launch }: { launch?: Launch }) {
  const { companyId } = useCompany();
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const token = params.get("pending");
  const outcome = params.get("meta");
  const pending = useQuery(api.marketingMetaAds.pending, token ? { companyId, token } : "skip");
  const confirm = useMutation(api.marketingMetaAds.confirmConnect);
  const { busy, error, run } = useRun();
  const [chosen, setChosen] = useState<{ accountId?: string; pageId?: string }>({});
  if (!outcome) return null;
  const close = () => router.replace(`${pathname}?step=${launch ? "review" : "what"}`);
  const words: Record<string, string> = { declined: "You closed Meta's page before allowing it. Nothing was connected.", expired: "That took too long, so nothing was connected. Connect Meta again.", no_permission: "Meta didn't grant everything running ads needs. Connect again and leave every permission on.", failed: "Meta couldn't be connected just now. Nothing changed. Try again." };
  if (outcome !== "confirm")
    return (
      <div role="status" className={cn(card, "mb-5 flex flex-wrap items-center justify-between gap-3")}>
        <p className="text-sm font-medium text-strong">{words[outcome] ?? words.failed}</p>
        <Button size="sm" variant="outline" onClick={close} className="max-sm:h-11">
          OK
        </Button>
      </div>
    );
  if (pending === undefined) return null;
  if (pending === null) return <p className={cn(card, "mb-5 text-sm")}>That Meta sign-in isn&apos;t waiting any more. Connect Meta again.</p>;
  const accountId = chosen.accountId ?? (pending.accounts.length === 1 ? pending.accounts[0].id : undefined);
  const pageId = chosen.pageId ?? (pending.pages.length === 1 ? pending.pages[0].id : undefined);
  return (
    <section aria-labelledby="meta-confirm" className={cn(card, "mb-5 grid gap-4 border-brand-500 ring-2 ring-brand-500/40")}>
      <div>
        <h2 id="meta-confirm" className="text-lg font-semibold tracking-[-0.02em] text-strong">
          {pending.person} signed in to Meta
        </h2>
        <p className="text-sm text-muted-foreground">Choose what to use for ads. Nothing is made or spent by connecting.</p>
      </div>
      <div className="grid gap-3.5 sm:grid-cols-2">
        <Field label="Ad account">
          <Select value={accountId ?? null} placeholder="Choose one" onValueChange={(v) => setChosen((c) => ({ ...c, accountId: v ?? undefined }))} options={pending.accounts.map((a) => ({ value: a.id, label: `${a.name || "Ad account"} (${a.masked})` }))} />
        </Field>
        <Field label="Facebook Page">
          <Select value={pageId ?? null} placeholder="Choose one" onValueChange={(v) => setChosen((c) => ({ ...c, pageId: v ?? undefined }))} options={pending.pages.map((p) => ({ value: p.id, label: p.name }))} />
        </Field>
      </div>
      <Button variant="primary" loading={busy} disabled={!accountId || !pageId} className="justify-self-start max-sm:h-11 max-sm:w-full" onClick={() => void run(async () => (await confirm({ companyId, token: token!, accountId: accountId!, pageId: pageId! }), true)).then((ok) => (ok ? close() : undefined))}>
        Use these
      </Button>
      <FormError message={error} />
    </section>
  );
}
