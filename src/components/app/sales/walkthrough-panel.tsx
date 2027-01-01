"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useEffect, useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { Mic, Sparkles } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { InputNotice } from "@/lib/app/request-error";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { countOf, MAX_DICTATION_SECONDS } from "../../../../convex/lib/commercial/walkthrough";
import { Chip, fieldClass } from "./kit";

type View = FunctionReturnType<typeof api.commercialReading.view>;
type Reading = NonNullable<View["reading"]>;
type Suggestion = Reading["suggestions"][number];

const credits = (n: number) => `${n} credit${n === 1 ? "" : "s"}`;
const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

function SuggestionRow({ item, readingId }: { item: Suggestion; readingId: Id<"walkthroughReadings"> }) {
  const { companyId } = useCompany();
  const decide = useMutation(api.commercialReading.decide);
  const { busy, error, run } = useRun();
  const [value, setValue] = useState(String(item.value));
  const count = countOf(item.key);
  const answer = count?.kind === "number" ? Number(value.replace(/,/g, "")) : value.trim();
  const send = (use: boolean) => void run(() => decide({ companyId, readingId, index: item.index, use, ...(use ? { value: answer } : {}) }));
  return (
    <li className="grid gap-2 rounded-xl border border-border bg-card p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="font-medium text-strong">{item.label}</span>
        {item.decided ? <Chip tone={item.decided.used ? "success" : "neutral"}>{item.decided.used ? `Used: ${item.decided.value}` : "Set aside"}</Chip> : item.conflict ? <Chip tone="warning">Two answers found</Chip> : null}
      </div>
      <p className="text-xs text-muted-foreground">{item.source === "notes" ? <>From the notes: “{item.quote}”</> : <>Counted in photo {item.photo}. Check it against the photo; it may not show the whole room.</>}</p>
      {!item.decided ? (
        <div className="flex flex-wrap items-center gap-2">
          {count?.kind === "choice" ? (
            <Select className="w-full sm:w-52" aria-label={item.label} value={value} options={count.options.map((option) => ({ value: option, label: option }))} onValueChange={(next) => next && setValue(next)} />
          ) : (
            <input className={fieldClass("sm:w-52")} aria-label={item.label} inputMode={count?.kind === "number" ? "decimal" : undefined} value={value} onChange={(e) => setValue(e.target.value)} />
          )}
          <Button size="sm" disabled={busy || !value.trim()} onClick={() => send(true)}>
            Use it
          </Button>
          <Button size="sm" variant="ghost" disabled={busy} onClick={() => send(false)}>
            Not right
          </Button>
          {item.recorded !== null && String(item.recorded) !== value ? <span className="text-xs text-muted-foreground">Recorded now: {String(item.recorded)}</span> : null}
        </div>
      ) : null}
      <FormError message={error} />
    </li>
  );
}

const MIC_WORDS: Record<string, string> = {
  NotAllowedError: "Your browser didn't allow the microphone. Allow it for this site in your browser's settings, or type your notes.",
  NotFoundError: "No microphone was found. Type your notes instead.",
  NotReadableError: "Another app is using the microphone. Close it and try again, or type your notes.",
};

type Held = { blob: Blob; seconds: number; key: string };

