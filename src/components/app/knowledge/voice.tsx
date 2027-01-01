"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useMutation, useQuery } from "convex/react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, useRun } from "@/components/app/form";
import { Notice } from "@/components/app/knowledge/shared";
import { Button } from "@/components/ui/button";
import { Select, SwitchRow } from "@/components/ui/selection";
import { RECORDING_ACCEPT, RECORDING_MAX_BYTES, RECORDING_MAX_SECONDS, recordingCredits, sourcePath } from "@/lib/app/knowledge";
import { InputNotice } from "@/lib/app/request-error";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

/** How long a recording is, read by the browser from the file itself. Null when the browser can't tell. */
function readDuration(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const media = document.createElement(file.type.startsWith("video/") ? "video" : "audio");
    const done = (seconds: number | null) => {
      URL.revokeObjectURL(url);
      resolve(seconds);
    };
    const timer = window.setTimeout(() => done(null), 8000);
    media.preload = "metadata";
    media.onloadedmetadata = () => {
      window.clearTimeout(timer);
      done(Number.isFinite(media.duration) && media.duration > 0 ? media.duration : null);
    };
    media.onerror = () => {
      window.clearTimeout(timer);
      done(null);
    };
    media.src = url;
  });
}

const minutesOf = (seconds: number) => Math.max(1, Math.round(seconds / 60));

/**
 * Voice notes and training recordings: uploaded, then transcribed by ElevenLabs once an Owner or Manager agrees to
 * the credits for its length (1 per started 10 minutes). The words become a source like any document; nothing is
 * used until entries drafted from it are approved.
 */
export function RecordingTeach() {
  const { companyId } = useCompany();
  const router = useRouter();
  const frame = useQuery(api.knowledgeBase.workspace, { companyId });
  const uploadUrl = useMutation(api.knowledgeSources.uploadUrl);
  const add = useMutation(api.knowledgeSources.addUpload);
  const [file, setFile] = useState<File | null>(null);
  const [seconds, setSeconds] = useState<number | null>(null);
  const [collectionId, setCollectionId] = useState<string | null>(null);
  const [keepOriginal, setKeepOriginal] = useState(false);
  const { busy, error, run, setError } = useRun();
  const tooBig = file ? file.size > RECORDING_MAX_BYTES : false;
  const tooLong = seconds !== null && seconds > RECORDING_MAX_SECONDS;
  return (
    <form
      className="grid gap-4 rounded-2xl border border-border bg-card px-4 py-4 sm:px-5"
      aria-label="Upload a recording"
      onSubmit={(e) => {
        e.preventDefault();
        if (!file) return;
        if (tooBig) return setError("Recordings can be up to 500 MB. Save a smaller copy (audio only is much smaller) and add it again.");
        if (tooLong) return setError("Recordings can be up to 3 hours long. Split it and add the parts.");
        void run(async () => {
          const url = await uploadUrl({ companyId });
          const response = await fetch(url, { method: "POST", headers: { "Content-Type": file.type || "application/octet-stream" }, body: file });
          if (!response.ok) throw new InputNotice("The recording didn’t upload. Try again.");
          const { storageId } = (await response.json()) as { storageId: Id<"_storage"> };
          const made = await add({ companyId, storageId, name: file.name, collectionId: collectionId ?? undefined, keepOriginal, durationSeconds: seconds ?? undefined });
          router.push(sourcePath(made.sourceId));
        });
      }}
    >
      <Field label="Recording" hint="A voice note, a training video or a recorded walkthrough: MP3, M4A, WAV, OGG, MP4, MOV or WebM. Up to 500 MB and 3 hours.">
        <input
          type="file"
          accept={RECORDING_ACCEPT}
          onChange={(e) => {
            const picked = e.target.files?.[0] ?? null;
            setFile(picked);
            setSeconds(null);
            if (picked) void readDuration(picked).then(setSeconds);
          }}
          className="block w-full text-sm text-strong file:mr-3 file:rounded-lg file:border-0 file:bg-brand-950 file:px-3 file:py-1.5 file:text-sm file:font-medium file:text-brand-300"
        />
      </Field>
      {file ? (
        <p className="text-sm text-strong" aria-live="polite">
          {seconds !== null
            ? `About ${minutesOf(seconds)} minute${minutesOf(seconds) === 1 ? "" : "s"}: transcribing it will use ${recordingCredits(seconds)} credit${recordingCredits(seconds) === 1 ? "" : "s"}. You'll confirm before anything is charged.`
            : "Selestial will show what transcribing it costs before anything is charged: 1 credit per started 10 minutes."}
        </p>
      ) : null}
      {frame ? (
        <Field label="Collection for its drafts" hint="Selestial suggests a collection for each draft; this is where the rest go.">
          <Select value={collectionId} emptyLabel="Let Selestial choose" placeholder="Let Selestial choose" options={frame.collections.map((c) => ({ value: c.id as string, label: c.name }))} onValueChange={setCollectionId} />
        </Field>
      ) : null}
      <SwitchRow
        density="compact"
        title="Keep the recording"
        description="Off: Selestial keeps only the words and deletes the recording once it is transcribed. On: it is kept so you can play it later; it is deleted when you remove the source."
        checked={keepOriginal}
        onChange={setKeepOriginal}
      />
      <Notice>The recording is sent to ElevenLabs, Selestial&apos;s transcription provider, by a short-lived link. Speakers are labelled Speaker 1, Speaker 2 and so on. Leave out recordings with door codes, card numbers or a client&apos;s private details.</Notice>
      <div>
        <Button type="submit" size="sm" disabled={busy || !file}>
          Upload the recording
        </Button>
      </div>
      <FormError message={error} />
    </form>
  );
}

