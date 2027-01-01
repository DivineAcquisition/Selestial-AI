"use client";

/**
 * The communication designer (docs/workflows/06-communication-designer.md): how one workflow message is written, and
 * what it is. `MessageInspector` says who sends it, to whom, when, under which permission and what stops it, and opens
 * from the message's step in the workflow's list or map. `MessageDesigner` edits its wording: the agent's standard
 * words, the owner's exact words, a template AI personalizes, or words AI writes from instructions.
 *
 * Every preview uses fictional examples, or a real record through the screen's own preview (sending nothing). Where AI
 * would write, a labeled example stands in: nothing here calls AI. Links show as "secure link", never a token. The
 * checks are lib/workflows/messageDesign.ts, the same the server runs again on save.
 */
import { Lock, Mail, MessageSquareText, Sparkles } from "@/components/icons";
import { useRef } from "react";

import { Field, TextArea, TextInput } from "@/components/app/form";
import { Button } from "@/components/ui/button";
import { RadioGroup } from "@/components/ui/selection";
import { cn } from "@/lib/utils";

import { countSegments } from "../../../../convex/lib/messagingBilling/segments";
import { cleanDesign, compose, LINK, MESSAGE_MODES, MODE_WORDS, PERSONAL_LINE, sampleValues, switchMode, type MessageDesign, type MessageMode, type MessageSpec } from "../../../../convex/lib/workflows/messageDesign";

/** What the inspector says about a message. Every line is in the owner's words, from the screen's own data. */
export type MessageFacts = {
  /** "either": the conversation's own channel, a text or an email (Sales follows up where the customer wrote). */
  channel: "email" | "sms" | "either";
  sender: string;
  replyTo?: string | null;
  recipient: string;
  purpose: string;
  timing: string;
  window: string;
  permission: string;
  replies: string;
  stops: readonly string[];
  cost: string;
};

export type AiWriting = { ready: boolean; credits: number | null; why: string | null };

/** A link of about the length the sender makes, for counting a text's segments. */
const SAMPLE_LINK = `https://selestial.io/c/x/${"x".repeat(43)}`;

/** The words a preview shows: fictional examples, and a labeled example where AI would write. */
export function previewWords(spec: MessageSpec, design: MessageDesign, company: string) {
  const clean = cleanDesign(design);
  const example = clean.mode === "personalize" ? { line: spec.fixtures.line } : clean.mode === "instructions" ? { body: spec.fixtures.body } : undefined;
  const words = compose(clean, spec, sampleValues(spec, company), example);
  return { ...words, example: clean.mode === "personalize" ? spec.fixtures.line : clean.mode === "instructions" ? "body" : null };
}

