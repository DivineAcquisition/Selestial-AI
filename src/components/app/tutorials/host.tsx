"use client";

/**
 * One tutorial dialog for the whole workspace. Any screen opens it with `useTutorials().open(...)`, naming
 * the tutorial and the placement it was opened from; the dialog lives here, above the screen, so opening and
 * closing it never unmounts the form underneath and nothing typed or chosen is lost.
 *
 * Focus returns to the control that opened it, except when the owner picks "Upload": then focus moves to
 * the upload control the screen gave. No action here imports, approves or starts anything.
 */
import { useMutation } from "convex/react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { ArrowRight, BookOpen, Check, ChevronDown, Download, ExternalLink, FileText, Flag, LifeBuoy, Upload } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogDescription, DialogHeader, DialogPanel, DialogPopup, DialogTitle } from "@/components/ui/dialog";
import { useQuietly } from "@/lib/app/report-failure";
import { LANDING_PATH } from "@/lib/app/navigation";
import { cn } from "@/lib/utils";
import { useFrameRead } from "@/lib/app/frame-read";

import { api } from "../../../../convex/_generated/api";
import type { Area } from "../../../../convex/lib/support/requestCatalog";
import { AUDIENCE_WORDS, PLATFORM_WORDS, tutorialById, type Placement, type Tutorial } from "../../../../convex/lib/tutorials/catalog";
import { TutorialPlayer, type PlayerEvent } from "./player";

export type PublishedTutorial = Tutorial & { reported: boolean; guide?: "walkthrough" | "written" | "library"; overdue?: boolean };
type TrackKind = "opened" | "play_started" | "play_completed" | "steps_expanded" | "action_selected" | "play_failed" | "suggestion_dismissed";

type OpenOptions = {
  /** Called after the dialog closes when the owner picks the upload action: focus the screen's upload control here. */
  onUpload?: () => void;
  /**
   * The screen the dialog opened over is where the guide's task happens (a setup step, a form): the next action
   * closes the dialog and returns there with this label, instead of leaving and losing what was typed.
   */
  continueLabel?: string;
};

type Tutorials = {
  /** Published tutorials, or undefined while loading. */
  published: PublishedTutorial[] | undefined;
  open: (tutorialId: string, placement: Placement, options?: OpenOptions) => void;
  track: (tutorialId: string, kind: TrackKind, placement: Placement) => void;
  /**
   * Help & Support registers how to open its report form here (it lives inside this host), so a help guide's
   * "Ask our team" opens the panel over the same page. Without it, the guide links to the full Help page.
   */
  setAsk: (ask: ((area: Area) => void) | null) => void;
};

const TutorialsContext = createContext<Tutorials | null>(null);

export function useTutorials(): Tutorials {
  const value = useContext(TutorialsContext);
  if (!value) throw new Error("useTutorials needs a TutorialHost");
  return value;
}

/** The same, or null outside a TutorialHost (a page rendered on its own, a component test): a help card then shows nothing. */
export function useOptionalTutorials(): Tutorials | null {
  return useContext(TutorialsContext);
}

export const useTutorialsOptional = useOptionalTutorials;

export const SUPPORT_EMAIL = "support@selestial.io";

