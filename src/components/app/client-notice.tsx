"use client";

/**
 * Telling a client about a change to their visit or plan: the exact message, and the person's choice about it. The same
 * control in Calendar, a visit's own page, a client's plan and a Sales plan, so a change made in one place is told the same
 * way as in another (docs/notifications/01-matrix.md).
 *
 * The answer starts at "tell them". Nothing is assumed from silence: "already told them" is kept with who said so and when,
 * and "don't tell them from here" is kept too, so nobody later believes the client knows.
 */
import { useId } from "react";

import { Mail, MessageSquareText } from "@/components/icons";
import { RadioGroup } from "@/components/ui/selection";
import { cn } from "@/lib/utils";

export type ClientChoice = "notify" | "told" | "none";
export type ClientNoticePreview = { ready: boolean; words: string; channel: "sms" | "email" | null; message: { subject: string | null; body: string } | null; nothing?: boolean };
/** What the server says became of the notice once the change was made. */
export type ClientNoticeResult = { status: "queued" | "held" | "not_sent" | "told" | "not_chosen" | "waiting"; words: string } | null | undefined;

/** One message as the reader would see it. */
export function NoticeWords({ channel, message, className }: { channel: "sms" | "email" | null; message: { subject: string | null; body: string }; className?: string }) {
  const Icon = channel === "email" ? Mail : MessageSquareText;
  return (
    <figure className={cn("grid gap-1.5", className)}>
      <figcaption className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
        <Icon aria-hidden className="size-3.5" />
        {channel === "email" ? "The email they would get" : "The text they would get"}
      </figcaption>
      <blockquote className="rounded-xl border border-border bg-card px-3 py-2 text-sm leading-relaxed break-words whitespace-pre-line text-strong">
        {message.subject ? <span className="mb-1 block font-semibold">{message.subject}</span> : null}
        {message.body}
      </blockquote>
    </figure>
  );
}

export function ClientNoticeChoice({ preview, value, onChange, disabled }: { preview: ClientNoticePreview | undefined; value: ClientChoice; onChange: (next: ClientChoice) => void; disabled?: boolean }) {
  const headingId = useId();
  if (preview === undefined) return <p className="text-sm text-muted-foreground">Working out what the client would be told…</p>;
  if (preview.nothing) return <p className="text-sm text-muted-foreground">{preview.words}</p>;
  // `words` of the older screens carries the message too; the message is shown on its own here.
  const how = preview.message && preview.ready ? preview.words.split(": \u201c")[0] : preview.words;
  return (
    <div className="grid gap-2.5">
      <h3 id={headingId} className="text-sm font-medium text-strong">
        Client
      </h3>
      <RadioGroup
        aria-labelledby={headingId}
        value={value}
        onValueChange={onChange}
        disabled={disabled}
        options={[
          preview.ready
            ? { value: "notify", label: "Tell the client", description: `${how}.` }
            : { value: "notify", label: "Have someone tell them", description: `${how.replace(/^Not possible: /, "They can't be messaged: ").replace(/\.$/, "")}. A person gets a to-do to reach them.` },
          { value: "told", label: "I already told them", description: "Kept with your name and the time. Nothing is sent." },
          { value: "none", label: "Don't tell them from here", description: "Nothing is sent, and the visit says they were not told." },
        ]}
      />
      {value === "notify" && preview.ready && preview.message ? <NoticeWords channel={preview.channel} message={preview.message} /> : null}
    </div>
  );
}

/** What became of the notice, said no more surely than it is known. A queued message is never called delivered. */
export function noticeOutcome(result: ClientNoticeResult): string | null {
  if (!result) return null;
  if (result.status === "not_sent") return `The change is saved, but the client was not told. ${result.words} Someone has a to-do to reach them.`;
  if (result.status === "held") return `The change is saved. The client's message is waiting: ${result.words}`;
  return result.words;
}

/** The crew a change takes off, before it is made. An offer that never reached anyone isn't here: there is nobody to tell. */
export function CrewTold({ crew }: { crew: { cleanerId: string; name: string; accepted: number; offered: number; dates: string }[] | undefined }) {
  if (!crew?.length) return null;
  return (
    <div className="grid gap-1.5">
      <h3 className="text-sm font-medium text-strong">Crew</h3>
      <ul className="grid gap-1 text-sm text-muted-foreground">
        {crew.map((row) => (
          <li key={row.cleanerId}>
            <span className="font-medium text-strong">{row.name}</span> gets one text saying {row.accepted ? "not to travel" : "the offer is no longer open"}: {row.dates}.
          </li>
        ))}
      </ul>
    </div>
  );
}
