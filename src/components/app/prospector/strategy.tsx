"use client";

/**
 * Adjust strategy: everything Prospector's onboarding set, plus the advanced controls. A change that only narrows
 * (fewer industries, a lower limit, a slower pace) applies at once. A change that widens targeting, spending or
 * sending comes back as a preview of exactly what it widens, and applies only when the Owner confirms it.
 */
import { useMutation } from "convex/react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { PageHeader, Panel } from "@/components/app/shell";
import { ArrowLeft, Check, Lock, Plug, Save, Unplug } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../convex/_generated/api";
import { ProspectorOnboarding } from "./onboarding";
import { Note, PROSPECTOR_PATH, type Onboarding } from "./shared";
import { argsOf, draftFrom, StrategyFields, type ProviderView, type StrategyDraft } from "./strategy-form";

/** What Apollo's return to this page means, in words (convex/prospectorProviders.ts afterApollo). */
const APOLLO_RESULT: Record<string, { tone: "info" | "warning"; words: string }> = {
  connected: { tone: "info", words: "Apollo is connected. Turn it on below and save to let Prospector search it; its searches use your Apollo credits." },
  declined: { tone: "warning", words: "Apollo wasn't connected: access was declined on Apollo's page." },
  expired: { tone: "warning", words: "That connection link expired, or was started by someone who is no longer the Owner. Start again." },
  failed: { tone: "warning", words: "Apollo couldn't be connected. Nothing was stored. Try again shortly." },
};

const LEAD = "What Prospector approaches, how it writes and what it may spend.";

export function ProspectorStrategyScreen() {
  const { companyId } = useCompany();
  const onboarding = useStableQuery(api.prospector.onboarding, { companyId });
  if (!onboarding) {
    return (
      <>
        <PageHeader title="Adjust strategy" lead={LEAD} />
        <div className="grid gap-5" aria-busy="true" aria-label="Loading Prospector's strategy">
          <Skeleton className="h-96 rounded-2xl" />
        </div>
      </>
    );
  }
  if (onboarding.status !== "active") return <ProspectorOnboarding />;
  return <Strategy onboarding={onboarding} />;
}

function Strategy({ onboarding }: { onboarding: Onboarding }) {
  const { companyId } = useCompany();
  const adjust = useMutation(api.prospector.adjustStrategy);
  const startApollo = useMutation(api.prospectorProviders.startApollo);
  const disconnectApollo = useMutation(api.prospectorProviders.disconnectApollo);
  const params = useSearchParams();
  const returned = params.get("provider") === "apollo" ? APOLLO_RESULT[params.get("result") ?? ""] : undefined;
  const { busy, error, run } = useRun();
  const [draft, setDraft] = useState<StrategyDraft>(() => draftFrom(onboarding));
  const [preview, setPreview] = useState<string[] | null>(null);
  const [saved, setSaved] = useState(false);
  const canEdit = onboarding.canManage;

  const change = (next: StrategyDraft) => {
    setDraft(next);
    setPreview(null);
    setSaved(false);
  };
  const sourceAction = (view: ProviderView) => {
    if (view.provider !== "apollo" || !onboarding.isOwner) return null;
    if (view.state === "connected")
      return (
        <div className="mt-2 flex justify-end">
          <Button
            size="xs"
            variant="ghost"
            loading={busy}
            onClick={() =>
              void run(async () => {
                await disconnectApollo({ companyId });
                setDraft((d) => ({ ...d, sources: { ...d.sources, apollo: false } }));
              })
            }
          >
            <Unplug className="size-3.5" aria-hidden /> Disconnect Apollo
          </Button>
        </div>
      );
    if (!view.connectable) return null;
    return (
      <div className="mt-2 flex justify-end">
        <Button
          size="xs"
          variant="outline"
          loading={busy}
          onClick={() =>
            void run(async () => {
              const { url } = await startApollo({ companyId, returnTo: window.location.origin });
              window.location.assign(url);
            })
          }
        >
          <Plug className="size-3.5" aria-hidden /> Connect your Apollo account
        </Button>
      </div>
    );
  };
  const submit = (confirmWidening: boolean) =>
    run(async () => {
      const result = await adjust({ companyId, ...argsOf(draft), ...(confirmWidening ? { confirmWidening: true } : {}) });
      if (result.applied) {
        setPreview(null);
        setSaved(true);
      } else setPreview(result.preview);
    });

  return (
    <>
      <PageHeader
        title="Adjust strategy"
        lead={LEAD}
        crumbs={[{ label: "Prospector", href: PROSPECTOR_PATH }, { label: "Adjust strategy" }]}
        actions={
          <Button variant="ghost" size="sm" render={<Link href={PROSPECTOR_PATH} />}>
            <ArrowLeft className="size-4" aria-hidden /> Overview
          </Button>
        }
      />
      <div className="grid gap-5">
        {onboarding.sentence ? <p className="rounded-xl border border-brand-500/30 bg-brand-500/[0.05] px-4 py-3 text-sm leading-relaxed text-strong">{onboarding.sentence}</p> : null}
        {returned ? <Note tone={returned.tone}>{returned.words}</Note> : null}
        {!canEdit ? <Note>Only an Owner or a manager can change Prospector&apos;s strategy, and only the Owner can widen it.</Note> : null}

        <Panel title="Strategy">
          <StrategyFields onboarding={onboarding} draft={draft} onChange={change} full readOnly={!canEdit} sourceAction={sourceAction} />
        </Panel>

        <p className="text-sm text-muted-foreground">
          How much Prospector may do on its own, its daily allowance and its pause are in{" "}
          <Link className="font-medium text-brand-300 hover:underline" href="/app/settings/agents">
            Agent Controls
          </Link>
          .
        </p>

        {canEdit ? (
          <div className="sticky bottom-4 z-10 grid gap-3 rounded-2xl border border-border bg-card/95 p-4 shadow-lg backdrop-blur supports-[backdrop-filter]:bg-card/80">
            {preview ? (
              <div className="grid gap-2">
                <p className="text-sm font-medium text-strong">This widens what Prospector may do:</p>
                <ul className="grid gap-1 text-sm text-foreground">
                  {preview.map((line) => (
                    <li key={line} className="flex items-start gap-2">
                      <span aria-hidden className="mt-2 size-1.5 shrink-0 rounded-full bg-brand-400" />
                      {line}
                    </li>
                  ))}
                </ul>
                {onboarding.isOwner ? (
                  <div className="flex flex-wrap justify-end gap-2">
                    <Button variant="ghost" size="sm" onClick={() => setPreview(null)}>
                      Keep editing
                    </Button>
                    <Button size="sm" loading={busy} onClick={() => void submit(true)}>
                      <Lock className="size-4" aria-hidden /> Confirm these changes
                    </Button>
                  </div>
                ) : (
                  <p className="text-sm text-muted-foreground">Only the Owner can confirm a wider strategy.</p>
                )}
              </div>
            ) : (
              <div className="flex flex-wrap items-center justify-between gap-3">
                <p className="text-sm text-muted-foreground">{saved ? "Saved. Prospector uses the new strategy from its next step." : "Narrowing applies at once. Widening is shown to you first."}</p>
                <Button size="sm" loading={busy} onClick={() => void submit(false)}>
                  {saved ? <Check className="size-4" aria-hidden /> : <Save className="size-4" aria-hidden />} Save changes
                </Button>
              </div>
            )}
            <FormError message={error} />
          </div>
        ) : null}
      </div>
    </>
  );
}
