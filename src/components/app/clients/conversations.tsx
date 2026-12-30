"use client";

/**
 * A client's messages: texts and emails both ways, the team's own notes, and what is waiting to go, in one thread read from the
 * outbox and the client's replies. Before anything is sent the person sees who it goes to, at which address, and what the
 * sending rules say now.
 */
import { useMutation, useQuery } from "convex/react";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";

import { FOCUS, Line, Notice, TRACE, WHITE, Who } from "@/components/app/agreements/look";
import { SegmentEstimate } from "@/components/app/billing/segment-estimate";
import { useCompany } from "@/components/app/company";
import { useDetail } from "@/components/app/detail-panel";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { OpenButton } from "@/components/app/open-button";
import { CareOnRecord } from "@/components/app/screens/care/related";
import { useNow } from "@/components/app/use-now";
import { Clock, Lock, Mail, NotebookPenIcon, Phone, SendIcon, TriangleAlert } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { callClient, dayWord, phoneWords, visitWhen } from "@/lib/app/client-words";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { localDay } from "../../../../convex/lib/chat/localDay";
import { clock, day, when } from "./bits";
import { AgentFace, Box, linkText, Pills, Small } from "./look";
import { PartPage, type Profile } from "./profile";

type Thread = NonNullable<ReturnType<typeof useQuery<typeof api.clientConversations.thread>>>;
type Item = Thread["items"][number];
type Composer = NonNullable<ReturnType<typeof useQuery<typeof api.clientConversations.composer>>>;

export function ConversationsTab({ profile }: { profile: Profile }) {
  const { companyId } = useCompany();
  const now = useNow();
  const thread = useQuery(api.clientConversations.thread, { companyId, customerId: profile.id });
  const composer = useQuery(api.clientConversations.composer, { companyId, customerId: profile.id });
  return (
    <PartPage profile={profile} at="messages" title={thread === undefined || !now ? "Messages" : headline(thread, callClient(profile), now)}>
      {thread === undefined ? (
        <Skeleton className="h-96 rounded-3xl" />
      ) : (
        <div className="grid min-w-0 items-start gap-5 @4xl/main:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]">
          <Box className="grid gap-5" label="Messages">
            {thread.items.length ? <ThreadList items={thread.items} timezone={thread.timezone} profile={profile} /> : <Small>Texts, emails and your team’s notes show here in order.</Small>}
            {thread.hiddenBilling > 0 ? (
              <Small className="flex items-center gap-2">
                <Lock className="size-4 shrink-0" aria-hidden /> {thread.hiddenBilling} about bills. Only the Owner sees {thread.hiddenBilling === 1 ? "it" : "them"}.
              </Small>
            ) : null}
            <Compose profile={profile} composer={composer} />
            {thread.items.some((item) => item.type === "in") ? <Small>Their texts are kept as the first 200 characters, without links.</Small> : null}
          </Box>
          <aside aria-label="About these messages" className="grid min-w-0 gap-2.5">
            <Handling profile={profile} thread={thread} />
            <Reachable composer={composer} preferred={profile.communication} />
            <Scheduled thread={thread} who={callClient(profile)} />
            <CareOnRecord target={{ customerId: profile.id }} quietWhenEmpty className="rounded-3xl" />
          </aside>
        </div>
      )}
    </PartPage>
  );
}

/** Who spoke last, and when. */
function headline(thread: Thread, who: string, now: number): string {
  const last = thread.items.findLast((item) => (item.type === "in" ? item.kind === "message" : item.type === "out" && item.at <= now));
  if (!last) return "No messages yet.";
  const day = dayWord(last.at, now, thread.timezone);
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: thread.timezone, hour: "numeric", hourCycle: "h23" }).format(new Date(last.at)));
  const at = day === "today" ? (hour < 12 ? "this morning" : hour < 17 ? "this afternoon" : "this evening") : now - last.at < 1.5 * 86_400_000 ? "yesterday" : `on ${day}`;
  return `${last.type === "in" ? who : "You"} wrote ${at}.`;
}

