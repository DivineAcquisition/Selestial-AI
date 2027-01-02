"use client";

/**
 * Chat's own page: the history beside one conversation, and at most one side column (a document, a plan, or what an agent
 * is preparing). The app's own sidebar stays where it is, folded to its strip while Chat is open (sidebar-state.tsx). When
 * the person unfolds it, or on a narrow screen, the history opens over the page instead, so there are never two lists side
 * by side.
 */
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { createContext, lazy, Suspense, useContext, useEffect, useLayoutEffect, useRef, useState } from "react";

import type { ThreadView } from "@/components/app/agent-chat/run";
import { ChatBoundary } from "@/components/app/chat/boundary";
import { useChat } from "@/components/app/chat/chat-context";
import { ConversationMenu, usePin, type Subject } from "@/components/app/chat/hub/menu";
import { History } from "@/components/app/chat/hub/history";
import { Face, nameOf, useRecipients, type Who } from "@/components/app/chat/hub/recipients";
import { DocumentWorkspace } from "@/components/app/chat/workspace";
import { mayUse, useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { PlanWorkspace } from "@/components/app/plans/plan-workspace";
import { useSidebarCollapse } from "@/components/app/sidebar-state";
import { ArrowLeft, HistoryIcon, Lock, PinIcon, Plus, Users, X } from "@/components/icons";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { threadSlot } from "@/lib/app/chat/drafts";
import { chatLink, CHAT_ROOT, isChatPath, isRecipient, returnPath, type Recipient } from "@/lib/app/chat/links";
import { breadcrumbsFor } from "@/lib/app/navigation-helpers";
import { workspaceHref } from "@/lib/app/sales-workspace";
import { cn } from "@/lib/utils";

import { outsideAreaWords } from "../../../../../convex/lib/areas";

const Application = lazy(() => import("@/components/app/agent-workspace/application"));
const Estimate = lazy(() => import("@/components/app/agent-workspace/estimate"));

type Preview = { threadId: string; title: string } & ({ kind: "application"; reference: NonNullable<ThreadView["recruiting"]> } | { kind: "estimate"; draftId: NonNullable<NonNullable<ThreadView["selling"]>["draftId"]> });
type Frame = { people: Who[] | undefined; history: { shown: boolean; inline: boolean; toggle: () => void }; preview: Preview | null; /** Wide enough to read a conversation with something beside it. */ roomy: boolean; openPreview: (preview: Preview | null) => void };
const FrameContext = createContext<Frame | null>(null);
export function useFrame(): Frame {
  const frame = useContext(FrameContext);
  if (!frame) throw new Error("Chat's screens need ChatFrame");
  return frame;
}

const railKey = (userId: string | undefined, companyId: string) => `selestial.chat-rail:${userId ?? "me"}:${companyId}`;
function railClosed(key: string): boolean {
  try {
    return window.localStorage.getItem(key) === "closed";
  } catch {
    return false;
  }
}

/** Chat's width, and how much of a phone's screen its keyboard is covering. */
function useRoom(box: React.RefObject<HTMLDivElement | null>): number {
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const node = box.current;
    if (!node) return;
    const read = () => setWidth(node.getBoundingClientRect().width);
    read();
    const seen = new ResizeObserver(read);
    seen.observe(node);
    const view = window.visualViewport;
    const keyboard = () => node.style.setProperty("--chat-keyboard", `${view && view.scale <= 1.01 ? Math.max(0, Math.round(window.innerHeight - view.height - view.offsetTop)) : 0}px`);
    keyboard();
    view?.addEventListener("resize", keyboard);
    view?.addEventListener("scroll", keyboard);
    return () => {
      seen.disconnect();
      view?.removeEventListener("resize", keyboard);
      view?.removeEventListener("scroll", keyboard);
    };
  }, [box]);
  return width;
}

function SideColumn({ inline, title, onClose, children }: { inline: boolean; title: string; onClose: () => void; children: React.ReactNode }) {
  return (
    <aside
      aria-label={title}
      className={cn("flex min-h-0 flex-col bg-card", inline ? "w-[min(34rem,42%)] shrink-0 border-l border-(--glass-line)" : "fixed inset-0 z-modal pt-[env(safe-area-inset-top)]")}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.defaultPrevented) onClose();
      }}
    >
      <ChatBoundary compact>{children}</ChatBoundary>
    </aside>
  );
}

