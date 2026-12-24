"use client";

/**
 * Tutorials, for Selestial staff: each tutorial's state, verification and media version, open reports that a
 * workflow changed, and how tutorials are used. Migration and setup content (steps, transcript, sources) is in
 * convex/lib/tutorials/catalog.ts and changes through review like code.
 *
 * Help library guides (convex/lib/tutorials/library.ts) are the exception: staff who may edit guides change
 * their words here, as a draft first, and publishing a draft records who checked it against the product.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { messageOf } from "@/components/app/form";
import { clock, TutorialPlayer } from "@/components/app/tutorials/player";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../convex/_generated/api";
import type { Id } from "../../../convex/_generated/dataModel";
import { AREA_INFO } from "../../../convex/lib/support/requestCatalog";
import { AUDIENCE_WORDS, AUDIENCES, PLATFORM_WORDS, STATE_WORDS, STATES, type Audience, type Media, type State } from "../../../convex/lib/tutorials/catalog";
import { SegmentedControl, Select } from "@/components/ui/selection";

type Row = NonNullable<ReturnType<typeof useQuery<typeof api.tutorials.staffList>>>[number];

const STATE_BADGE: Record<State, "outline" | "info" | "success" | "warning" | "secondary"> = {
  draft: "outline",
  ready_for_review: "info",
  published: "success",
  needs_update: "warning",
  retired: "secondary",
};

const EVENT_WORDS: Record<string, string> = {
  opened: "Opened",
  play_started: "Played",
  play_completed: "Watched to end",
  steps_expanded: "Read steps",
  action_selected: "Next step",
  play_failed: "Failed to play",
  reported_outdated: "Reported",
};

export function TutorialsAdmin() {
  const rows = useQuery(api.tutorials.staffList, {});
  const me = useQuery(api.staff.me, {});
  const canEdit = me?.capabilities.includes("guides.edit") ?? false;
  const library = rows?.filter((row) => row.library) ?? [];
  const others = rows?.filter((row) => !row.library);
  return (
    <div className="grid gap-8">
      <section className="grid gap-4" aria-labelledby="library-heading">
        <div>
          <h1 id="library-heading" className="font-heading text-xl text-strong">
            Help library
          </h1>
          <p className="text-sm text-muted-foreground">
            Written guides to Selestial&apos;s own screens, shown in Help &amp; Support and beside &ldquo;Need help?&rdquo;. Edits are drafts until published; publishing records that you checked every step against the product today. A guide last reviewed more than 180 days ago is shown to companies as due for review and can&apos;t be published again until someone confirms it.
          </p>
          {me && !canEdit ? <p className="mt-1 text-xs text-muted-foreground">You can read these. Editing needs the &ldquo;Edit help guides&rdquo; capability (Admin and Support).</p> : null}
        </div>
        {!rows ? (
          <Skeleton className="h-64 rounded-2xl" />
        ) : (
          <ul className="grid gap-3">
            {library.map((row) => (
              <LibraryRow key={row.id} row={row} canEdit={canEdit} />
            ))}
          </ul>
        )}
      </section>
      <section className="grid gap-4" aria-labelledby="tutorials-heading">
        <div>
          <h1 id="tutorials-heading" className="font-heading text-xl text-strong">
            Migration tutorials
          </h1>
          <p className="text-sm text-muted-foreground">Only Published tutorials are shown to owners. Publishing needs the steps followed in a real account; a video also needs its reviewed transcript.</p>
        </div>
        {!others ? (
          <Skeleton className="h-96 rounded-2xl" />
        ) : (
          <ul className="grid gap-3">
            {others.map((row) => (
              <TutorialRow key={row.id} row={row} />
            ))}
          </ul>
        )}
      </section>
      <Metrics />
    </div>
  );
}

/** A new video for this guide, to watch before it goes live. Owners keep seeing the current one. */
function LessonDraft({ lesson }: { lesson: NonNullable<Row["lesson"]> }) {
  const [open, setOpen] = useState(false);
  return (
    <section aria-label={`Lesson ${lesson.number}, waiting for review`} className="grid gap-3 rounded-xl border border-border bg-muted/40 p-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <p className="font-medium text-strong">
            Lesson {lesson.number}: {lesson.title}
          </p>
          <p className="text-xs text-muted-foreground">
            Draft, version {lesson.media.version} · {clock(lesson.media.durationSeconds)} · checked in the app {lesson.checkedOn} · starts at{" "}
            <a href={lesson.start.href} className="text-brand-300 underline-offset-4 hover:underline">
              {lesson.start.label}
            </a>
          </p>
          <p className="text-xs text-muted-foreground">The owner&apos;s task: {lesson.task}</p>
          <p className="text-xs text-muted-foreground">Owners don&apos;t see this. Putting it live takes a release, so its words and video change together.</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button size="xs" variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>
            {open ? "Close the draft" : "Watch the draft"}
          </Button>
          <a href={lesson.media.transcript} target="_blank" rel="noreferrer" className="inline-flex h-7 items-center text-xs text-brand-300 underline-offset-4 hover:underline">
            Read the transcript
          </a>
        </div>
      </div>
      {open ? <TutorialPlayer media={lesson.media} title={lesson.title} /> : null}
    </section>
  );
}