/** The support email, with the tutorial and screen it came from. Never the owner's records or answers. */
export function supportHref(tutorial: Pick<Tutorial, "id" | "title" | "platform"> | null, placement: Placement): string {
  const setup = tutorial?.platform === "selestial";
  const subject = tutorial ? `${setup ? "Setup" : "Migration"} help: ${tutorial.title}` : "Migration help";
  const body = [setup ? "I need help setting up Selestial." : `I need help moving my records into Selestial.`, "", tutorial ? `Tutorial: ${tutorial.id}` : null, `Screen: ${placement}`].filter((line) => line !== null).join("\n");
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

/** A video's real length in words: "48 sec", "1 min 25 sec", "2 min". */
export function lengthWords(seconds: number): string {
  const whole = Math.max(1, Math.round(seconds));
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  if (!minutes) return `${rest} sec`;
  return rest ? `${minutes} min ${rest} sec` : `${minutes} min`;
}

/** Whether a tutorial is one of Selestial's own setup guides, rather than a migration tutorial. */
/** One of the six setup guides: each has its place in the series (catalog.ts and setup.ts). */
export const isSetupGuide = (tutorial: Pick<Tutorial, "order">) => tutorial.order !== undefined;

/** "Owner", "Owner and Managers", "Owner, Managers and Office". */
export function audienceWords(audience: readonly (keyof typeof AUDIENCE_WORDS)[]): string {
  const words = audience.map((who) => AUDIENCE_WORDS[who]);
  if (words.length <= 1) return words[0] ?? "everyone";
  return `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}

export function formatDay(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
}

export function TutorialHost({ children, welcome = false }: { children: React.ReactNode; welcome?: boolean }) {
  const quietly = useQuietly();
  const { companyId } = useCompany();
  const published = useFrameRead(api.tutorials.published, { companyId }) as PublishedTutorial[] | undefined;
  const send = useMutation(api.tutorials.track);
  const [current, setCurrent] = useState<{ tutorialId: string; placement: Placement; options: OpenOptions } | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const opener = useRef<HTMLElement | null>(null);
  const afterClose = useRef<(() => void) | null>(null);
  const [ask, setAskState] = useState<((area: Area) => void) | null>(null);
  const setAsk = useCallback((next: ((area: Area) => void) | null) => setAskState(() => next), []);

  const track = useCallback(
    (tutorialId: string, kind: TrackKind, placement: Placement) => {
      // Measurement never gets in the owner's way: a failed event is dropped.
      quietly(send({ companyId, tutorialId, kind, placement }), "tutorials.event");
    },
    [companyId, send, quietly],
  );

  const open = useCallback(
    (tutorialId: string, placement: Placement, options: OpenOptions = {}) => {
      opener.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      afterClose.current = null;
      setCurrent({ tutorialId, placement, options });
      setIsOpen(true);
      track(tutorialId, "opened", placement);
    },
    [track],
  );

  const value = useMemo(() => ({ published, open, track, setAsk }), [published, open, track, setAsk]);
  const tutorial = current ? (published?.find((row) => row.id === current.tutorialId) ?? null) : null;

  return (
    <TutorialsContext.Provider value={value}>
      {children}
      {welcome ? <WelcomeOnce /> : null}
      <Dialog
        open={isOpen}
        onOpenChange={(next) => {
          if (!next) setIsOpen(false);
        }}
        onOpenChangeComplete={(next) => {
          if (next) return;
          const then = afterClose.current;
          afterClose.current = null;
          setCurrent(null);
          if (then) then();
        }}
      >
        <DialogPopup
          className="sm:max-w-3xl max-sm:max-h-[calc(100dvh-1rem)]"
          finalFocus={() => (afterClose.current ? false : (opener.current ?? true))}
          closeProps={{ "aria-label": "Close tutorial" }}
        >
          {current ? (
            tutorial ? (
              <TutorialBody
                tutorial={tutorial}
                placement={current.placement}
                track={track}
                onAsk={
                  ask && tutorial.library
                    ? () => {
                        const area = tutorial.library!.area;
                        afterClose.current = () => ask(area);
                        setIsOpen(false);
                      }
                    : undefined
                }
                onOpenTutorial={(id) => open(id, current.placement)}
                canOpen={(id) => Boolean(published?.some((row) => row.id === id))}
                continueLabel={current.options.continueLabel}
                onClose={() => setIsOpen(false)}
                onUpload={
                  current.options.onUpload
                    ? () => {
                        afterClose.current = current.options.onUpload ?? null;
                        setIsOpen(false);
                      }
                    : undefined
                }
              />
            ) : (
              <Unavailable tutorialId={current.tutorialId} placement={current.placement} />
            )
          ) : null}
        </DialogPopup>
      </Dialog>
    </TutorialsContext.Provider>
  );
}

const WELCOME_ID = "setup-company";

/**
 * The first time an Owner lands in the workspace, on Home, the getting-started video opens in the tutorial dialog. It
 * does not play until they press play. Never over setup or any other page, and once per person: the server remembers it
 * (convex/tutorials.ts welcome), so another device, a private window or a re-recorded video doesn't bring it back.
 */
function WelcomeOnce() {
  const { companyId, role } = useCompany();
  const { published, open } = useTutorials();
  const quietly = useQuietly();
  const onHome = usePathname() === LANDING_PATH;
  const due = useFrameRead(api.tutorials.welcome, role === "owner" && onHome ? { companyId } : "skip");
  const shown = useMutation(api.tutorials.welcomeShown);
  const ready = due === true && onHome && Boolean(published?.some((row) => row.id === WELCOME_ID && row.media));
  useEffect(() => {
    if (!ready) return;
    // This device's own note, in case the server couldn't be told.
    const key = `selestial:welcome-tutorial:${companyId}`;
    try {
      if (window.localStorage.getItem(key) === "1") return;
    } catch {
      // Private mode: the server's record is enough.
    }
    const timer = window.setTimeout(() => {
      try {
        window.localStorage.setItem(key, "1");
      } catch {
        // The server remembers it.
      }
      quietly(shown({ companyId }), "tutorials.welcome");
      open(WELCOME_ID, "welcome");
    }, 400);
    return () => window.clearTimeout(timer);
  }, [ready, companyId, open, shown, quietly]);
  return null;
}

/** Opened for a tutorial that is not published (or was unpublished meanwhile): say so and offer the way forward. */
function Unavailable({ tutorialId, placement }: { tutorialId: string; placement: Placement }) {
  const tutorial = tutorialById(tutorialId);
  return (
    <>
      <DialogHeader>
        <DialogTitle>{tutorial?.title ?? "Tutorial"}</DialogTitle>
        <DialogDescription>This walkthrough isn&apos;t available right now.</DialogDescription>
      </DialogHeader>
      <DialogPanel className="grid gap-3 text-sm">
        {tutorial?.sources[0]?.url.startsWith("https://") ? (
          <a href={tutorial.sources[0].url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1.5 font-medium text-brand-300 underline-offset-4 hover:underline">
            {tutorial.sources[0].title}
            <ExternalLink className="size-3.5" aria-hidden />
          </a>
        ) : null}
        {tutorial && isSetupGuide(tutorial) && tutorial.action.kind === "open" ? (
          <Link href={tutorial.action.href} className="inline-flex items-center gap-1.5 font-medium text-brand-300 underline-offset-4 hover:underline">
            {tutorial.action.label}
            <ArrowRight className="size-3.5" aria-hidden />
          </Link>
        ) : null}
        <a href={supportHref(tutorial ?? null, placement)} className="inline-flex items-center gap-1.5 font-medium text-strong underline-offset-4 hover:underline">
          <LifeBuoy className="size-4" aria-hidden />
          {tutorial && isSetupGuide(tutorial) ? "Get setup help" : "Get migration help"}
        </a>
      </DialogPanel>
    </>
  );
}

function Section({ title, defaultOpen = false, onOpen, children }: { title: string; defaultOpen?: boolean; onOpen?: () => void; children: React.ReactNode }) {
  return (
    <details
      className="group rounded-xl border border-border bg-muted/30 [&_summary::-webkit-details-marker]:hidden"
      open={defaultOpen}
      onToggle={(event) => {
        if ((event.currentTarget as HTMLDetailsElement).open) onOpen?.();
      }}
    >
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-3.5 py-2.5 text-sm font-medium text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
        {title}
        <ChevronDown className="size-4 text-muted-foreground transition-transform group-open:rotate-180 motion-reduce:transition-none" aria-hidden />
      </summary>
      <div className="px-3.5 pb-3.5 text-sm text-muted-foreground">{children}</div>
    </details>
  );
}

function TutorialBody({
  tutorial,
  placement,
  track,
  onUpload,
  continueLabel,
  onClose,
  onAsk,
  onOpenTutorial,
  canOpen = () => false,
}: {
  tutorial: PublishedTutorial;
  placement: Placement;
  track: Tutorials["track"];
  onUpload?: () => void;
  continueLabel?: string;
  onClose: () => void;
  onAsk?: () => void;
  onOpenTutorial: (tutorialId: string) => void;
  canOpen?: (tutorialId: string) => boolean;
}) {
  const [stepsTracked, setStepsTracked] = useState(false);
  const onPlayer = useCallback((event: PlayerEvent) => track(tutorial.id, event, placement), [track, tutorial.id, placement]);
  const expanded = () => {
    if (stepsTracked) return;
    setStepsTracked(true);
    track(tutorial.id, "steps_expanded", placement);
  };
  const setup = isSetupGuide(tutorial);
  const library = tutorial.library ?? null;
  const platform = tutorial.platform === "spreadsheet" || setup || library ? null : PLATFORM_WORDS[tutorial.platform];
  const help = setup ? "Get setup help" : "Get migration help";
  // A related guide is offered only once it's published, so a link never opens to nothing.
  const related = (library?.related ?? []).filter((link) => !link.href.startsWith("tutorial:") || canOpen(link.href.slice("tutorial:".length)));

  return (
    <>
      <DialogHeader className="pr-12">
        <div className="flex flex-wrap items-center gap-1.5">
          {platform ? <Badge variant="outline">{platform}</Badge> : null}
          {setup && tutorial.order ? <Badge variant="outline">Setup guide {tutorial.order} of 6</Badge> : null}
          {library ? (
            <>
              <Badge variant="outline">Help guide</Badge>
              <Badge variant="outline">For {audienceWords(library.audience)}</Badge>
            </>
          ) : (
            <Badge variant="outline">{tutorial.media ? `Video · ${lengthWords(tutorial.media.durationSeconds)}` : "Written guide"}</Badge>
          )}
          {tutorial.interfaceVerifiedOn || setup || library ? null : <Badge variant="outline">Checked against {platform ? `${platform}'s` : "the"} help article</Badge>}
        </div>
        <DialogTitle className="text-balance">{tutorial.title}</DialogTitle>
        <DialogDescription>{tutorial.purpose}</DialogDescription>
      </DialogHeader>
      <DialogPanel className="grid gap-4">
        {tutorial.overdue ? (
          <p className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2.5 text-sm text-strong" role="status">
            This guide is due for review. Most steps still apply; if one doesn&apos;t match what you see, ask our team.
          </p>
        ) : null}
        {tutorial.reported ? (
          <p className="rounded-xl border border-amber-500/30 bg-amber-500/5 px-3 py-2.5 text-sm text-strong" role="status">
            Someone reported that {platform ?? "this screen"} may look different now. We&apos;re checking. If a step doesn&apos;t match, the written steps and migration help below still apply.
          </p>
        ) : null}

        {tutorial.media ? <TutorialPlayer media={tutorial.media} title={tutorial.title} onEvent={onPlayer} /> : null}

        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <ActionButton tutorial={tutorial} placement={placement} track={track} onUpload={onUpload} continueLabel={continueLabel} onClose={onClose} />
          {library ? (
            onAsk ? (
              <Button variant="ghost" onClick={onAsk}>
                <LifeBuoy aria-hidden />
                Ask our team
              </Button>
            ) : (
              <Button variant="ghost" render={<Link href={`/app/help?tab=report&area=${library.area}`} />} onClick={onClose}>
                <LifeBuoy aria-hidden />
                Ask our team
              </Button>
            )
          ) : tutorial.action.kind !== "support" ? (
            <Button variant="ghost" render={<a href={supportHref(tutorial, placement)} />} onClick={() => track(tutorial.id, "action_selected", placement)}>
              <LifeBuoy aria-hidden />
              {help}
            </Button>
          ) : null}
        </div>

        <div className="grid gap-2">
          <Section title={library ? "Steps" : "Written steps"} defaultOpen={!tutorial.media} onOpen={expanded}>
            <Steps tutorial={tutorial} />
          </Section>
          {related.length ? (
            <Section title="Related" defaultOpen onOpen={expanded}>
              <ul className="grid gap-1.5">
                {related.map((link) =>
                  link.href.startsWith("tutorial:") ? (
                    <li key={link.href}>
                      <button type="button" onClick={() => onOpenTutorial(link.href.slice("tutorial:".length))} className="inline-flex min-h-8 items-center gap-1.5 rounded-md text-left font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
                        <BookOpen className="size-4 shrink-0" aria-hidden />
                        {link.label}
                      </button>
                    </li>
                  ) : (
                    <li key={link.href}>
                      <Link href={link.href} onClick={onClose} className="inline-flex min-h-8 items-center gap-1.5 rounded-md font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
                        <ArrowRight className="size-4 shrink-0" aria-hidden />
                        {link.label}
                      </Link>
                    </li>
                  ),
                )}
              </ul>
            </Section>
          ) : null}
          {tutorial.mapping?.length ? (
            <Section title="How the columns come into Selestial" onOpen={expanded}>
              <dl className="grid gap-1.5 text-strong sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                {tutorial.mapping.map((row) => (
                  <div key={row.from} className="contents">
                    <dt className="font-medium">{row.from}</dt>
                    <dd className="text-muted-foreground">→ {row.to}</dd>
                  </div>
                ))}
              </dl>
              <p className="mt-2 text-xs">Selestial suggests these matches; you confirm each on the mapping step. Importing a phone number or email never counts as permission to text or email.</p>
            </Section>
          ) : null}
          {tutorial.errors?.length ? (
            <Section title="If something goes wrong" onOpen={expanded}>
              <ul className="grid gap-2">
                {tutorial.errors.map((row) => (
                  <li key={row.problem}>
                    <span className="font-medium text-strong">{row.problem}</span> {row.fix}
                  </li>
                ))}
              </ul>
            </Section>
          ) : null}
          <Section title="Before you start" onOpen={expanded}>
            <ul className="grid list-disc gap-1 pl-5">
              {tutorial.prerequisites.map((item) => (
                <li key={item}>{item}</li>
              ))}
              <li>
                <span className="font-medium text-strong">Who can do this:</span> {tutorial.role}
              </li>
              {tutorial.plan ? (
                <li>
                  <span className="font-medium text-strong">Plans:</span> {tutorial.plan}
                </li>
              ) : null}
            </ul>
          </Section>
          <Section title="What you'll get and known limits" onOpen={expanded}>
            <p className="text-strong">{tutorial.format}</p>
            {tutorial.limitations.length ? (
              <ul className="mt-2 grid list-disc gap-1 pl-5">
                {tutorial.limitations.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            ) : null}
          </Section>
          {tutorial.transcript ? (
            <Section title="Transcript" defaultOpen={setup && !tutorial.media} onOpen={expanded}>
              <div className="grid gap-2 whitespace-pre-line text-strong">{tutorial.transcript}</div>
              {tutorial.media?.transcript ? (
                <a href={tutorial.media.transcript} download className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-brand-300 underline-offset-4 hover:underline">
                  <FileText className="size-4" aria-hidden />
                  Download the transcript (.txt)
                </a>
              ) : null}
            </Section>
          ) : null}
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-border pt-3 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <Check className="size-3.5" aria-hidden />
            {library
              ? `Written steps, last reviewed ${formatDay(library.reviewedOn)}`
              : setup
              ? `Recorded in Selestial on ${formatDay(tutorial.interfaceVerifiedOn ?? tutorial.docsCheckedOn)}, with a fictional demo company`
              : tutorial.interfaceVerifiedOn
                ? `Followed in a real account on ${formatDay(tutorial.interfaceVerifiedOn)}`
                : `Checked against the help article on ${formatDay(tutorial.docsCheckedOn)}; not yet followed in a real account`}
            {tutorial.sources.filter((source) => source.url.startsWith("https://")).map((source) => (
              <a key={source.url} href={source.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline-offset-4 hover:text-strong hover:underline">
                · {source.title.replace(/^[^:]+: /, "")}
                <ExternalLink className="size-3" aria-hidden />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            ))}
          </span>
          <ReportChange tutorial={tutorial} placement={placement} />
        </footer>
      </DialogPanel>
    </>
  );
}

