/**
 * ElevenLabs speech to text (Scribe), for voice notes and training recordings in Company Knowledge.
 *
 * POST https://api.elevenlabs.io/v1/speech-to-text, multipart, key in `xi-api-key` (read from ELEVENLABS_API_KEY on
 * the Convex deployment only). The recording is not uploaded through Selestial's servers: ElevenLabs fetches it once
 * from a short-lived storage link (`source_url`), so a long recording never has to fit in an action's memory.
 * Speakers are labelled (`diarize`), and the answer carries each word's timing and the recording's length, which
 * is what the company is charged for.
 *
 * Checked against ElevenLabs' models overview and API reference on December 6, 2026. Not yet called live.
 */
import { AiError, aiError } from "./errors";
import { providerFetch } from "./http";
import { PROVIDER_KEYS, REGISTRY } from "./registry";

export const TRANSCRIBE_URL = "https://api.elevenlabs.io/v1/speech-to-text";

export type Transcript = {
  /** The words, one line per turn, each led by its speaker when there was more than one. */
  text: string;
  /** The recording's length in seconds, as ElevenLabs measured it. */
  seconds: number;
  language: string | null;
  speakers: number;
};

export type TranscribeOutcome = { ok: true; transcript: Transcript } | { ok: false; kind: AiError["kind"]; note: string };

type Word = { text?: unknown; type?: unknown; start?: unknown; end?: unknown; speaker_id?: unknown };

/** Turns ElevenLabs' words into readable turns. Pure, so it is tested without the network. */
export function shapeTranscript(body: unknown): Transcript | null {
  if (!body || typeof body !== "object") return null;
  const raw = body as { text?: unknown; words?: unknown; language_code?: unknown; audio_duration_secs?: unknown };
  const words = Array.isArray(raw.words) ? (raw.words as Word[]) : [];
  const turns: { speaker: string | null; text: string }[] = [];
  let lastEnd = 0;
  for (const word of words) {
    if (typeof word.text !== "string" || word.type === "audio_event") continue;
    if (typeof word.end === "number" && word.end > lastEnd) lastEnd = word.end;
    const speaker = typeof word.speaker_id === "string" ? word.speaker_id : null;
    const last = turns[turns.length - 1];
    if (last && last.speaker === speaker) last.text += word.text;
    else if (word.type === "spacing" && last) last.text += word.text;
    else turns.push({ speaker, text: word.text });
  }
  const speakers = new Set(turns.map((t) => t.speaker).filter((s): s is string => s !== null));
  const names = new Map([...speakers].map((id, i) => [id, `Speaker ${i + 1}`]));
  const text = turns.length
    ? turns
        .map((t) => t.text.replace(/\s+/g, " ").trim())
        .map((line, i) => (speakers.size > 1 && turns[i].speaker ? `${names.get(turns[i].speaker!)}: ${line}` : line))
        .filter(Boolean)
        .join("\n\n")
    : typeof raw.text === "string"
      ? raw.text.trim()
      : "";
  const measured = typeof raw.audio_duration_secs === "number" && Number.isFinite(raw.audio_duration_secs) ? raw.audio_duration_secs : lastEnd;
  return { text, seconds: Math.max(0, Math.round(measured)), language: typeof raw.language_code === "string" ? raw.language_code : null, speakers: Math.max(speakers.size, text ? 1 : 0) };
}

type Transcriber = (input: { url: string; mimeType: string }) => Promise<TranscribeOutcome>;
let override: Transcriber | null = null;
/** Tests only: stands in for ElevenLabs. */
export function setTranscriberForTests(next: Transcriber | null) {
  override = next;
}

/** Transcribes the recording at `url` (a short-lived storage link). Never throws: the outcome says what happened. */
export async function transcribe(input: { url: string; mimeType: string }): Promise<TranscribeOutcome> {
  if (override) return override(input);
  const entry = REGISTRY.transcribe.primary;
  const key = process.env[PROVIDER_KEYS.elevenlabs]?.trim();
  if (!key) return { ok: false, kind: "not_configured", note: "Transcription isn't set up on Selestial yet. Nothing was charged." };
  const form = new FormData();
  form.append("model_id", entry.model);
  form.append("source_url", input.url);
  form.append("diarize", "true");
  form.append("tag_audio_events", "false");
  form.append("timestamps_granularity", "word");
  try {
    const response = await providerFetch("elevenlabs", TRANSCRIBE_URL, { method: "POST", headers: { "xi-api-key": key }, body: form, timeoutMs: entry.timeoutMs });
    const shaped = shapeTranscript(await response.json());
    if (!shaped) throw aiError("invalid_output");
    return { ok: true, transcript: shaped };
  } catch (error) {
    const kind = error instanceof AiError ? error.kind : "outage";
    const note =
      kind === "business_refusal"
        ? `${(error as AiError).words} Nothing was charged.`
        : kind === "rejected_input"
        ? "ElevenLabs couldn't read this recording. Check it plays, then add it again. Nothing was charged."
        : kind === "uncertain" || kind === "timeout"
          ? "The transcription took too long to come back. Nothing was charged; try again."
          : "Transcription isn't available right now. Nothing was charged; try again shortly.";
    return { ok: false, kind, note };
  }
}
