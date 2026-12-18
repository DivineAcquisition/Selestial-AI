"use client";

/**
 * Results › Connections: where reported results come from. Reading is read only: Selestial reads spend, clicks, the
 * platform's lead count and each campaign's status. Changes to campaigns Selestial created go through
 * marketing/execution.tsx and the server's checks, never through this view. When a
 * platform isn't connected (or Meta hasn't approved Selestial yet), results are entered by hand or imported from a
 * file, and they are labelled that way.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, useRun } from "@/components/app/form";
import { useNow } from "@/components/app/use-now";
import { CheckCircle2, ExternalLink, RotateCcw, ShieldCheck } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { longDay, whenLabel } from "@/lib/app/format";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { ImportLeads } from "./leads";

type Connections = FunctionReturnType<typeof api.marketingResults.connections>;

const META_OUTCOME: Record<string, string> = {
  failed: "Meta didn't finish connecting, so nothing was connected. Try again, or enter results by hand.",
  declined: "Meta wasn't allowed to share results, so nothing was connected.",
  expired: "That Meta sign-in took too long or was already used. Start again.",
  no_permission: "Meta didn't grant permission to read ads (ads_read), so nothing was kept. Start again and allow it.",
};

export function ConnectionsView() {
  const { companyId } = useCompany();
  const params = useSearchParams();
  const data = useStableQuery(api.marketingResults.connections, { companyId });
  const outcome = params.get("meta");
  const pending = outcome === "confirm" ? params.get("pending") : null;
  if (!data)
    return (
      <div className="grid gap-3" aria-busy="true" aria-label="Loading connections">
        <Skeleton className="h-32 rounded-2xl" />
        <Skeleton className="h-32 rounded-2xl" />
      </div>
    );
  return (
    <div className="grid gap-4">
      <p className="flex items-start gap-2 rounded-xl border border-border bg-muted/40 px-3.5 py-2.5 text-sm text-muted-foreground">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-strong" aria-hidden />
        <span>Read only. Selestial reads spend, clicks, the platform&apos;s own lead count and each campaign&apos;s status for the campaigns you recorded as launched. Reading never changes anything in your ad accounts. Campaigns Selestial created are run from each campaign&apos;s own page, under Agent Controls and the Owner&apos;s ad-spend authorization.</span>
      </p>
      {pending ? <MetaConfirm token={pending} /> : outcome && META_OUTCOME[outcome] ? <p className="rounded-xl border border-warning/40 bg-warning/5 px-3.5 py-3 text-sm text-strong">{META_OUTCOME[outcome]}</p> : null}
      <div className="grid gap-4 lg:grid-cols-2">
        <GoogleCard data={data} />
        <MetaCard data={data} />
      </div>
      <section aria-labelledby="by-hand" className="rounded-2xl border border-border bg-card p-4">
        <h3 id="by-hand" className="text-sm font-semibold text-strong">
          Google Local Services Ads, organic posts, and anything not connected
        </h3>
        <p className="mt-1 text-sm text-muted-foreground">Enter a day&apos;s spend, clicks and leads by hand, or import the results file you download from Ads Manager or Google Ads, on the campaign&apos;s Results tab. Those rows are labelled as entered by hand or imported, and a platform&apos;s own read replaces neither.</p>
        {data.canImport ? (
          <div className="mt-3 max-w-xl">
            <ImportLeads />
          </div>
        ) : null}
      </section>
      <ReadNow canRead={data.canRead} />
    </div>
  );
}

function GoogleCard({ data }: { data: Connections }) {
  const g = data.google;
  return (
    <section aria-labelledby="google-ads" className="grid content-start gap-2 rounded-2xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 id="google-ads" className="text-sm font-semibold text-strong">
          Google Ads
        </h3>
        <span className="text-xs font-medium text-muted-foreground">{!g.available ? "Not available on this deployment" : g.connected ? (g.accounts.some((a) => a.verified) ? "Connected, read only" : "Connected, no ad account confirmed") : "Not connected"}</span>
      </div>
      {g.connected && g.accounts.length ? (
        <ul className="grid gap-1 text-sm">
          {g.accounts.map((a) => (
            <li key={a.id} className="flex items-center gap-1.5">
              {a.verified ? <CheckCircle2 className="size-3.5 text-success-foreground" aria-hidden /> : null}
              <span className="text-strong">{a.label || a.id}</span> <span className="text-xs text-muted-foreground">{a.id}</span>
            </li>
          ))}
        </ul>
      ) : null}
      <p className="text-xs text-muted-foreground">Google&apos;s permission can&apos;t be limited to reading. Selestial&apos;s code reads here, and changes only campaigns Selestial created, from each campaign&apos;s own page. If you never want that, give the Google user you connect Read only access to the ad account in Google Ads.</p>
      {data.canConnect && g.available ? (
        <Button size="sm" variant="outline" className="justify-self-start" render={<a href="/app/settings/integrations?tool=ads" />}>
          {g.connected ? "Manage in Connected apps" : "Connect in Connected apps"}
        </Button>
      ) : null}
    </section>
  );
}

function MetaCard({ data }: { data: Connections }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const start = useMutation(api.marketingMeta.startConnect);
  const choose = useMutation(api.marketingMeta.chooseAccount);
  const disconnect = useMutation(api.marketingMeta.disconnect);
  const { busy, error, run } = useRun();
  const m = data.meta;
  const connected = m.status === "connected" || m.status === "needs_attention";
  const state = !m.available ? "Not available on this deployment" : m.status === "connected" ? "Connected, read only" : m.status === "needs_attention" ? "Needs attention" : "Not connected";
  return (
    <section aria-labelledby="meta-ads" className="grid content-start gap-2 rounded-2xl border border-border bg-card p-4">
      <div className="flex items-center justify-between gap-2">
        <h3 id="meta-ads" className="text-sm font-semibold text-strong">
          Meta (Facebook and Instagram ads)
        </h3>
        <span className="text-xs font-medium text-muted-foreground">{state}</span>
      </div>
      {connected ? (
        <>
          <p className="text-sm text-muted-foreground">
            Signed in as <span className="font-medium text-strong">{m.person ?? "a Meta user"}</span>
            {m.lastReadAt && now ? `. Last read ${whenLabel(m.lastReadAt, now, timezone)}` : ". Not read yet"}
            {m.expiresAt ? `. Access lasts until ${longDay(m.expiresAt, timezone)}.` : "."}
          </p>
          {m.problem ? <p className="rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-sm text-strong">{m.problem}</p> : null}
          {data.canConnect && m.accounts.length > 1 ? (
            <Field label="Ad account">
              <Select value={m.accountId} onValueChange={(accountId) => accountId && void run(() => choose({ companyId, accountId }))} options={m.accounts.map((a) => ({ value: a.id, label: `${a.name || a.id} (${a.id})` }))} />
            </Field>
          ) : m.accountId ? (
            <p className="text-xs text-muted-foreground">Ad account {m.accounts.find((a) => a.id === m.accountId)?.name ?? ""} ({m.accountId})</p>
          ) : null}
        </>
      ) : (
        <p className="text-sm text-muted-foreground">Asks Meta only for permission to read ads (ads_read). Meta must approve Selestial for this before it works for your business; until then, import the results file from Ads Manager.</p>
      )}
      <div className="flex flex-wrap gap-2">
        {data.canConnect && m.available ? (
          <Button
            size="sm"
            variant={connected ? "outline" : "default"}
            loading={busy}
            onClick={() =>
              void run(async () => {
                const { url } = await start({ companyId, returnTo: window.location.origin });
                window.location.assign(url);
              })
            }
          >
            {connected ? (
              <>
                <RotateCcw className="size-4" aria-hidden /> Reconnect
              </>
            ) : (
              <>
                <ExternalLink className="size-4" aria-hidden /> Connect Meta to read results
              </>
            )}
          </Button>
        ) : null}
        {data.canConnect && connected ? (
          <Button size="sm" variant="ghost" loading={busy} onClick={() => void run(() => disconnect({ companyId }))}>
            Disconnect
          </Button>
        ) : null}
      </div>
      {!data.canConnect ? <p className="text-xs text-muted-foreground">The Owner connects ad accounts.</p> : null}
      <FormError message={error} />
    </section>
  );
}

/** Back from Meta: the Owner who started sees who signed in and picks the ad account. Nothing is read before this. */
function MetaConfirm({ token }: { token: string }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const pending = useQuery(api.marketingMeta.pending, { companyId, token });
  const confirm = useMutation(api.marketingMeta.confirmConnect);
  const cancel = useMutation(api.marketingMeta.cancelConnect);
  const { busy, error, run } = useRun();
  const [accountId, setAccountId] = useState<string | null>(null);
  const done = () => router.replace("/app/agents/marketing/results?view=connections", { scroll: false });
  if (pending === undefined) return <Skeleton className="h-28 rounded-2xl" />;
  if (pending === null) return <p className="rounded-xl border border-warning/40 bg-warning/5 px-3.5 py-3 text-sm text-strong">That Meta sign-in isn&apos;t waiting any more, or it was started by someone else. Nothing was connected.</p>;
  const chosen = accountId ?? (pending.accounts.length === 1 ? pending.accounts[0].id : null);
  return (
    <section aria-labelledby="meta-confirm" className="grid gap-3 rounded-2xl border border-brand-500/40 bg-brand-500/[0.04] p-4">
      <h3 id="meta-confirm" className="text-sm font-semibold text-strong">
        Confirm the Meta connection
      </h3>
      <p className="text-sm text-muted-foreground">
        Signed in as <span className="font-medium text-strong">{pending.person || "a Meta user"}</span>, with permission to read ads only. Choose the ad account your campaigns run in.
      </p>
      {pending.accounts.length ? (
        <Field label="Ad account">
          <Select value={chosen} onValueChange={setAccountId} options={pending.accounts.map((a) => ({ value: a.id, label: `${a.name || a.id} (${a.id})` }))} placeholder="Choose an ad account" />
        </Field>
      ) : (
        <p className="text-sm text-strong">Meta listed no ad accounts this person can read. Sign in as someone with access to the ad account, or import results from Ads Manager.</p>
      )}
      <FormError message={error} />
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={!chosen}
          loading={busy}
          onClick={() =>
            void run(async () => {
              await confirm({ companyId, token, accountId: chosen! });
              done();
            })
          }
        >
          Connect, read only
        </Button>
        <Button
          size="sm"
          variant="ghost"
          loading={busy}
          onClick={() =>
            void run(async () => {
              await cancel({ companyId, token });
              done();
            })
          }
        >
          Not this account
        </Button>
      </div>
    </section>
  );
}