/** Who, what, when and under which rules: shown when the message's step is opened in the list or the map. */
export function MessageInspector({ facts, spec, design, company }: { facts: MessageFacts; spec: MessageSpec; design: MessageDesign; company: string }) {
  const words = previewWords(spec, design, company);
  const rows: [string, React.ReactNode][] = [
    ["Channel", facts.channel === "email" ? "Email" : facts.channel === "sms" ? "Text message" : "The conversation’s own: a text, or an email with the subject"],
    ["From", facts.sender],
    ...(facts.channel !== "sms" && facts.replyTo ? [["Replies go to", facts.replyTo] as [string, React.ReactNode]] : []),
    ["To", facts.recipient],
    ["Purpose", facts.purpose],
    ["When", facts.timing],
    ["Sending hours", facts.window],
    ["Permission", facts.permission],
    ["A reply", facts.replies],
    [
      "Stops when",
      <ul key="stops" className="grid gap-0.5">
        {facts.stops.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>,
    ],
    ["Cost", facts.cost],
    ["Wording", MODE_WORDS[cleanDesign(design).mode].label],
  ];
  return (
    <div className="grid gap-2">
      <dl className="grid gap-1.5 text-xs">
        {rows.map(([label, value]) => (
          <div key={label} className="grid gap-0.5">
            <dt className="font-medium text-muted-foreground">{label}</dt>
            <dd className="text-strong">{value}</dd>
          </div>
        ))}
      </dl>
      <div className="grid gap-1 border-t border-border pt-2 text-xs">
        <p className="font-medium text-muted-foreground">Example{words.example ? ", with a labeled example of AI’s words" : ""}</p>
        {facts.channel !== "sms" ? <p className="font-semibold text-strong">{words.subject}</p> : null}
        <p className="line-clamp-4 whitespace-pre-line text-strong">{words.body.split(LINK).join("[secure link]")}</p>
      </div>
    </div>
  );
}

/** One field's button: puts it where the cursor is in the subject or the message. */
type Target = "subject" | "body";

export function MessageDesigner({
  spec,
  design,
  onChange,
  disabled,
  facts,
  ai,
  company,
  footer,
  smsFooter,
  problem,
  recordPreview,
  part = "all",
}: {
  spec: MessageSpec;
  design: MessageDesign;
  onChange: (next: MessageDesign) => void;
  disabled?: boolean;
  facts: MessageFacts;
  ai: AiWriting;
  company: string;
  /** What the agent adds after every email, as it will read. */
  footer?: string;
  /** What the agent adds after every text, if anything. */
  smsFooter?: string | null;
  /** What is wrong with the wording, in the words a person reads. */
  problem: string | null;
  /** The screen's preview with one real record, sending nothing. */
  recordPreview?: React.ReactNode;
  /** The wording and its preview together, or one of them where the screen shows them apart. */
  part?: "all" | "wording" | "preview";
}) {
  const subjectRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const target = useRef<Target>("body");
  const clean = cleanDesign(design);
  const mode = clean.mode;
  const words = previewWords(spec, clean, company);
  const ids = { mode: `${spec.kind}-mode`, preview: `${spec.kind}-preview` };

  const insert = (token: string) => {
    const where: Target = token === LINK || token === PERSONAL_LINE || mode === "instructions" ? "body" : target.current;
    const element = where === "subject" ? subjectRef.current : bodyRef.current;
    const current = (where === "subject" ? clean.subject : clean.body) ?? "";
    const start = element?.selectionStart ?? current.length;
    const end = element?.selectionEnd ?? current.length;
    const next = `${current.slice(0, start)}${token}${current.slice(end)}`;
    onChange({ ...clean, [where]: next });
    requestAnimationFrame(() => {
      element?.focus();
      element?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const modeOptions = MESSAGE_MODES.map((value) => ({
    value,
    label: MODE_WORDS[value].label,
    description: value === "personalize" || value === "instructions" ? `${MODE_WORDS[value].detail}${ai.ready && ai.credits ? ` ${ai.credits} ${ai.credits === 1 ? "credit" : "credits"} each time AI’s words are used.` : ""}` : MODE_WORDS[value].detail,
  }));
  const usesAi = mode === "personalize" || mode === "instructions";
  const segments = facts.channel !== "email" ? countSegments(`${words.body}${smsFooter ? `\n${smsFooter}` : ""}`.split(LINK).join(SAMPLE_LINK)) : null;
  const fields = spec.fields.filter((field) => !(mode === "instructions" && field.token === LINK));

  const preview = (
    <section aria-labelledby={ids.preview} className={cn("grid gap-2", part === "all" && "border-t border-border pt-3")}>
      <p id={ids.preview} className="flex flex-wrap items-center gap-2 text-sm font-medium text-strong">
        {facts.channel === "email" ? <Mail aria-hidden className="size-4" /> : <MessageSquareText aria-hidden className="size-4" />}
        Preview with a fictional {spec.audience}
      </p>
      {facts.channel !== "email" ? <SmsPreview body={words.body} example={words.example} footer={smsFooter ?? undefined} /> : null}
      {facts.channel !== "sms" ? <EmailPreview facts={facts} subject={words.subject} body={words.body} example={words.example} footer={footer} /> : null}
      <p className="text-xs text-muted-foreground">
        {words.example ? "The highlighted words are a labeled example. AI writes each person’s own when the message is due, and code checks them first. " : ""}
        {segments ? `${segments.segments} SMS ${segments.segments === 1 ? "segment" : "segments"} with a typical link${segments.encoding === "ucs2" ? " (special characters make each segment shorter)" : ""}. ` : `${words.body.length} of ${spec.limits.body} characters. `}
        {facts.cost}
      </p>
      {spec.locked.length ? (
        <ul className="grid gap-0.5 text-xs text-muted-foreground">
          {spec.locked.map((line) => (
            <li key={line} className="flex items-start gap-1.5">
              <Lock aria-hidden className="mt-0.5 size-3 shrink-0" />
              {line}
            </li>
          ))}
        </ul>
      ) : null}
      {recordPreview}
    </section>
  );
  if (part === "preview") return preview;

  return (
    <fieldset className={cn("grid gap-3", part === "all" && "rounded-xl border border-border bg-background p-3")} disabled={disabled}>
      <legend className={cn("text-sm font-medium text-strong", part === "all" ? "px-1" : "mb-3")}>The {spec.label}’s wording</legend>
      <Field label="How it’s written">
        <RadioGroup<MessageMode> value={mode} onValueChange={(next) => onChange(switchMode(clean, next, spec))} options={modeOptions} disabled={disabled} density="compact" />
      </Field>
      {usesAi && !ai.ready ? (
        <p role="status" className="rounded-lg border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 px-3 py-2 text-xs text-strong">
          {ai.why ?? "AI writing can’t run yet."} Until it can, {mode === "personalize" ? "the message goes without the personal line" : "the agent’s standard wording goes"}. You can still draft and test this.
        </p>
      ) : null}

      {mode === "standard" ? (
        <div className="grid gap-2">
          <p className="text-xs text-muted-foreground">The agent’s own words, the same for everyone. Want to change them?</p>
          <div>
            <Button type="button" size="xs" variant="outline" onClick={() => onChange(switchMode(clean, "exact", spec))}>
              Start from these words
            </Button>
          </div>
        </div>
      ) : (
        <div className="grid gap-3">
          {facts.channel !== "sms" ? (
            <Field label="Subject" hint={[facts.channel === "either" ? "Used when the conversation is by email." : "", mode === "instructions" ? "AI never changes the subject." : ""].filter(Boolean).join(" ") || undefined}>
              <TextInput ref={subjectRef} value={clean.subject ?? ""} maxLength={spec.limits.subject} onFocus={() => (target.current = "subject")} onChange={(event) => onChange({ ...clean, subject: event.target.value })} />
            </Field>
          ) : null}
          {mode === "instructions" ? (
            <Field label="Instructions for AI" hint="What the message should say, and how. AI uses only these and the approved details; it never types a price, a date or a link.">
              <TextArea value={clean.instructions ?? ""} maxLength={spec.limits.instructions} rows={4} onChange={(event) => onChange({ ...clean, instructions: event.target.value })} />
            </Field>
          ) : (
            <Field label="Message" hint={mode === "personalize" ? `AI writes one sentence where ${PERSONAL_LINE} is. Everything else goes exactly as written.` : "Exactly as written, with the details filled in."}>
              <TextArea ref={bodyRef} value={clean.body ?? ""} maxLength={spec.limits.body} rows={7} onFocus={() => (target.current = "body")} onChange={(event) => onChange({ ...clean, body: event.target.value })} />
            </Field>
          )}
          {mode !== "instructions" ? (
            <div className="grid gap-1.5">
              <p className="text-xs font-medium text-strong">Insert a detail</p>
              <ul className="flex flex-wrap gap-1.5" aria-label="Details you can insert">
                {fields.map((field) => (
                  <li key={field.token}>
                    <Button type="button" size="xs" variant="outline" onClick={() => insert(field.token)} aria-label={`Insert ${field.label}`}>
                      {field.label}
                    </Button>
                  </li>
                ))}
                {mode === "personalize" && !(clean.body ?? "").includes(PERSONAL_LINE) ? (
                  <li>
                    <Button type="button" size="xs" variant="outline" onClick={() => insert(PERSONAL_LINE)}>
                      <Sparkles aria-hidden /> AI’s sentence
                    </Button>
                  </li>
                ) : null}
              </ul>
              <p className="text-xs text-muted-foreground">
                {fields
                  .filter((field) => field.fallback !== null || field.protected)
                  .map((field) => (field.fallback !== null ? `${field.label}: “${field.fallback}” when the record has none.` : `${field.label}: always the record’s own.`))
                  .join(" ")}
              </p>
            </div>
          ) : (
            <p className="text-xs text-muted-foreground">AI may use {spec.fields.map((field) => field.token).join(", ")}: Selestial fills them in from the record. {spec.fields.some((field) => field.protected) ? "Prices and dates are only ever the record’s own." : ""}</p>
          )}
          {mode === "personalize" ? (
            <Field label="Note for AI’s sentence" hint="Optional. What the sentence should do. AI may state a figure only if you wrote it here.">
              <TextArea value={clean.instructions ?? ""} maxLength={spec.limits.instructions} rows={2} onChange={(event) => onChange({ ...clean, instructions: event.target.value })} />
            </Field>
          ) : null}
          {problem ? <p className="text-xs text-warning-foreground">{problem}</p> : null}
        </div>
      )}

      {part === "all" ? preview : null}
    </fieldset>
  );
}

/** The body with the link as a chip and AI's example marked, so neither is mistaken for the real thing. */
function Body({ body, example }: { body: string; example: string | null }) {
  const marked = example && example !== "body" ? body.split(example) : [body];
  return (
    <>
      {marked.map((piece, index) => (
        <span key={index}>
          {piece.split(LINK).map((part, at) => (
            <span key={at}>
              {at > 0 ? <span className="mx-0.5 inline-flex items-center rounded-md bg-brand-500/10 px-1.5 text-xs font-medium text-brand-300">secure link</span> : null}
              {part}
            </span>
          ))}
          {index < marked.length - 1 ? (
            <mark className="rounded bg-info/10 px-0.5 text-strong" title="A labeled example of AI’s sentence">
              {example}
            </mark>
          ) : null}
        </span>
      ))}
    </>
  );
}

function EmailPreview({ facts, subject, body, example, footer }: { facts: MessageFacts; subject: string; body: string; example: string | null; footer?: string }) {
  return (
    <figure className={cn("grid gap-2 rounded-xl border bg-card p-3 text-sm", example === "body" ? "border-info/50" : "border-border")}>
      <dl className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-2 gap-y-0.5 text-xs">
        <dt className="text-muted-foreground">From</dt>
        <dd className="text-strong">{facts.sender}</dd>
        {facts.replyTo ? (
          <>
            <dt className="text-muted-foreground">Replies go to</dt>
            <dd className="text-strong">{facts.replyTo}</dd>
          </>
        ) : null}
        <dt className="text-muted-foreground">Subject</dt>
        <dd className="font-semibold text-strong">{subject}</dd>
      </dl>
      {example === "body" ? <p className="text-xs font-medium text-info-foreground">Example of AI’s words, a labeled fixture. Nothing here was written by AI.</p> : null}
      <blockquote className="leading-relaxed whitespace-pre-line text-strong">
        <Body body={body} example={example} />
      </blockquote>
      {footer ? <p className="border-t border-border pt-2 text-xs whitespace-pre-line text-muted-foreground">{footer}</p> : null}
    </figure>
  );
}

function SmsPreview({ body, example, footer }: { body: string; example: string | null; footer?: string }) {
  return (
    <figure className="grid gap-1">
      {example === "body" ? <p className="text-xs font-medium text-info-foreground">Example of AI’s words, a labeled fixture. Nothing here was written by AI.</p> : null}
      <blockquote className={cn("max-w-sm rounded-2xl rounded-bl-md border bg-card px-3.5 py-2.5 text-sm leading-relaxed whitespace-pre-line text-strong", example === "body" ? "border-info/50" : "border-border")}>
        <Body body={body} example={example} />
        {footer ? `\n${footer}` : null}
      </blockquote>
    </figure>
  );
}