/** Who answers: the agents, or a person who took over. From the record, never assumed. */
function Handling({ profile, thread }: { profile: Profile; thread: Thread }) {
  const { companyId } = useCompany();
  const takeOver = useMutation(api.clientConversations.takeOver);
  const resume = useMutation(api.clientConversations.resume);
  const { busy, error, run } = useRun();
  const [result, setResult] = useState<string | null>(null);
  const held = thread.held;
  const who = callClient(profile);
  return (
    <div className="grid gap-1.5">
      <Line
        picture={held ? <Who name={held.by} className="size-10" /> : <AgentFace agent="customer_care" />}
        trace={Boolean(held)}
        title={held ? (held.mine ? "You’re answering" : `${held.by} is answering`) : "Nobody has taken over"}
        detail={held ? `Since ${when(held.since, thread.timezone)}. Nothing an agent writes goes to ${who} until you hand it back.` : `What an agent writes to ${who} goes only after a person says yes.`}
      >
        {held ? (
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void run(async () => (await resume({ companyId, customerId: profile.id }), setResult("Handed back to the agents.")))}>
            Hand it back
          </Button>
        ) : (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            title="Stops anything an agent has waiting to go, and keeps new ones from being sent."
            onClick={() =>
              void run(async () => {
                const { stopped } = await takeOver({ companyId, customerId: profile.id });
                setResult(stopped ? `${stopped} agent message${stopped === 1 ? " was" : "s were"} stopped.` : "No agent message was waiting to go.");
              })
            }
          >
            Take over
          </Button>
        )}
      </Line>
      {result ? (
        <p role="status" className="px-1 text-sm text-muted-foreground">
          {result}
        </p>
      ) : null}
      <FormError message={error} />
    </div>
  );
}

function ThreadList({ items, timezone, profile }: { items: Item[]; timezone: string; profile: Profile }) {
  const [all, setAll] = useState(false);
  const recent = all ? items : items.slice(-30);
  const groups = useMemo(() => {
    const out: { day: string; items: Item[] }[] = [];
    for (const item of recent) {
      const label = day(item.at, timezone);
      const last = out.at(-1);
      if (last && last.day === label) last.items.push(item);
      else out.push({ day: label, items: [item] });
    }
    return out;
  }, [recent, timezone]);
  return (
    <div className="grid gap-3">
      {items.length > recent.length ? (
        <OpenButton onClick={() => setAll(true)} className={cn(linkText, "cursor-pointer justify-self-center")}>
          Show {items.length - recent.length} earlier
        </OpenButton>
      ) : null}
      <ol className="grid gap-4" aria-label="Messages and notes, oldest first">
        {groups.map((group) => (
          <li key={group.day} className="grid gap-3">
            <p className="text-center text-xs font-medium text-muted-foreground">{group.day}</p>
            <ol className="grid gap-3.5">
              {group.items.map((item) => (
                <li key={item.id}>{item.type === "note" ? <Note item={item} timezone={timezone} who={callClient(profile)} /> : item.type === "in" ? <Incoming item={item} timezone={timezone} /> : <Outgoing item={item} timezone={timezone} />}</li>
              ))}
            </ol>
          </li>
        ))}
      </ol>
    </div>
  );
}

const BUBBLE = "block rounded-[1.35rem] px-4 py-2.5 text-[0.95rem] leading-snug whitespace-pre-wrap [overflow-wrap:anywhere]";
const FAILED = new Set(["Failed", "Not sent"]);
const inline = cn("cursor-pointer font-medium text-brand-700 underline-offset-2 hover:underline dark:text-brand-300", FOCUS);

/** Who and when, in a few words; how and to which address is one press away. */
function Under({ says, bad, status, right, children }: { says: string; status?: string; bad?: boolean; right?: boolean; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className={cn("mt-0.5 px-1 text-xs text-muted-foreground", right && "text-right")}>
      <OpenButton aria-expanded={open} title="How it was sent" onClick={() => setOpen(!open)} className={cn("min-h-6 cursor-pointer rounded underline-offset-2 hover:underline pointer-coarse:min-h-8", FOCUS)}>
        {says}
        {status ? <span className={cn("font-medium", bad ? "text-destructive-foreground" : "text-strong")}>. {status}</span> : null}
      </OpenButton>
      {open ? <p className={cn("flex flex-wrap gap-x-2 gap-y-0.5", right && "justify-end")}>{children}</p> : null}
    </div>
  );
}

