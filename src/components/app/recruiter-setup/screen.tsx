"use client";

import { useQuery } from "convex/react";
import Link from "next/link";
import { useCallback, useRef, useState } from "react";

import { AgentAvatar } from "@/components/app/agent";
import { useCompany } from "@/components/app/company";
import { ArrowLeft, ChevronRight, Eye, Lock } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Sheet, SheetPopup } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import { ApplicationPreview } from "./application-preview";
import { BriefPreview } from "./brief-preview";
import { Conversation } from "./conversation";
import { ControlsPreview } from "./controls-preview";
import { MessagesPreview } from "./messages-preview";
import { RolePreview } from "./role-preview";
import { savedWords, StatusBadge, TAB_LABELS, useIsDesktop, useLocalNumber, type Setup, type Tab } from "./shared";

const TABS: Tab[] = ["role", "application", "messages", "controls", "brief"];

/** Which preview matters most right now: the role until it can be published, then the brief. Used once, to open. */
function defaultTab(setup: Setup | null): Tab {
  if (!setup?.role) return "role";
  if (setup.readiness.canPublish || setup.role.status !== "draft") return "brief";
  return "role";
}

function PreviewTabs({ setup, owner, ask, tab, setTab, updated }: { setup: Setup; owner: boolean; ask: (text: string) => void; tab: Tab; setTab: (tab: Tab) => void; updated: Set<Tab> }) {
  const list = useRef<HTMLDivElement>(null);
  const move = (event: React.KeyboardEvent, index: number) => {
    const next = event.key === "ArrowRight" ? index + 1 : event.key === "ArrowLeft" ? index - 1 : event.key === "Home" ? 0 : event.key === "End" ? TABS.length - 1 : null;
    if (next === null) return;
    event.preventDefault();
    const to = TABS[(next + TABS.length) % TABS.length];
    setTab(to);
    list.current?.querySelector<HTMLButtonElement>(`#tab-${to}`)?.focus();
  };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div ref={list} role="tablist" aria-label="Preview" className="flex gap-1 overflow-x-auto border-b border-border px-3 pt-2">
        {TABS.map((id, index) => (
          <button
            key={id}
            id={`tab-${id}`}
            role="tab"
            type="button"
            aria-selected={tab === id}
            aria-controls="preview-panel"
            tabIndex={tab === id ? 0 : -1}
            onClick={() => setTab(id)}
            onKeyDown={(event) => move(event, index)}
            className={cn("relative -mb-px whitespace-nowrap rounded-t-lg border-b-2 px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-brand-500", tab === id ? "border-brand-500 bg-brand-950 text-brand-300" : "border-transparent text-muted-foreground hover:text-strong")}
          >
            {TAB_LABELS[id]}
            {updated.has(id) && tab !== id ? (
              <>
                <span className="absolute right-1 top-1.5 size-1.5 rounded-full bg-brand-9500" aria-hidden />
                <span className="sr-only"> (updated)</span>
              </>
            ) : null}
          </button>
        ))}
      </div>
      <div id="preview-panel" role="tabpanel" aria-labelledby={`tab-${tab}`} className="min-h-0 flex-1 overflow-y-auto px-4 py-4">
        <div className="mx-auto max-w-2xl">
          {tab === "role" ? <RolePreview setup={setup} owner={owner} ask={ask} /> : null}
          {tab === "application" ? <ApplicationPreview setup={setup} ask={ask} goTab={setTab} /> : null}
          {tab === "messages" ? <MessagesPreview setup={setup} owner={owner} ask={ask} /> : null}
          {tab === "controls" ? <ControlsPreview setup={setup} owner={owner} /> : null}
          {tab === "brief" ? <BriefPreview setup={setup} owner={owner} goTab={setTab} ask={ask} /> : null}
        </div>
      </div>
    </div>
  );
}

const KIND_TAB: Record<string, Tab> = { role: "role", application: "application", messages: "messages", preferences: "messages", publish: "brief" };