/** Records a note on this device, then sends it. A recording that doesn't upload stays here to send again. */
function Dictate({ assessmentId, price }: { assessmentId: Id<"assessments">; price: number }) {
  const { companyId } = useCompany();
  const uploadUrl = useMutation(api.commercialReading.recordingUrl);
  const dictate = useMutation(api.commercialReading.dictate);
  const { busy, error, run } = useRun();
  const [seconds, setSeconds] = useState<number | null>(null);
  const [held, setHeld] = useState<Held | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const stop = () => {
    if (timer.current) clearInterval(timer.current);
    timer.current = null;
    if (recorder.current?.state === "recording") recorder.current.stop();
  };
  // Leaving the page turns the microphone off.
  useEffect(() => stop, []);

  const start = async () => {
    setProblem(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setProblem("This browser can't record. Type your notes instead.");
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (caught) {
      setProblem(MIC_WORDS[(caught as DOMException)?.name] ?? "The microphone couldn't be started. Type your notes instead.");
      return;
    }
    const media = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    const began = Date.now();
    media.ondataavailable = (event) => {
      if (event.data.size) chunks.push(event.data);
    };
    media.onstop = () => {
      for (const track of stream.getTracks()) track.stop();
      setSeconds(null);
      const length = Math.min(MAX_DICTATION_SECONDS, Math.max(1, Math.round((Date.now() - began) / 1000)));
      if (chunks.length) setHeld({ blob: new Blob(chunks, { type: media.mimeType || "audio/webm" }), seconds: length, key: crypto.randomUUID() });
    };
    recorder.current = media;
    media.start(1000);
    setSeconds(0);
    timer.current = setInterval(() => {
      const now = Math.floor((Date.now() - began) / 1000);
      setSeconds(now);
      if (now >= MAX_DICTATION_SECONDS) stop();
    }, 500);
  };

  const send = (note: Held) =>
    void run(async () => {
      const url = await uploadUrl({ companyId });
      const response = await fetch(url, { method: "POST", headers: { "Content-Type": note.blob.type.split(";")[0]! }, body: note.blob });
      if (!response.ok) throw new InputNotice("The recording didn't upload. It's still on this device; send it again.");
      const { storageId } = (await response.json()) as { storageId: Id<"_storage"> };
      await dictate({ companyId, assessmentId, storageId, seconds: note.seconds, clientKey: note.key });
      setHeld(null);
    });

  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {seconds !== null ? (
          <Button size="sm" variant="outline" onClick={stop}>
            Stop ({clock(seconds)})
          </Button>
        ) : held ? (
          <>
            <Button size="sm" disabled={busy} onClick={() => send(held)}>
              Turn {clock(held.seconds)} into notes · {credits(price)}
            </Button>
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setHeld(null)}>
              Delete recording
            </Button>
          </>
        ) : (
          <Button size="sm" variant="outline" onClick={() => void start()}>
            <Mic aria-hidden className="size-4" /> Speak your notes
          </Button>
        )}
        {seconds !== null ? <span role="status" className="text-xs text-muted-foreground">Recording, up to 10 minutes</span> : null}
      </div>
      {held ? <p className="text-xs text-muted-foreground">The recording goes to ElevenLabs, Selestial&apos;s transcription provider, and is deleted once it&apos;s turned into words. Leave out door and alarm codes.</p> : null}
      <FormError message={problem ?? error} />
    </div>
  );
}

/** A dictated note's words, to read and correct before they go in the notes. */
function Transcript({ dictation }: { dictation: NonNullable<View["dictation"]> }) {
  const { companyId } = useCompany();
  const use = useMutation(api.commercialReading.useTranscript);
  const { busy, error, run } = useRun();
  const [text, setText] = useState(dictation.transcript ?? "");
  return (
    <div className="grid gap-2 rounded-xl border border-border bg-card p-3">
      <label className="grid gap-1.5 text-sm">
        <span className="font-medium text-strong">What you said</span>
        <textarea className={fieldClass("min-h-24 py-2")} value={text} onChange={(e) => setText(e.target.value)} />
      </label>
      <p className="text-xs text-muted-foreground">Check the numbers, then add it.</p>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" disabled={busy || !text.trim()} onClick={() => void run(() => use({ companyId, readingId: dictation._id, text }))}>
          Add to notes
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => void run(() => use({ companyId, readingId: dictation._id, text: null }))}>
          Throw away
        </Button>
      </div>
      <FormError message={error} />
    </div>
  );
}

/**
 * Notes for one commercial walkthrough, typed or spoken, and AI's suggestions from them. Everything AI finds shows where
 * it came from and waits for a person. Without AI the notes and counts work the same.
 */