function Outgoing({ item, timezone }: { item: Extract<Item, { type: "out" }>; timezone: string }) {
  const open = useDetail();
  const waiting = item.scheduledFor !== null && item.status === "held";
  return (
    <article className="ml-auto grid w-fit max-w-[88%] justify-items-end @2xl/main:max-w-[76%]">
      {item.subject ? <p className="mb-1 px-1 text-sm font-semibold text-strong">{item.subject}</p> : null}
      <p className={cn(BUBBLE, "rounded-br-md", waiting ? "border border-dashed border-[#a78bfa] bg-transparent text-strong" : "bg-brand-500 text-white")}>{item.body}</p>
      <Under right says={`${item.by}, ${waiting ? `goes ${when(item.scheduledFor!, timezone)}` : clock(item.at, timezone)}`} status={waiting ? undefined : item.statusWords} bad={FAILED.has(item.statusWords)}>
        <span>
          By {item.channel === "sms" ? "text" : "email"} to {item.toName}
          {item.to ? ` at ${item.channel === "sms" ? phoneWords(item.to) : item.to}` : ""}.
        </span>
        {item.draftedBy === "agent" ? <span>An agent wrote it and a person said yes.</span> : null}
        {item.billing ? <span>About a bill.</span> : null}
        {item.about ? (
          item.about.table === "jobs" ? (
            <OpenButton className={inline} onClick={() => open({ kind: "job", id: item.about!.id as Id<"jobs"> })}>
              {item.about.label}
            </OpenButton>
          ) : (
            <span>{item.about.label}</span>
          )
        ) : null}
      </Under>
      {item.problem ? <p className="px-1 text-right text-xs text-muted-foreground">{item.problem}</p> : null}
    </article>
  );
}

function Incoming({ item, timezone }: { item: Extract<Item, { type: "in" }>; timezone: string }) {
  const open = useDetail();
  if (item.kind !== "message") {
    const words = item.kind === "opt_out" ? `${item.fromName} asked to stop texts. Texts to ${phoneWords(item.from)} are stopped.` : item.kind === "opt_in" ? `${item.fromName} texted START. Texts they had stopped can go again.` : `${item.fromName} texted HELP and was sent your company’s contact details.`;
    return (
      <p role="note" className="mx-auto flex max-w-xl items-start gap-2 rounded-2xl bg-brand-500/[.06] px-3.5 py-2 text-sm text-strong dark:bg-brand-500/15">
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-brand-300" aria-hidden />
        <span>
          {words} {clock(item.at, timezone)}
        </span>
      </p>
    );
  }
  return (
    <article className="flex max-w-[88%] gap-2.5 @2xl/main:max-w-[76%]">
      <Who name={item.fromName} />
      <div className="min-w-0">
        <p className={cn(BUBBLE, "w-fit rounded-bl-md bg-[#ece6ff] text-[#2c1466] dark:bg-brand-500/30 dark:text-brand-100")}>{item.body}</p>
        <Under says={`${item.fromName}, ${clock(item.at, timezone)}`}>
          <span>
            By {item.channel === "sms" ? "text" : "email"} from {phoneWords(item.from)}.
          </span>
        </Under>
        {item.taskId ? (
          <OpenButton className={cn(inline, "min-h-6 px-1 text-xs")} onClick={() => open({ kind: "task", id: item.taskId as Id<"tasks"> })}>
            Open the reply task
          </OpenButton>
        ) : null}
      </div>
    </article>
  );
}