export function ChatFrame({ children }: { children: React.ReactNode }) {
  const company = useCompany();
  const { companyId, userId } = company;
  const { support, drafts, artifactId, openArtifact, planId, openPlan } = useChat();
  const pathname = usePathname();
  const params = useSearchParams();
  const router = useRouter();
  const people = useRecipients();
  const folding = useSidebarCollapse();
  const box = useRef<HTMLDivElement>(null);
  const width = useRoom(box);
  const key = railKey(userId, companyId);
  const [closed, setClosed] = useState(() => (typeof window === "undefined" ? false : railClosed(key)));
  // A link to the list itself (/app/chats before) opens it, whatever the width.
  const asked = params.get("view") === "history";
  const wanted = params.get("with");
  const [drawer, setDrawer] = useState(asked);
  const [seenAsk, setSeenAsk] = useState(asked);
  if (asked !== seenAsk) {
    setSeenAsk(asked);
    if (asked) setDrawer(true);
  }
  const [preview, setPreview] = useState<Preview | null>(null);
  const [at, setAt] = useState(pathname);
  if (at !== pathname) {
    setAt(pathname);
    setPreview(null);
    setDrawer(asked);
  }
  // A document or plan belongs to the conversation it was opened from.
  useEffect(
    () => () => {
      openArtifact(null);
      openPlan(null);
    },
    [pathname, openArtifact, openPlan],
  );

  const side = Boolean(artifactId || planId || preview);
  // Room for the list beside a full reading column, and never beside the app's own open sidebar.
  const fits = width >= (side ? 1380 : 880) && folding?.collapsed !== false;
  const inline = fits && !closed;
  // Beside the conversation the list is already open, so a link that asked for it is answered: nothing is left to open over
  // the page later, when the list is hidden or the sidebar is unfolded.
  if (inline && drawer) setDrawer(false);
  const toggle = () => {
    if (!fits) return setDrawer((before) => !before);
    setClosed((before) => {
      try {
        window.localStorage.setItem(key, before ? "open" : "closed");
      } catch {
        // Not remembered across visits.
      }
      return !before;
    });
  };
  const roomy = width >= 1040;
  const value: Frame = { people, history: { shown: fits ? inline : drawer, inline: fits, toggle }, preview, roomy, openPreview: setPreview };
  const gone = (row: { source: "general" | "agent" | "updates"; id: string; recipient: Recipient }) => {
    const link = chatLink(row.source === "general" ? { kind: "general", id: row.id } : { kind: "agent", id: row.id });
    if (link === pathname) router.replace(CHAT_ROOT);
  };
  const list = (onOpen?: () => void, closing?: React.ReactNode) => (
    <ChatBoundary compact>
      <History key={wanted ?? "all"} open={pathname} people={people} initial={isRecipient(wanted) ? wanted : null} onOpen={onOpen} onGone={gone} closing={closing} />
    </ChatBoundary>
  );
  const askInThread = (text: string) => {
    if (preview) drafts.suggest(threadSlot("agent", preview.threadId), text);
  };

  if (support)
    return (
      <div className="mx-auto max-w-md py-16 text-center">
        <h1 className="font-heading text-xl text-strong">Conversations stay with the company</h1>
        <p className="mt-2 text-sm text-muted-foreground">A support session can&apos;t read or start them.</p>
      </div>
    );
  return (
    <FrameContext.Provider value={value}>
      <div
        ref={box}
        data-page="full"
        data-chat-hub
        className="chat-hub -mx-app-gutter -mt-5 -mb-[calc(var(--app-dock-clearance)+var(--app-bottom-bar))] flex h-[calc(100dvh-var(--app-chrome-height)-var(--chat-keyboard,0px))] min-h-0 overflow-hidden sm:-mt-6"
      >
        {inline ? <aside className="chat-rail flex w-[18.75rem] shrink-0 flex-col border-r">{list()}</aside> : null}
        <section aria-label="Conversation" className="flex min-w-0 flex-1 flex-col">
          {children}
        </section>
        {planId ? (
          <SideColumn inline={width >= 960} title="Plan" onClose={() => openPlan(null)}>
            <PlanWorkspace planId={planId} onClose={() => openPlan(null)} />
          </SideColumn>
        ) : artifactId ? (
          <SideColumn inline={width >= 960} title="Document" onClose={() => openArtifact(null)}>
            <DocumentWorkspace artifactId={artifactId} onClose={() => openArtifact(null)} />
          </SideColumn>
        ) : preview ? (
          <SideColumn inline={width >= 960} title={preview.title} onClose={() => setPreview(null)}>
            <header className="flex items-center gap-2 border-b border-border px-4 py-2.5">
              <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-strong">{preview.title}</h2>
              {preview.kind === "estimate" || preview.reference.formId ? (
                <Link href={preview.kind === "estimate" ? workspaceHref(preview.draftId) : `/app/agents/recruiter/forms/${preview.reference.formId}`} className="rounded px-1 text-sm font-medium text-brand-600 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
                  Open full {preview.kind === "estimate" ? "booking" : "form"}
                </Link>
              ) : null}
              <button type="button" onClick={() => setPreview(null)} aria-label={`Close ${preview.title.toLowerCase()}`} className={ICON}>
                <X className="size-4" aria-hidden />
              </button>
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-4 [overflow-wrap:anywhere]">
              <Suspense fallback={<Skeleton className="h-32" />}>{preview.kind === "application" ? mayUse(company, "recruiting") ? <Application reference={preview.reference} ask={askInThread} /> : <p className="text-sm text-muted-foreground">{outsideAreaWords("recruiting")}</p> : <Estimate key={preview.draftId} draftId={preview.draftId} ask={askInThread} />}</Suspense>
            </div>
          </SideColumn>
        ) : null}
        {/*
          Not before Chat's width is known, and not at all while the list is beside the conversation. A sheet that opens and
          is closed again before it is painted never finishes closing, and its backdrop then covers the whole app.
        */}
        {width > 0 && !inline ? (
          <Sheet open={drawer} onOpenChange={setDrawer}>
            <SheetPopup side="left" showCloseButton={false} className="chat-rail max-w-[min(21rem,calc(100vw-2.5rem))] pt-[env(safe-area-inset-top)]">
              <SheetTitle className="sr-only">Conversations</SheetTitle>
              {drawer
                ? list(
                    () => setDrawer(false),
                    <button type="button" onClick={() => setDrawer(false)} aria-label="Close conversations" className={ICON}>
                      <X className="size-4" aria-hidden />
                    </button>,
                  )
                : null}
            </SheetPopup>
          </Sheet>
        ) : null}
      </div>
    </FrameContext.Provider>
  );
}