/**
 * Calls HighLevel or Quo already transcribed: free, since the phone platform made the transcript. Transcription is
 * turned on in HighLevel or Quo itself; Selestial only reads what they made.
 */
export function CallTeach() {
  const { companyId, timezone } = useCompany();
  const router = useRouter();
  const calls = useQuery(api.knowledgeCalls.recent, { companyId });
  const add = useMutation(api.knowledgeCalls.add);
  const { busy, error, run } = useRun();
  return (
    <section className="grid gap-3 rounded-2xl border border-border bg-card px-4 py-4 sm:px-5" aria-label="Calls already transcribed">
      <div className="grid gap-1">
        <h3 className="font-heading text-sm tracking-tight text-strong">A call HighLevel or Quo already transcribed</h3>
        <p className="text-xs text-muted-foreground">Free: the phone platform made the transcript. Turn on call transcription in HighLevel or Quo itself; calls after that show up here once Selestial has read them.</p>
      </div>
      {calls === undefined ? (
        <p className="text-sm text-muted-foreground">Looking for calls…</p>
      ) : calls.calls.length === 0 ? (
        <Notice>No transcribed calls from the last 90 days yet. Connect HighLevel or Quo under Settings › Connected apps and turn on call transcription in their app.</Notice>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {calls.calls.map((call) => (
            <li key={call.id} className="flex flex-wrap items-start justify-between gap-3 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-strong">
                  {call.direction === "incoming" ? "From" : "To"} {call.with}
                  <span className="font-normal text-muted-foreground">
                    {" · "}
                    {new Date(call.occurredAt).toLocaleString("en-US", { timeZone: timezone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit" })}
                    {call.seconds ? ` · ${Math.max(1, Math.round(call.seconds / 60))} min` : ""}
                    {" · "}
                    {call.provider === "quo" ? "Quo" : "HighLevel"}
                  </span>
                </p>
                <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{call.preview}</p>
              </div>
              {call.sourceId ? (
                <Button size="sm" variant="secondary" onClick={() => router.push(sourcePath(call.sourceId!))}>
                  Open source
                </Button>
              ) : (
                <Button
                  size="sm"
                  disabled={busy}
                  onClick={() =>
                    void run(async () => {
                      const made = await add({ companyId, table: call.table, id: call.id });
                      router.push(sourcePath(made.sourceId));
                    })
                  }
                >
                  Teach from this call
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <FormError message={error} />
    </section>
  );
}

/** Teach Selestial › Voice notes and training recordings: a recording to transcribe, or a call already transcribed. */
export function VoiceTeach() {
  return (
    <div className="grid max-w-3xl gap-4">
      <RecordingTeach />
      <CallTeach />
    </div>
  );
}