function Note({ item, timezone, who }: { item: Extract<Item, { type: "note" }>; timezone: string; who: string }) {
  return (
    <article className="flex items-start gap-3 rounded-2xl border border-dashed border-[#a78bfa] px-4 py-3 text-sm">
      <NotebookPenIcon aria-hidden className="mt-0.5 size-4.5 shrink-0 text-brand-300" />
      <div className="min-w-0">
        <p className="whitespace-pre-wrap text-strong [overflow-wrap:anywhere]">{item.body}</p>
        <p className="mt-0.5 text-muted-foreground">
          {item.by}’s note{item.about ? ` about ${item.about}` : ""}, {clock(item.at, timezone)}. {who} never sees it.
        </p>
      </div>
    </article>
  );
}

type Mode = "sms" | "email" | "note";

/** Each person once. The client and their main contact are the same person when their number and address are. */
const eachOnce = (recipients: Composer["recipients"]) => recipients.map((r, i) => ({ r, i })).filter(({ r, i }) => !recipients.slice(0, i).some((other) => other.name === r.name && other.sms.address === r.sms.address && other.email.address === r.email.address));
/** One end to a sentence, whether or not the rule's own words had one. */
const bare = (text: string) => text.trim().replace(/\.$/, "");

/** One box to write in: a text, an email, or a note only the team sees. */
function Compose({ profile, composer }: { profile: Profile; composer: Composer | undefined }) {
  if (composer === undefined) return <Skeleton className="h-40 rounded-2xl" />;
  return <Write key={profile.id} profile={profile} composer={composer} />;
}