export function WalkthroughPanel({ assessmentId }: { assessmentId: Id<"assessments"> }) {
  const { companyId } = useCompany();
  const view = useQuery(api.commercialReading.view, { companyId, assessmentId });
  const record = useMutation(api.assessments.record);
  const read = useMutation(api.commercialReading.read);
  const { busy, error, run } = useRun();
  const [typed, setTyped] = useState<string | null>(null);
  if (view === undefined) return <Skeleton className="h-32 rounded-lg" />;
  if (!view) return null;
  const notes = typed ?? view.notes;
  const saveNotes = async () => {
    if (typed === null || typed === view.notes) return;
    await record({ companyId, assessmentId, findings: { notes: typed }, finish: false });
    setTyped(null);
  };
  const working = view.reading?.status === "working";
  const waiting = view.reading?.suggestions.filter((item) => !item.decided).length ?? 0;
  return (
    <section aria-label="Walkthrough notes" className="grid gap-3 rounded-lg bg-muted/40 p-3 text-sm">
      {view.open ? (
        <div className="grid gap-2">
          <label className="grid gap-1.5">
            <span className="font-medium text-strong">Notes</span>
            <textarea className={fieldClass("min-h-24 py-2")} placeholder="Rooms, sizes, counts, who supplies what. Leave out door and alarm codes." value={notes} onChange={(e) => setTyped(e.target.value)} />
          </label>
          <div className="flex flex-wrap items-start gap-2">
            <Button size="sm" variant="outline" disabled={busy || typed === null || typed === view.notes} onClick={() => void run(saveNotes)}>
              Save notes
            </Button>
            {view.allowed && view.dictate.credits !== null && view.dictation?.status !== "working" && view.dictation?.status !== "ready" ? <Dictate assessmentId={assessmentId} price={view.dictate.credits} /> : null}
          </div>
          {view.dictation?.status === "working" ? <p role="status" className="text-xs text-muted-foreground">Turning your recording into words…</p> : null}
          {view.dictation?.status === "failed" ? <p className="text-xs text-warning-foreground">{view.dictation.problem}</p> : null}
          {view.dictation?.status === "ready" ? <Transcript key={view.dictation._id} dictation={view.dictation} /> : null}
        </div>
      ) : null}
      {!view.allowed ? (
        <p className="text-xs text-muted-foreground">{view.why} You can still record every count yourself.</p>
      ) : view.read.credits === null ? (
        <p className="text-xs text-muted-foreground">{view.read.why}</p>
      ) : (
        <div className="grid gap-1.5">
          <div>
            <Button
              size="sm"
              variant="outline"
              disabled={busy || working || (!notes.trim() && !view.photos)}
              onClick={() =>
                void run(async () => {
                  if (view.open) await saveNotes();
                  await read({ companyId, assessmentId });
                })
              }
            >
              <Sparkles aria-hidden className="size-4" /> Find counts in the notes{view.photos ? " and photos" : ""} · {credits(view.read.credits)}
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">
            {view.photos > view.maxPhotos ? `Reads the first ${view.maxPhotos} of ${view.photos} photos. ` : ""}Suggestions only. Sizes are never taken from photos, and reading again is free until the notes or photos change.
          </p>
        </div>
      )}
      <FormError message={error} />
      {working ? <p role="status" className="text-xs text-muted-foreground">Reading. You can keep working.</p> : null}
      {view.reading?.status === "failed" ? <p className="text-xs text-warning-foreground">{view.reading.problem}</p> : null}
      {view.reading?.status === "ready" ? (
        <div className="grid gap-2">
          <p role="status" className="font-medium text-strong">
            {view.reading.suggestions.length === 0 ? "Nothing in the notes or photos answered the questions." : waiting ? `${waiting} to check` : "All checked"}
          </p>
          {view.reading.skipped.length ? <p className="text-xs text-muted-foreground">Couldn&apos;t open photo {view.reading.skipped.join(", ")}.</p> : null}
          <ul className="grid gap-2">
            {view.reading.suggestions.map((item) => (
              <SuggestionRow key={`${view.reading!._id}-${item.index}`} item={item} readingId={view.reading!._id} />
            ))}
          </ul>
          {view.reading.unclear.length ? (
            <div>
              <p className="text-xs font-medium text-strong">Worth asking</p>
              <ul className="list-disc pl-5 text-xs text-muted-foreground">
                {view.reading.unclear.map((words) => (
                  <li key={words}>{words}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