function TutorialRow({ row }: { row: Row }) {
  const setState = useMutation(api.tutorials.setState);
  const setMedia = useMutation(api.tutorials.setMedia);
  const resolve = useMutation(api.tutorials.resolveReport);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [media, setDraft] = useState<Media>(row.media ?? { version: 1, video: "", poster: "", captions: "", durationSeconds: 90 });
  const run = (work: Promise<unknown>) => {
    setError(null);
    work.catch((caught) => setError(messageOf(caught)));
  };

  return (
    <li className="grid gap-3 rounded-2xl border border-border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-strong">{row.title}</span>
            <Badge variant={STATE_BADGE[row.state]}>{STATE_WORDS[row.state]}</Badge>
            {row.lesson ? <Badge variant="info">New video to review</Badge> : null}
            {row.reports.length ? <Badge variant="warning">{row.reports.length} reported changed</Badge> : null}
          </p>
          <p className="text-xs text-muted-foreground">
            <code>{row.id}</code> · {PLATFORM_WORDS[row.platform]} · content v{row.contentVersion} · docs checked {row.docsCheckedOn} · interface {row.interfaceVerifiedOn ? `verified ${row.interfaceVerifiedOn}` : "not verified"} · transcript {row.hasTranscript ? "reviewed" : "missing"} · media {row.media ? `v${row.media.version}${row.mediaOverridden ? " (set here)" : ""}` : "none"}
          </p>
          <p className="flex flex-wrap gap-x-3 text-xs">
            {row.sources.map((source) => (
              <a key={source.url} href={source.url} target="_blank" rel="noreferrer" className="text-brand-300 underline-offset-4 hover:underline">
                {source.title}
              </a>
            ))}
          </p>
          {row.note ? <p className="text-xs text-muted-foreground">Note: {row.note}{row.updatedBy ? ` (${row.updatedBy})` : ""}</p> : null}
        </div>
        <label className="grid gap-1 text-xs text-muted-foreground">
          State
          <Select value={row.state} onValueChange={(next) => run(setState({ tutorialId: row.id, state: (next ?? "") as State }))} options={STATES.map((state) => ({ value: state, label: STATE_WORDS[state] }))} className="h-9 rounded-lg border border-border bg-background px-2 text-sm text-strong" />
        </label>
      </div>

      {row.reports.length ? (
        <ul className="grid gap-1.5 rounded-xl bg-amber-500/5 p-3" aria-label="Reports">
          {row.reports.map((report) => (
            <li key={report.id} className="flex flex-wrap items-center gap-2">
              <span className="flex-1 text-strong">
                {new Date(report.at).toLocaleDateString()} {report.mediaVersion ? `(media v${report.mediaVersion})` : ""}: {report.note ?? "No note."}
              </span>
              <Button size="xs" variant="outline" onClick={() => run(setState({ tutorialId: row.id, state: "needs_update", note: "Reported as changed; written fallback shown until reviewed." }))}>
                Mark needs update
              </Button>
              <Button size="xs" variant="ghost" onClick={() => run(resolve({ reportId: report.id as Id<"tutorialReports"> }))}>
                Reviewed
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      {row.lesson ? <LessonDraft lesson={row.lesson} /> : null}

      {editing ? (
        <form
          className="grid gap-2 sm:grid-cols-2"
          onSubmit={(event) => {
            event.preventDefault();
            run(setMedia({ tutorialId: row.id, media }).then(() => setEditing(false)));
          }}
        >
          {(["video", "poster", "captions"] as const).map((key) => (
            <label key={key} className="grid gap-1 text-xs text-muted-foreground sm:col-span-2">
              {key === "video" ? "Video (MP4)" : key === "poster" ? "Poster (JPG)" : "Captions (WebVTT)"}
              <input value={media[key]} onChange={(event) => setDraft({ ...media, [key]: event.target.value })} required className="h-9 rounded-lg border border-border bg-background px-2 text-sm text-strong" />
            </label>
          ))}
          <label className="grid gap-1 text-xs text-muted-foreground">
            Version
            <input type="number" min={1} value={media.version} onChange={(event) => setDraft({ ...media, version: Number(event.target.value) })} className="h-9 rounded-lg border border-border bg-background px-2 text-sm text-strong" />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            Duration (seconds)
            <input type="number" min={1} max={600} step={0.1} value={media.durationSeconds} onChange={(event) => setDraft({ ...media, durationSeconds: Number(event.target.value) })} className="h-9 rounded-lg border border-border bg-background px-2 text-sm text-strong" />
          </label>
          <div className="flex gap-2 sm:col-span-2">
            <Button size="sm" type="submit">
              Save media version
            </Button>
            <Button size="sm" variant="ghost" type="button" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <div className="flex flex-wrap gap-2">
          <Button size="xs" variant="outline" onClick={() => setEditing(true)}>
            {row.media ? "Replace media version" : "Add media"}
          </Button>
          {row.mediaOverridden ? (
            <Button size="xs" variant="ghost" onClick={() => run(setMedia({ tutorialId: row.id, media: null }))}>
              Use the release&apos;s media
            </Button>
          ) : null}
          {row.media ? (
            <a href={row.media.video} target="_blank" rel="noreferrer" className="inline-flex h-7 items-center text-xs text-brand-300 underline-offset-4 hover:underline">
              Open current video
            </a>
          ) : null}
        </div>
      )}
      {error ? (
        <p className="text-sm text-destructive-foreground" role="alert">
          {error}
        </p>
      ) : null}
    </li>
  );
}

type Words = NonNullable<Row["library"]>["words"];

const field = "rounded-lg border border-border bg-background px-2 text-sm text-strong";

/** Related links, one per line, as "Label | /app/page" or "Label | tutorial:id". */
function relatedText(related: Words["related"]): string {
  return related.map((link) => `${link.label} | ${link.href}`).join("\n");
}

function parseRelated(text: string): Words["related"] {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const at = line.lastIndexOf("|");
      return at < 0 ? { label: line, href: "" } : { label: line.slice(0, at).trim(), href: line.slice(at + 1).trim() };
    });
}

function LibraryRow({ row, canEdit }: { row: Row; canEdit: boolean }) {
  const library = row.library!;
  const setState = useMutation(api.tutorials.setState);
  const saveDraft = useMutation(api.tutorials.saveGuideDraft);
  const discardDraft = useMutation(api.tutorials.discardGuideDraft);
  const publishDraft = useMutation(api.tutorials.publishGuideDraft);
  const confirmReviewed = useMutation(api.tutorials.confirmGuideReviewed);
  const releaseWords = useMutation(api.tutorials.useReleaseWords);
  const resolve = useMutation(api.tutorials.resolveReport);
  const [error, setError] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const start = library.draft ?? library.words;
  const [title, setTitle] = useState(start.title);
  const [purpose, setPurpose] = useState(start.purpose);
  const [steps, setSteps] = useState(start.steps.join("\n"));
  const [audience, setAudience] = useState<Audience[]>(start.audience);
  const [related, setRelated] = useState(relatedText(start.related));
  const run = (work: Promise<unknown>, then?: () => void) => {
    setError(null);
    work.then(() => then?.()).catch((caught) => setError(messageOf(caught)));
  };
  const beginEditing = () => {
    const from = library.draft ?? library.words;
    setTitle(from.title);
    setPurpose(from.purpose);
    setSteps(from.steps.join("\n"));
    setAudience(from.audience);
    setRelated(relatedText(from.related));
    setEditing(true);
  };
  const words = { title, purpose, steps: steps.split("\n"), audience, related: parseRelated(related) };

  return (
    <li className="grid gap-3 rounded-2xl border border-border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-medium text-strong">{row.title}</span>
            <Badge variant={STATE_BADGE[row.state]}>{STATE_WORDS[row.state]}</Badge>
            {library.reviewDue ? <Badge variant="warning">Review due</Badge> : null}
            {library.draft ? <Badge variant="info">Draft waiting</Badge> : null}
            {row.reports.length ? <Badge variant="warning">{row.reports.length} reported changed</Badge> : null}
          </p>
          <p className="text-xs text-muted-foreground">
            <code>{row.id}</code> · {library.area === "other" ? "General" : AREA_INFO[library.area].label} · for {library.words.audience.map((who) => AUDIENCE_WORDS[who]).join(", ")} · reviewed {library.reviewedOn}
            {library.reviewedBy ? ` by ${library.reviewedBy}` : " (release)"} · {library.live ? `edited here, revision ${library.live.revision} by ${library.live.by}` : "release words"}
          </p>
          {library.setAside ? <p className="text-xs text-warning-foreground">A release rewrote this guide. Earlier edits here were set aside; companies read the release&apos;s words.</p> : null}
        </div>
        <label className="grid gap-1 text-xs text-muted-foreground">
          State
          <Select value={row.state} disabled={!canEdit} onValueChange={(next) => run(setState({ tutorialId: row.id, state: (next ?? "") as State }))} options={STATES.map((state) => ({ value: state, label: STATE_WORDS[state] }))} className="h-9 rounded-lg border border-border bg-background px-2 text-sm text-strong" />
        </label>
      </div>

      {row.reports.length ? (
        <ul className="grid gap-1.5 rounded-xl bg-amber-500/5 p-3" aria-label="Reports">
          {row.reports.map((report) => (
            <li key={report.id} className="flex flex-wrap items-center gap-2">
              <span className="flex-1 text-strong">
                {new Date(report.at).toLocaleDateString()}: {report.note ?? "No note."}
              </span>
              <Button size="xs" variant="ghost" disabled={!canEdit} onClick={() => run(resolve({ reportId: report.id as Id<"tutorialReports"> }))}>
                Reviewed
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      {editing ? (
        <form
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            run(saveDraft({ tutorialId: row.id, words }), () => setEditing(false));
          }}
        >
          <label className="grid gap-1 text-xs text-muted-foreground">
            Title
            <input value={title} onChange={(event) => setTitle(event.target.value)} maxLength={100} required className={`h-9 ${field}`} />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            Summary (what they&apos;ll have at the end)
            <textarea value={purpose} onChange={(event) => setPurpose(event.target.value)} maxLength={300} rows={2} required className={`py-1.5 ${field}`} />
          </label>
          <label className="grid gap-1 text-xs text-muted-foreground">
            Steps, one per line, using the screen&apos;s own words
            <textarea value={steps} onChange={(event) => setSteps(event.target.value)} rows={8} required className={`py-1.5 ${field}`} />
          </label>
          <fieldset className="grid gap-1 text-xs text-muted-foreground">
            <legend>Who it&apos;s for</legend>
            <div className="flex flex-wrap gap-3">
              {AUDIENCES.map((who) => (
                <label key={who} className="inline-flex items-center gap-1.5 text-sm text-strong">
                  <input type="checkbox" checked={audience.includes(who)} onChange={(event) => setAudience((before) => (event.target.checked ? [...before, who] : before.filter((item) => item !== who)))} />
                  {AUDIENCE_WORDS[who]}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="grid gap-1 text-xs text-muted-foreground">
            Related links, one per line: Label | /app/page, or Label | tutorial:guide-id
            <textarea value={related} onChange={(event) => setRelated(event.target.value)} rows={3} className={`py-1.5 font-mono text-xs ${field}`} />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" type="submit">
              Save draft
            </Button>
            <Button size="sm" variant="ghost" type="button" onClick={() => setEditing(false)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : library.draft ? (
        <div className="grid gap-2 rounded-xl border border-border bg-muted/30 p-3">
          <p className="text-xs text-muted-foreground">
            Draft by {library.draft.by}, {new Date(library.draft.at).toLocaleString()}. Companies still read the published words.
          </p>
          <p className="font-medium text-strong">{library.draft.title}</p>
          <p className="text-muted-foreground">{library.draft.purpose}</p>
          <ol className="grid list-decimal gap-1 pl-5 text-strong">
            {library.draft.steps.map((step, index) => (
              <li key={index}>{step}</li>
            ))}
          </ol>
          {canEdit ? (
            <>
              <label className="inline-flex items-start gap-2 text-sm text-strong">
                <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} className="mt-1" />
                I followed every step against the product today, and each button and label matches what the screen says.
              </label>
              <div className="flex flex-wrap gap-2">
                <Button size="xs" disabled={!confirmed} onClick={() => run(publishDraft({ tutorialId: row.id, confirmed }), () => setConfirmed(false))}>
                  Publish draft
                </Button>
                <Button size="xs" variant="outline" onClick={beginEditing}>
                  Keep editing
                </Button>
                <Button size="xs" variant="ghost" onClick={() => run(discardDraft({ tutorialId: row.id }))}>
                  Discard draft
                </Button>
              </div>
            </>
          ) : null}
        </div>
      ) : canEdit ? (
        <div className="flex flex-wrap gap-2">
          <Button size="xs" variant="outline" onClick={beginEditing}>
            Edit words
          </Button>
          <Button size="xs" variant="ghost" onClick={() => run(confirmReviewed({ tutorialId: row.id }))}>
            Confirm reviewed today
          </Button>
          {library.live ? (
            <Button size="xs" variant="ghost" onClick={() => run(releaseWords({ tutorialId: row.id }))}>
              Use the release&apos;s words
            </Button>
          ) : null}
        </div>
      ) : null}
      {error ? (
        <p className="text-sm text-destructive-foreground" role="alert">
          {error}
        </p>
      ) : null}
    </li>
  );
}

const WINDOWS = [7, 30, 90] as const;

function Metrics() {
  const [days, setDays] = useState<(typeof WINDOWS)[number]>(30);
  const metrics = useQuery(api.tutorials.metrics, { days });
  return (
    <section className="grid gap-4" aria-labelledby="tutorial-metrics">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="tutorial-metrics" className="font-heading text-lg text-strong">
            Use
          </h2>
          <p className="text-sm text-muted-foreground">Counts only. A finished video is not evidence that anyone exported anything.</p>
        </div>
        <SegmentedControl label="Window" hideLabel density="compact" value={String(days)} options={WINDOWS.map((value) => ({ id: String(value), label: `${value} days` }))} onChange={(value) => setDays(Number(value) as (typeof WINDOWS)[number])} />
      </div>
      {!metrics ? (
        <Skeleton className="h-64 rounded-2xl" />
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm">
              <caption className="sr-only">Tutorial events in the last {metrics.days} days</caption>
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th scope="col" className="py-2 font-medium">
                    Tutorial
                  </th>
                  {Object.keys(EVENT_WORDS).map((kind) => (
                    <th key={kind} scope="col" className="py-2 text-right font-medium">
                      {EVENT_WORDS[kind]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {metrics.tutorials.map((row) => (
                  <tr key={row.id}>
                    <th scope="row" className="py-2 text-left font-medium text-strong">
                      {row.title}
                    </th>
                    {Object.keys(EVENT_WORDS).map((kind) => (
                      <td key={kind} className="py-2 text-right tabular-nums">
                        {row.counts[kind] ?? 0}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="grid gap-2 rounded-2xl border border-border bg-card p-4 text-sm">
            <p className="font-medium text-strong">Setups started in the window</p>
            {(["openedTutorial", "didNot"] as const).map((key) => {
              const group = metrics.comparison[key];
              const share = (n: number) => (group.companies ? `${Math.round((n / group.companies) * 100)}%` : "—");
              return (
                <p key={key} className="text-muted-foreground">
                  <span className="text-strong">{key === "openedTutorial" ? "Opened a tutorial" : "Did not"}:</span> {group.companies} companies · imported clients {share(group.importedClients)} · entered the workspace {share(group.enteredWorkspace)}
                </p>
              );
            })}
            <p className="text-xs text-muted-foreground">Owners who look for help differ from those who don&apos;t in other ways too. Read this as a comparison, not as what tutorials caused.</p>
          </div>
        </>
      )}
    </section>
  );
}