function Write({ profile, composer }: { profile: Profile; composer: Composer }) {
  const { companyId } = useCompany();
  const send = useMutation(api.clientConversations.send);
  const add = useMutation(api.clientConversations.addNote);
  const { busy, error, run } = useRun();
  const box = useRef<HTMLFormElement>(null);
  const firstOk = composer.recipients.findIndex((r) => r.sms.ok || r.email.ok);
  const [who, setWho] = useState(String(Math.max(0, firstOk)));
  const recipient = composer.recipients[Number(who)] ?? composer.recipients[0];
  const preferred = composer.preferred === "email" ? "email" : "sms";
  // A draft from Chat, or a press on Text or Email, arrives in the address. It is only text in the box: a person reads it, edits it and sends it.
  const params = useSearchParams();
  const drafted = params.get("draft");
  const asked = params.get("channel") === "email" ? "email" : params.get("channel") === "sms" ? "sms" : null;
  const [mode, setMode] = useState<Mode>(composer.archived ? "note" : (asked ?? (recipient && !recipient[preferred].ok && recipient[preferred === "sms" ? "email" : "sms"].ok ? (preferred === "sms" ? "email" : "sms") : preferred)));
  const [subject, setSubject] = useState(params.get("subject") ?? "");
  const [body, setBody] = useState(drafted ?? "");
  const [fromChat, setFromChat] = useState(Boolean(drafted));
  const [about, setAbout] = useState("");
  const [place, setPlace] = useState("");
  const [later, setLater] = useState(false);
  const [sendDay, setSendDay] = useState("");
  const [sendTime, setSendTime] = useState("09:00");
  const [sent, setSent] = useState<string | null>(null);
  useEffect(() => {
    // Someone who pressed Text or Email came to write: the box is brought to them.
    if (asked) box.current?.querySelector("textarea")?.focus();
  }, [asked]);
  const note = mode === "note";
  const channel = mode === "email" ? "email" : "sms";
  const check = recipient[channel];
  const sendAt = !note && later && /^\d{4}-\d{2}-\d{2}$/.test(sendDay) ? localDay(sendDay, composer.timezone) + minutesOf(sendTime) * 60_000 : undefined;
  const aboutRow = composer.about.find((a) => `${a.table}:${a.id}` === about);
  const blocked = !note && (composer.archived || !check.address || (!check.ok && !check.until));
  const name = callClient(profile);
  return (
    <form
      ref={box}
      aria-label={note ? "Write a note" : `Write to ${name}`}
      className={cn("grid gap-3 rounded-2xl p-3", WHITE, TRACE)}
      onSubmit={(event) => {
        event.preventDefault();
        if (note) {
          void run(async () => {
            await add({ companyId, customerId: profile.id, body, ...(place ? { propertyId: place as Id<"properties"> } : {}) });
            setBody("");
            setSent("Your note is in the thread.");
          });
          return;
        }
        if (!check.address || blocked) return;
        void run(async () => {
          const result = await send({
            companyId,
            customerId: profile.id,
            contactId: recipient.contactId,
            channel,
            to: check.address!,
            body,
            ...(channel === "email" ? { subject } : {}),
            ...(aboutRow ? { about: { table: aboutRow.table, id: aboutRow.id } } : {}),
            ...(sendAt !== undefined ? { sendAt } : {}),
          });
          setBody("");
          setSubject("");
          setLater(false);
          if (fromChat) {
            setFromChat(false);
            const url = new URL(window.location.href);
            for (const key of ["draft", "channel", "subject"]) url.searchParams.delete(key);
            window.history.replaceState(window.history.state, "", url.toString());
          }
          setSent(result.status === "queued" ? "It’s going now. The thread shows when it arrives." : result.sendAt ? `Held. It goes ${when(result.sendAt, composer.timezone)}${result.words ? `: ${result.words}` : "."}` : "Held.");
        });
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Pills label="What to write" at={mode} onPick={(next) => (setMode(next), setSent(null))} items={[...(composer.archived ? [] : [{ id: "sms" as const, label: "Text" }, { id: "email" as const, label: "Email" }]), { id: "note" as const, label: "Note" }]} />
        {!note && eachOnce(composer.recipients).length > 1 ? <Select value={who} onValueChange={(next) => setWho(next ?? "0")} options={eachOnce(composer.recipients).map(({ r, i }) => ({ value: String(i), label: r.name }))} aria-label="Who it goes to" className="w-auto min-w-36" searchable="auto" /> : null}
        {note && profile.properties.length > 1 ? <Select value={place} onValueChange={(next) => setPlace(next ?? "")} options={profile.properties.map((p) => ({ value: p.id as string, label: p.name }))} emptyLabel={`About ${name}`} placeholder={`About ${name}`} aria-label="What the note is about" className="w-auto min-w-36" searchable="auto" /> : null}
      </div>
      {fromChat ? <Notice>Chat wrote this. Nothing has gone: read it, check who it goes to, then send it.</Notice> : null}
      {mode === "email" ? (
        <Field label="Subject">
          <TextInput value={subject} onChange={(event) => setSubject(event.target.value)} maxLength={200} required />
        </Field>
      ) : null}
      <TextArea aria-label={note ? "Note" : "Message"} rows={note ? 2 : 3} value={body} placeholder={note ? "Only your team sees this" : `Write to ${recipient.name.split(" ")[0]}`} onChange={(event) => (setBody(event.target.value), setSent(null))} maxLength={note ? 4000 : mode === "sms" ? 1600 : 10000} required />
      {mode === "sms" ? <SegmentEstimate body={body} className="-mt-1.5" /> : null}
      {note ? null : (
        <p className={cn("text-sm", check.ok ? "text-muted-foreground" : "font-medium text-strong")} aria-live="polite">
          {check.address ? (
            <>
              To {recipient.name} at {channel === "sms" ? phoneWords(check.address) : check.address}
              {check.ok ? "." : `. ${check.until ? `Not now: ${check.words}` : check.words}`}
            </>
          ) : (
            check.words
          )}
        </p>
      )}
      {later && !note ? (
        <div className="grid gap-3 rounded-2xl bg-brand-500/[.05] p-3 @xl/main:grid-cols-2 dark:bg-brand-500/15">
          <Field label="Send on">
            <TextInput type="date" value={sendDay} onChange={(event) => setSendDay(event.target.value)} required />
          </Field>
          <Field label="At">
            <TextInput type="time" value={sendTime} onChange={(event) => setSendTime(event.target.value)} required />
          </Field>
          <Small className="@xl/main:col-span-2">Your company’s time. It stops if {name} writes first or asks for no more messages.</Small>
        </div>
      ) : null}
      <FormError message={error} />
      <div className="flex flex-wrap items-center gap-2">
        {!note && composer.about.length ? <Select value={about} onValueChange={(next) => setAbout(next ?? "")} options={composer.about.map((a) => ({ value: `${a.table}:${a.id}`, label: a.label }))} emptyLabel="Not about a visit or plan" placeholder="What it’s about" aria-label="What it’s about" className="w-auto max-w-64 min-w-40 flex-1 @xl/main:flex-none" searchable="auto" /> : null}
        <span className="ml-auto flex gap-2">
          {note ? null : (
            <button type="button" aria-pressed={later} aria-label="Send it later" title="Send it later" onClick={() => setLater(!later)} className={cn("grid size-10 shrink-0 cursor-pointer place-items-center rounded-full text-brand-300 pointer-coarse:size-11", WHITE, FOCUS, later && "bg-[#ebe3ff] dark:bg-brand-500/30")}>
              <Clock aria-hidden className="size-4.5" />
            </button>
          )}
          <Button type="submit" variant="primary" loading={busy} disabled={busy || blocked || !body.trim() || (!note && later && sendAt === undefined)}>
            {note ? <Lock aria-hidden /> : <SendIcon aria-hidden />} {note ? "Keep the note" : later ? "Schedule it" : check.until ? "Send when allowed" : "Send"}
          </Button>
        </span>
      </div>
      {composer.archived ? <Small>They’re put away, so nothing can be sent. Notes still can be kept.</Small> : blocked ? <Small>Pick someone else, or another way to write.</Small> : null}
      {sent ? (
        <p role="status" className="text-sm text-muted-foreground">
          {sent}
        </p>
      ) : null}
    </form>
  );
}

function minutesOf(time: string) {
  const match = /^(\d{2}):(\d{2})$/.exec(time);
  return match ? Number(match[1]) * 60 + Number(match[2]) : 9 * 60;
}

/** Messages that go later. A reply or an opt-out stops them. */
function Scheduled({ thread, who }: { thread: Thread; who: string }) {
  const { companyId } = useCompany();
  const now = useNow();
  const cancel = useMutation(api.clientConversations.cancelScheduled);
  const { busy, error, run } = useRun();
  if (!thread.scheduled.length) return null;
  return (
    <div className="grid gap-2.5">
      {thread.scheduled.map((m) => (
        <Line
          key={m.id}
          icon={Clock}
          title={`Goes ${now ? visitWhen(m.at, now, thread.timezone) : ""}`}
          detail={
            <>
              <span className="line-clamp-2">{m.body}</span>
              {m.channel === "sms" ? "Text" : "Email"} to {m.toName}
              {m.draftedBy === "agent" ? ", from an agent" : ""}. Stops if {who} writes first.
            </>
          }
        >
          <Button size="sm" variant="ghost" disabled={busy} aria-label={`Cancel the message to ${m.toName}`} onClick={() => void run(() => cancel({ companyId, messageId: m.id }))}>
            Cancel
          </Button>
        </Line>
      ))}
      <FormError message={error} />
    </div>
  );
}

/** What the sending rules say now for each person, so a refusal is known before writing. */
function Reachable({ composer, preferred }: { composer: Composer | undefined; preferred: Profile["communication"] }) {
  if (composer === undefined) return <Skeleton className="h-16 rounded-2xl" />;
  const people = eachOnce(composer.recipients).map(({ r }) => r);
  const several = people.length > 1;
  return (
    <>
      {people.flatMap((r) =>
        (["sms", "email"] as const)
          .filter((c) => r[c].address || !several)
          .map((c) => {
            const liked = r === people[0] && preferred.preferredChannel === c;
            const ok = r[c].ok ? (c === "sms" ? "Texts are OK" : "Emails are OK")   : bare(r[c].words ?? "");
            return <Line key={`${r.contactId ?? "client"}-${c}`} icon={c === "sms" ? Phone : Mail} title={r[c].address ? (c === "sms" ? phoneWords(r[c].address) : r[c].address!) : c === "sms" ? "No number to text" : "No email address"} detail={[several ? r.name : null, ok, liked ? `Likes ${c === "sms" ? "texts" : "emails"} best${preferred.bestTime ? `, ${preferred.bestTime}` : ""}` : null].filter(Boolean).join(". ")} />;
          }),
      )}
    </>
  );
}