/** The Recruiter setup workspace: conversation beside a live preview of the real records. */
export function RecruiterSetupScreen() {
  const { companyId, role: memberRole } = useCompany();
  const data = useQuery(api.recruiterSetup.workspace, { companyId });
  const desktop = useIsDesktop();
  const [split, setSplit] = useLocalNumber("selestial.recruiter-setup.split", 40);
  const [tab, setTab] = useState<Tab | null>(null);
  const [sheet, setSheet] = useState(false);
  const [seed, setSeed] = useState<{ text: string; n: number } | null>(null);
  const [updated, setUpdated] = useState<Set<Tab>>(new Set());
  const [announce, setAnnounce] = useState("");
  const grid = useRef<HTMLDivElement>(null);

  const setup = data?.setup ?? null;
  const owner = memberRole === "owner";
  const active = tab ?? defaultTab(setup);
  const ask = useCallback((text: string) => setSeed((prev) => ({ text, n: (prev?.n ?? 0) + 1 })), []);
  const openTab = useCallback((next: Tab) => { setTab(next); setUpdated((prev) => { const copy = new Set(prev); copy.delete(next); return copy; }); }, []);

  // A change made anywhere (chat, the preview, another screen) marks its tab "updated" and is announced once, politely.
  // Worked out while rendering, from the newest change, so no effect has to set state.
  const latest = setup?.changes[0];
  const latestId = latest ? String(latest.changeId) : null;
  const [seenChange, setSeenChange] = useState<string | null | undefined>(undefined);
  if (latestId !== seenChange && setup) {
    setSeenChange(latestId);
    if (seenChange !== undefined && latest) {
      const target = KIND_TAB[latest.kind] ?? "role";
      if (target !== active) setUpdated((prev) => new Set(prev).add(target));
      setAnnounce(`${latest.via !== "controls" ? "Recruiter" : "You"} changed: ${latest.summary.join(", ")}`);
    }
  }

  const drag = (event: React.PointerEvent) => {
    const box = grid.current?.getBoundingClientRect();
    if (!box) return;
    (event.target as HTMLElement).setPointerCapture(event.pointerId);
    const onMove = (move: PointerEvent) => setSplit(Math.min(60, Math.max(28, ((move.clientX - box.left) / box.width) * 100)));
    const onUp = () => { window.removeEventListener("pointermove", onMove); window.removeEventListener("pointerup", onUp); };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  };

  if (data === undefined) {
    return (
      <div className="grid gap-3 p-2" aria-busy="true" aria-label="Opening your setup">
        <Skeleton className="h-12 w-72" />
        <Skeleton className="h-64 w-full" />
      </div>
    );
  }
  if (!data.access.ok) {
    return (
      <div className="mx-auto mt-10 max-w-md rounded-2xl border border-border bg-card p-6 text-center">
        <Lock className="mx-auto size-6 text-muted-foreground" aria-hidden />
        <p className="mt-2 text-base font-semibold text-strong">Recruiter isn&apos;t part of your plan</p>
        <p className="mt-1 text-sm text-muted-foreground">{data.access.message}</p>
        <Button className="mt-4" variant="outline" render={<Link href="/app/settings/billing" />}>
          See plans
        </Button>
      </div>
    );
  }
  if (!owner) {
    return (
      <div className="mx-auto mt-10 max-w-md rounded-2xl border border-border bg-card p-6 text-center">
        <p className="text-base font-semibold text-strong">The Owner sets up Recruiter</p>
        <p className="mt-1 text-sm text-muted-foreground">Roles, pay, publishing and what Recruiter may do on its own are the Owner&apos;s. You can still see roles and applicants in Recruiter.</p>
        <Button className="mt-4" variant="outline" render={<Link href="/app/agents/recruiter" />}>
          Back to Recruiter
        </Button>
      </div>
    );
  }

  const roleItem = setup?.readiness.items.find((item) => item.key === "role");
  const status = roleItem?.status ?? "not_started";
  const hasPreview = Boolean(setup?.role);
  const header = (
    <header className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-2.5">
      <Link href="/app/agents/recruiter" aria-label="Back to Recruiter" className="text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
        <ArrowLeft className="size-4" aria-hidden />
      </Link>
      <AgentAvatar agent="recruiter" size="md" />
      <div className="min-w-0 flex-1">
        <h1 className="truncate font-heading text-base tracking-tight text-strong">Recruiter</h1>
        <p className="truncate text-xs text-muted-foreground">{setup?.role?.title || "No hiring role yet"}{setup ? ` · ${savedWords(setup.updatedAt)}` : ""}</p>
      </div>
      <span className={desktop ? "" : "hidden sm:inline-flex"}>
        <StatusBadge status={status} label={roleItem?.words} />
      </span>
      {hasPreview && !desktop ? (
        <Button size="sm" variant="outline" onClick={() => setSheet(true)}>
          <Eye aria-hidden /> Preview
        </Button>
      ) : null}
    </header>
  );

  // On a phone the preview is a compact card in the conversation that opens a full-height sheet.
  const compactCard =
    hasPreview && !desktop && setup ? (
      <button type="button" onClick={() => setSheet(true)} className="flex items-center gap-3 rounded-xl border border-brand-500/25 bg-brand-950/60 px-3.5 py-3 text-left focus-visible:outline-2 focus-visible:outline-brand-500">
        <span className="min-w-0 flex-1">
          <span className="block text-sm font-semibold text-strong">{setup.role!.title || "Your hiring role"}</span>
          <span className="block text-xs text-muted-foreground">
            {setup.readiness.items.filter((item) => ["ready", "published"].includes(item.status)).length} of {setup.readiness.items.length} parts ready · {roleItem?.words}
          </span>
        </span>
        <span className="inline-flex items-center text-xs font-medium text-brand-300">
          Open preview <ChevronRight className="size-4" aria-hidden />
        </span>
      </button>
    ) : null;

  const conversation = <Conversation data={data} setup={setup} seed={seed} preview={compactCard} />;
  const previews = setup ? <PreviewTabs setup={setup} owner={owner} ask={(text) => { ask(text); setSheet(false); }} tab={active} setTab={openTab} updated={updated} /> : null;

  return (
    <div className="-mb-[calc(var(--app-dock-clearance)+var(--app-bottom-bar))] flex h-[calc(100dvh-var(--app-chrome-height)-var(--app-nav-bar)-1.5rem)] min-h-[34rem] flex-col overflow-hidden rounded-2xl border border-border bg-background">
      <p className="sr-only" role="status" aria-live="polite">
        {announce}
      </p>
      {header}
      <div ref={grid} className="flex min-h-0 flex-1">
        {desktop && hasPreview ? (
          <>
            <div className="flex min-w-0 flex-col" style={{ width: `${split}%` }}>
              {conversation}
            </div>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize conversation and preview"
              aria-valuemin={28}
              aria-valuemax={60}
              aria-valuenow={Math.round(split)}
              tabIndex={0}
              onPointerDown={drag}
              onKeyDown={(event) => {
                if (event.key === "ArrowLeft") setSplit(Math.max(28, split - 2));
                if (event.key === "ArrowRight") setSplit(Math.min(60, split + 2));
              }}
              className="w-1.5 shrink-0 cursor-col-resize bg-border/60 transition-colors hover:bg-brand-9500/50 focus-visible:bg-brand-9500 focus-visible:outline-none motion-reduce:transition-none"
            />
            <div className="flex min-w-0 flex-1 flex-col bg-muted/20">{previews}</div>
          </>
        ) : (
          <div className="flex min-w-0 flex-1 flex-col">{conversation}</div>
        )}
      </div>
      {!desktop && hasPreview ? (
        <Sheet open={sheet} onOpenChange={setSheet}>
          <SheetPopup side="bottom" className="h-[100dvh] max-h-none">
            <div className="flex h-full min-h-0 flex-col bg-background">
              <div className="flex items-center gap-2 border-b border-border px-3 py-2">
                <Button size="sm" variant="ghost" onClick={() => setSheet(false)}>
                  <ArrowLeft aria-hidden /> Back to the conversation
                </Button>
              </div>
              {previews}
            </div>
          </SheetPopup>
        </Sheet>
      ) : null}
    </div>
  );
}