const ICON = "inline-flex size-9 shrink-0 items-center justify-center rounded-lg text-muted-foreground hover:bg-state-hover hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500 pointer-coarse:size-11";

/** The page this was opened from, if it named one, in that page's own words. */
export function useReturn(): { path: string; label: string } | null {
  const params = useSearchParams();
  const { drafts } = useChat();
  const path = returnPath(params.get("from"));
  if (!path) return null;
  const bare = path.split("?")[0];
  if (isChatPath(bare)) return { path, label: "the conversation" };
  const crumbs = breadcrumbsFor(bare);
  return { path, label: drafts.pages.get(path) ?? (bare === "/app" ? "Home" : (crumbs.at(-1)?.label ?? "where you were")) };
}

/** The bar over a conversation: its topic, who can read it, and what can be done with it. */
export function TopBar({ title, who, face, privacy, subject, back, actions }: { title: string; who?: Recipient; /** Show who it is with here, once the banner has scrolled away. */ face?: boolean; privacy?: { shared: boolean; words: string } | null; subject?: Subject | null; back?: { path: string; label: string } | null; actions?: React.ReactNode }) {
  const { history } = useFrame();
  const router = useRouter();
  const pin = usePin(subject ?? null);
  const { busy, error, run, again } = useRun({ repeatable: true });
  const Privacy = privacy?.shared ? Users : Lock;
  return (
    <>
    <header className="flex min-h-14 shrink-0 items-center gap-1 border-b border-(--glass-line) bg-card/70 px-2 sm:px-3">
      <button type="button" onClick={history.toggle} aria-expanded={history.shown} aria-label={history.shown && history.inline ? "Hide conversations" : "Show conversations"} title="Conversations" data-history-toggle className={ICON}>
        <HistoryIcon className="size-[18px]" aria-hidden />
      </button>
      {back ? (
        <Link href={back.path} aria-label={`Back to ${back.label}`} title={`Back to ${back.label}`} data-chat-return className={cn(ICON, "sm:w-auto sm:gap-1.5 sm:px-2")}>
          <ArrowLeft className="size-[18px]" aria-hidden />
          <span className="hidden max-w-40 truncate text-sm sm:inline">{back.label}</span>
        </Link>
      ) : null}
      {who && face ? <Face who={who} size="sm" className="ml-1" /> : null}
      <div className="min-w-0 flex-1 px-1.5">
        <h1 className="truncate text-sm font-semibold text-strong">{title}</h1>
        {privacy ? (
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            {who && face ? <span className="shrink-0 font-medium text-strong">{nameOf(who)} ·</span> : null}
            <Privacy className="size-3 shrink-0" aria-hidden />
            <span className="min-w-0 truncate">{privacy.words}</span>
          </p>
        ) : null}
      </div>
      {actions}
      {subject?.actions.includes("pin") ? (
        <button type="button" disabled={busy} onClick={() => void run(pin)} aria-pressed={subject.pinned} aria-label={subject.pinned ? "Unpin" : "Pin"} title={subject.pinned ? "Unpin" : "Pin"} className={cn(ICON, "max-sm:hidden", subject.pinned && "text-brand-600")}>
          <PinIcon className="size-[18px]" weight={subject.pinned ? "fill" : undefined} aria-hidden />
        </button>
      ) : null}
      {subject ? <ConversationMenu subject={subject} onGone={() => router.replace(CHAT_ROOT)} /> : null}
      {!history.shown || !history.inline ? (
        <Link href={CHAT_ROOT} aria-label="New chat" title="New chat" className={ICON}>
          <Plus className="size-[18px]" aria-hidden />
        </Link>
      ) : null}
    </header>
    {error ? <FormError message={error} onRetry={again} busy={busy} className="mx-3 mt-2" /> : null}
    </>
  );
}