/** Reads every launched campaign's results now instead of waiting for the next read. Read-only calls only. */
export function ReadNow({ canRead, campaignId }: { canRead: boolean; campaignId?: Id<"marketingCampaigns"> }) {
  const { companyId } = useCompany();
  const read = useMutation(api.marketingResults.readNow);
  const { busy, error, run } = useRun();
  const [outcome, setOutcome] = useState<{ google: number; meta: number; skipped: string[] } | null>(null);
  if (!canRead) return null;
  return (
    <div className="grid gap-2">
      <Button size="sm" variant="outline" className="justify-self-start" loading={busy} onClick={() => void run(async () => setOutcome(await read({ companyId, ...(campaignId ? { campaignId } : {}) })))}>
        <RotateCcw className="size-4" aria-hidden /> Read results now
      </Button>
      {outcome ? (
        <div role="status" className="grid gap-1 text-xs text-muted-foreground">
          {outcome.google || outcome.meta ? <p>Reading {outcome.google + outcome.meta} campaign{outcome.google + outcome.meta === 1 ? "" : "s"}. Results appear here in a minute.</p> : null}
          {outcome.skipped.map((line) => (
            <p key={line}>{line}</p>
          ))}
          {!outcome.google && !outcome.meta && !outcome.skipped.length ? <p>No launched campaign has an ad platform campaign id to read. Add it to the launch record.</p> : null}
        </div>
      ) : null}
      <FormError message={error} />
    </div>
  );
}
