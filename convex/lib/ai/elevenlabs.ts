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
import { boundUnits } from "../aiBudget/bounds";
import type { PaidAi } from "../aiBudget/paid";
import { AiError, aiError } from "./errors";
import { captionsFrom } from "../creative/manifest";
import type { Caption } from "../creative/scene";
import { base64ToBytes, providerFetch, readJson } from "./http";
import { PROVIDER_KEYS, REGISTRY, type ModelEntry } from "./registry";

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

/** What ElevenLabs measures may differ a little from the file's own timing: this much more is allowed for. */
const LENGTH_MARGIN = 1.05;
const LENGTH_EXTRA_SECONDS = 30;
const SCRIBE = "elevenlabs:scribe_v3:second";
const SPEECH = "elevenlabs:eleven_v4:character";

/**
 * Transcribes the recording at `url` (a short-lived storage link). Never throws: the outcome says what happened. `measure`
 * reads the recording's real length first (convex/recordings.ts): without it the most it could cost isn't known, and it isn't sent.
 */
export async function transcribe(spend: PaidAi, input: { url: string; mimeType: string }, measure: () => Promise<number | null>): Promise<TranscribeOutcome> {
  if (override) return override(input);
  const entry = REGISTRY.transcribe.primary;
  const key = process.env[PROVIDER_KEYS.elevenlabs]?.trim();
  if (!key) return { ok: false, kind: "not_configured", note: "Transcription isn't set up on Selestial yet. Nothing was charged." };
  const measured = await measure().catch(() => null);
  if (measured === null) return { ok: false, kind: "rejected_input", note: "Selestial couldn't tell how long this recording is, so it wasn't sent. Save it again as MP3, M4A or WAV and add it again. Nothing was charged." };
  const rate = boundUnits(SCRIBE, 1, Date.now());
  const form = new FormData();
  form.append("model_id", entry.model);
  form.append("source_url", input.url);
  form.append("diarize", "true");
  form.append("tag_audio_events", "false");
  form.append("timestamps_granularity", "word");
  try {
    const response = await providerFetch("elevenlabs", TRANSCRIBE_URL, {
      method: "POST",
      charge: {
        spend,
        bound: boundUnits(SCRIBE, measured * LENGTH_MARGIN + LENGTH_EXTRA_SECONDS, Date.now()),
        cost: (body) => {
          const seconds = (body as { audio_duration_secs?: unknown } | null)?.audio_duration_secs;
          if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 0 || !rate.ok) return null;
          return { micros: Math.ceil(seconds) * rate.micros, used: { seconds: Math.ceil(seconds) } };
        },
      },
      headers: { "xi-api-key": key }, body: form, timeoutMs: entry.timeoutMs });
    const shaped = shapeTranscript(await response.json());
    if (!shaped) throw aiError("invalid_output");
    return { ok: true, transcript: shaped };
  } catch (error) {
    const kind = error instanceof AiError ? error.kind : "outage";
    const note =
      kind === "budget"
        ? (error as AiError).words
        : kind === "business_refusal"
        ? `${(error as AiError).words} Nothing was charged.`
        : kind === "rejected_input"
        ? "ElevenLabs couldn't read this recording. Check it plays, then add it again. Nothing was charged."
        : kind === "uncertain" || kind === "timeout"
          ? "The transcription took too long to come back. Nothing was charged; try again."
          : "Transcription isn't available right now. Nothing was charged; try again shortly.";
    return { ok: false, kind, note };
  }
}

/** The licensed voice narration uses. A deployment setting, never a choice sent from a browser. */
export const narrationVoice = (env: Record<string, string | undefined> = process.env): string | null => {
  const id = env.ELEVENLABS_VOICE_ID?.trim() ?? "";
  return /^[A-Za-z0-9]{10,40}$/.test(id) ? id : null;
};

/**
 * Reads a script aloud: POST /v1/text-to-speech/{voice_id}/with-timestamps, which answers with the sound and when each
 * character is said, so captions follow the voice itself. Checked against ElevenLabs' reference on December 28, 2026; not
 * called live. One request: a lost answer is uncertain and is never sent again by itself.
 */
export async function speak(spend: PaidAi, model: ModelEntry, input: { text: string }): Promise<{ bytes: Uint8Array; durationMs: number; captions: Caption[] }> {
  const key = process.env[PROVIDER_KEYS.elevenlabs]?.trim();
  const voice = narrationVoice();
  if (!key || !voice) throw aiError("not_configured", "Narration isn’t set up yet.");
  // Priced by the character sent, which is known before it goes.
  const bound = boundUnits(SPEECH, input.text.length, Date.now());
  const response = await providerFetch("elevenlabs", `https://api.elevenlabs.io/v1/text-to-speech/${voice}/with-timestamps?output_format=mp3_44100_128`, { method: "POST", charge: { spend, bound, cost: () => (bound.ok ? { micros: bound.micros, used: { characters: input.text.length } } : null) }, timeoutMs: model.timeoutMs, waitWhenBusy: true, headers: { "xi-api-key": key, "Content-Type": "application/json" }, body: JSON.stringify({ text: input.text, model_id: model.model }) });
  const body = await readJson<{ audio_base64?: unknown; alignment?: { characters?: unknown; character_start_times_seconds?: unknown; character_end_times_seconds?: unknown } | null }>(response);
  const at = body.alignment;
  const numbers = (value: unknown): number[] | null => (Array.isArray(value) && value.every((n) => typeof n === "number" && Number.isFinite(n) && n >= 0) ? (value as number[]) : null);
  const characters = Array.isArray(at?.characters) ? (at.characters as unknown[]).map(String) : null;
  const starts = numbers(at?.character_start_times_seconds);
  const ends = numbers(at?.character_end_times_seconds);
  if (typeof body.audio_base64 !== "string" || !body.audio_base64 || !characters?.length || !starts || !ends || starts.length !== characters.length || ends.length !== characters.length) throw aiError("invalid_output", "The voice came back without its timing, so it wasn’t used.");
  return { bytes: base64ToBytes(body.audio_base64), durationMs: Math.round(Math.max(...ends) * 1000), captions: captionsFrom({ characters, starts, ends }) };
}