/** The written steps, each with a box to tick, so a person can stop and pick up where they left off. */
function Steps({ tutorial }: { tutorial: PublishedTutorial }) {
  const { busy, error, run, again } = useRun({ repeatable: true });
  const { companyId } = useCompany();
  const progress = useFrameRead(api.tutorials.progress, { companyId });
  const mark = useMutation(api.tutorials.markStep);
  const done = new Set(progress?.find((row) => row.tutorialId === tutorial.id)?.done ?? []);
  const next = tutorial.steps.findIndex((_, index) => !done.has(index));
  return (
    <div className="grid gap-2">
      {done.size > 0 && next >= 0 ? <p className="text-xs" role="status">Pick up at step {next + 1}.</p> : null}
      {done.size === tutorial.steps.length ? <p className="text-xs text-success-foreground" role="status">All steps ticked.</p> : null}
      <FormError message={error} onRetry={again} busy={busy} />
      <ol className="grid gap-1.5 text-strong">
        {tutorial.steps.map((step, index) => (
          <li key={step} className="flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-1 size-4 shrink-0 accent-brand-500"
              checked={done.has(index)}
              onChange={(event) => {
                const { checked } = event.target;
                void run(() => mark({ companyId, tutorialId: tutorial.id, step: index, done: checked }));
              }}
              aria-label={`Step ${index + 1} done`}
            />
            <span className={cn(done.has(index) && "text-muted-foreground line-through decoration-muted-foreground/50")}>
              <span className="mr-1 text-muted-foreground">{index + 1}.</span>
              {step}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

function ActionButton({ tutorial, placement, track, onUpload, continueLabel, onClose }: { tutorial: PublishedTutorial; placement: Placement; track: Tutorials["track"]; onUpload?: () => void; continueLabel?: string; onClose?: () => void }) {
  const action = tutorial.action;
  const pathname = usePathname();
  const picked = () => track(tutorial.id, "action_selected", placement);
  // Already where the task is: close and go back to it, so nothing typed on the screen underneath is lost.
  const here = action.kind === "open" && onClose && (continueLabel || action.href.split("#")[0] === pathname);
  if (here)
    return (
      <Button
        variant="primary"
        onClick={() => {
          picked();
          onClose();
        }}
      >
        <ArrowRight aria-hidden />
        {continueLabel ?? action.label}
      </Button>
    );
  if (action.kind === "upload") {
    // Opened somewhere with no upload control (the help directory): send the owner to where the upload is.
    if (!onUpload) {
      const href = action.target === "team" ? "/app/cleaners/import" : "/app/setup?step=records";
      return (
        <Button variant="primary" render={<a href={href} />} onClick={picked}>
          <Upload aria-hidden />
          {action.target === "team" ? "Go to cleaner import" : "Go to imports"}
        </Button>
      );
    }
    return (
      <Button
        variant="primary"
        onClick={() => {
          picked();
          onUpload();
        }}
      >
        <Upload aria-hidden />
        {action.label}
      </Button>
    );
  }
  if (action.kind === "template")
    return (
      <Button variant="primary" render={<a href={action.href} download={action.filename} />} onClick={picked}>
        <Download aria-hidden />
        {action.label}
      </Button>
    );
  if (action.kind === "open")
    return (
      <Button variant="primary" render={<Link href={action.href} />} onClick={() => {
          picked();
          onClose?.();
        }}>
        {isSetupGuide(tutorial) ? <ArrowRight aria-hidden /> : <BookOpen aria-hidden />}
        {action.label}
      </Button>
    );
  return (
    <Button variant="primary" render={<a href={supportHref(tutorial, placement)} />} onClick={picked}>
      <LifeBuoy aria-hidden />
      {action.label}
    </Button>
  );
}

function ReportChange({ tutorial, placement }: { tutorial: PublishedTutorial; placement: Placement }) {
  const { companyId } = useCompany();
  const report = useMutation(api.tutorials.reportOutdated);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");
  if (state === "sent")
    return (
      <span role="status" className="inline-flex items-center gap-1.5 text-strong">
        <Check className="size-3.5" aria-hidden />
        Thanks. We&apos;ll check this tutorial.
      </span>
    );
  if (!open)
    return (
      <button type="button" onClick={() => setOpen(true)} className="inline-flex min-h-8 items-center gap-1.5 rounded-md underline-offset-4 hover:text-strong hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
        <Flag className="size-3.5" aria-hidden />
        Something looks different?
      </button>
    );
  return (
    <form
      className="grid w-full gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        setState("sending");
        report({ companyId, tutorialId: tutorial.id, placement, note: note.trim() || undefined })
          .then(() => setState("sent"))
          .catch(() => setState("failed"));
      }}
    >
      <label htmlFor={`report-${tutorial.id}`} className="text-strong">
        What looked different? <span className="text-muted-foreground">(optional, don&apos;t include client details)</span>
      </label>
      <textarea id={`report-${tutorial.id}`} value={note} onChange={(event) => setNote(event.target.value)} maxLength={1000} rows={2} className="w-full rounded-lg border border-field bg-(--field-bg) px-3 py-2 text-base sm:text-sm text-strong focus-visible:outline-2 focus-visible:outline-brand-500 placeholder:text-placeholder" />
      <div className="flex gap-2">
        <Button size="sm" type="submit" loading={state === "sending"}>
          Send report
        </Button>
        <Button size="sm" variant="ghost" type="button" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
      {state === "failed" ? <p className={cn("text-destructive-foreground")} role="alert">That didn&apos;t send. Try again, or email {SUPPORT_EMAIL}.</p> : null}
    </form>
  );
}
