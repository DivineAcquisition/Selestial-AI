"use client";

/**
 * The left side of one agreement: what is so right now and the one thing to press, for each place it can be. The server decides
 * where it is (convex/lib/agreements/standing.ts) and refuses what isn't allowed; a role that can't act is told who can.
 */
import { useMutation, useQuery } from "convex/react";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { BIG, Choice, Line, plainText, TRACE, WHITE, Who } from "@/components/app/agreements/look";
import { QuestionField, type Q } from "@/components/app/agreements/question";
import { Notice } from "@/components/app/agreements/shared";
import type { SideId } from "@/components/app/agreements/sides";
import { Held, type Answers } from "@/components/app/agreements/terms";
import type { Detail } from "@/components/app/agreements/types";
import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { HoldButton } from "@/components/app/hold-button";
import { useNow } from "@/components/app/use-now";
import { ArchiveIcon, Bell, CalendarEndIcon, Check, CheckCircle2, Download, Hand, Minus, OpenedMailIcon, PenIcon, PenLine, Plus, RefreshCw, RepeatIcon, ScaleIcon, SendIcon, SignatureIcon, X } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { EmailInput } from "@/components/ui/fields";
import { Checkbox } from "@/components/ui/selection";
import { actBy, callName, happened, shortDay, weekDay } from "@/lib/app/agreement-words";
import { agreementPath, READINESS } from "@/lib/app/agreements";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

const DAY = 86_400_000;
export type Turn = { detail: Detail; open: (side: SideId, focus?: string) => void; answers: Answers; editable: boolean };
const idOf = (detail: Detail) => detail.id as Id<"agreements">;
const Title = ({ children }: { children: React.ReactNode }) => <h1 className={BIG}>{children}</h1>;
/** What saying yes does. Always with an approval. */
const Yes = ({ children }: { children: React.ReactNode }) => (
  <p className={plainText}>
    <strong className="font-semibold text-strong">A yes means:</strong> {children}
  </p>
);
const HOLD = "h-12 w-full flex-1 basis-52 rounded-xl px-5 text-base font-semibold";
const many = (count: number, one: string, more = `${one}s`) => `${count} ${count === 1 ? one : more}`;

export function TurnPanel(props: Turn) {
  const { detail } = props;
  if (!detail.isCurrent) return <Earlier {...props} />;
  switch (detail.standing.kind) {
    case "put_away":
      return <PutAway {...props} />;
    case "draft":
    case "review":
      return detail.readiness.missing.length > 0 ? <Writing {...props} /> : <Reading {...props} />;
    case "approved":
      return <Sending {...props} title="Send it to sign?" />;
    case "taken_back":
      return <Sending {...props} title="You took it back." />;
    case "signing_expired":
      return <Sending {...props} title="It ran out of time." why="Not everyone signed before it closed. The approved version can go out again as it is." />;
    case "declined":
      return <Sending {...props} title={`${callName(detail.requests[0]?.signers.find((signer) => signer.status === "declined")?.name ?? "A signer")} said no.`} why={detail.declineReason ? `“${detail.declineReason}”` : "They didn't say why."} />;
    case "not_arrived":
      return detail.standing.who ? <NeverArrived {...props} /> : <Sending {...props} title="It couldn't be sent." why={detail.requests[0]?.problem ?? undefined} />;
    case "with_signer":
    case "your_signature":
      return <OutToSign {...props} />;
    case "renewal":
      return <Ending {...props} />;
    default:
      return <Signed {...props} />;
  }
}

/** One question at a time. The paper beside it fills in as each is saved. */
function Writing({ detail, open, answers, editable }: Turn) {
  const { companyId } = useCompany();
  const skip = useMutation(api.companyAgreements.skipTerm);
  const { busy, error, run } = useRun();
  const missing = detail.readiness.missing.length;
  const q = (detail.nextQuestions as Q[])[0];
  const draft = q ? (answers.drafts[q.key] ?? "") : "";
  const from = Object.keys(detail.sources).length;
  return (
    <div className="grid content-start gap-4">
      <div>
        <Title>{many(missing, "answer")} to go.</Title>
        <div className="mt-3 h-2 overflow-hidden rounded-full bg-[#e3daff] dark:bg-white/10" role="progressbar" aria-valuenow={detail.progress.percent} aria-valuemin={0} aria-valuemax={100} aria-label={`${detail.progress.answered} of ${detail.progress.total} answered`}>
          <div className="h-full rounded-full bg-brand-500 transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${detail.progress.percent}%` }} />
        </div>
      </div>
      {detail.readiness.errors.map((words) => (
        <Line key={words} icon={ScaleIcon} bad title={words}>
          <Button size="sm" variant="outline" onClick={() => open("answers")}>
            Fix it
          </Button>
        </Line>
      ))}
      <Specialist detail={detail} />
      {!editable ? (
        <p className={plainText}>You can read this one, not change it.</p>
      ) : q ? (
        <form
          className={cn("grid gap-4 rounded-3xl p-5", WHITE, TRACE)}
          onSubmit={(event) => {
            event.preventDefault();
            void answers.save(q.key);
          }}
        >
          <QuestionField key={q.key} q={q} draft={draft} onChange={(value) => answers.set(q.key, value)} />
          <FormError message={answers.error ?? error} />
          <Held answers={answers} only={q.key} />
          <div className="flex flex-wrap gap-2">
            <Button type="submit" variant="primary" size="lg" className="flex-1 basis-32" loading={answers.busy} disabled={!draft.trim()}>
              Save
            </Button>
            <Button variant="outline" size="lg" disabled={busy} onClick={() => void run(() => skip({ companyId, agreementId: idOf(detail), key: q.key, skipped: true }))}>
              Decide later
            </Button>
          </div>
        </form>
      ) : (
        <Line icon={PenIcon} trace title="The rest are in Answers" detail="Give them there, in any order.">
          <Button variant="primary" onClick={() => open("answers")}>
            Open
          </Button>
        </Line>
      )}
      <Alongside detail={detail} open={open} from={from} />
    </div>
  );
}

/** A kind of document nobody should use before a lawyer or specialist has read it. Said on the page itself, never only in a panel. */
function Specialist({ detail }: { detail: Detail }) {
  if (detail.readinessLabel !== "specialist_review") return null;
  return <Line icon={ScaleIcon} title="Have a lawyer or specialist read this one" detail={detail.note ?? READINESS.specialist_review.meaning} />;
}

/** What was filled in already, and what is worth a second look. */
function Alongside({ detail, open, from }: Pick<Turn, "detail" | "open"> & { from: number }) {
  return (
    <div className="flex flex-wrap gap-2">
      {from ? (
        <Button variant="secondary" size="sm" onClick={() => open("records")}>
          <CheckCircle2 aria-hidden /> {from} from your records
        </Button>
      ) : null}
      {detail.reviewNotes.length ? (
        <Button variant="secondary" size="sm" onClick={() => open("look")}>
          <ScaleIcon aria-hidden /> {detail.reviewNotes.length} worth a second look
        </Button>
      ) : null}
    </div>
  );
}

/** Every answer is in: what looks off, what was left open, and a yes. */
function Reading({ detail, open }: Turn) {
  const { companyId } = useCompany();
  const approve = useMutation(api.companyAgreements.approveVersion);
  const ask = useMutation(api.companyAgreements.submitForReview);
  const resolve = useMutation(api.companyAgreements.resolveComment);
  const { busy, error, run } = useRun();
  const [ack, setAck] = useState(false);
  const [told, setTold] = useState<string | null>(null);
  const { readiness, capabilities } = detail;
  const notes = detail.comments.filter((row) => !row.resolved);
  const optional = (detail.nextQuestions as Q[]).length;
  const blocked = readiness.errors.length > 0;
  const clean = !blocked && !readiness.warnings.length && !notes.length && !readiness.skipped.length && !readiness.unresolved.length;
  const skipped = (detail.sections as { questions: Q[] }[]).flatMap((section) => section.questions).filter((q) => q.skipped);
  return (
    <div className="grid content-start gap-4">
      <Title>{blocked ? "One thing to fix." : capabilities.canApprove ? "Ready for your yes." : "Ready to read."}</Title>
      <div className="grid gap-2.5">
        {readiness.errors.map((words) => (
          <Line key={words} icon={ScaleIcon} bad trace title={words}>
            <Button size="sm" variant="outline" onClick={() => open("answers")}>
              Fix it
            </Button>
          </Line>
        ))}
        <Specialist detail={detail} />
        {detail.engagementMismatch ? <Line icon={ScaleIcon} title="Check who this is for" detail={detail.engagementMismatch} /> : null}
        {readiness.warnings.map((words, index) => (
          <Line key={words} icon={ScaleIcon} trace={!blocked && index === 0} title="Something looks off" detail={words}>
            <Button size="sm" variant="secondary" onClick={() => open("answers", /monthly total|frequency/i.test(words) ? "frequency" : undefined)}>
              Fix it
            </Button>
          </Line>
        ))}
        {notes.slice(0, 3).map((note) => (
          <Line key={note.id} picture={<Who name={note.by ?? "Team"} />} title={note.text} detail={`${note.by ?? "A team member"}'s note`}>
            <Button size="icon-sm" variant="outline" aria-label={`Done with this note: ${note.text}`} title="Done with this note" className="rounded-full" onClick={() => void run(() => resolve({ companyId, agreementId: idOf(detail), commentId: note.id as Id<"agreementComments">, resolved: true }))}>
              <Check aria-hidden />
            </Button>
          </Line>
        ))}
        {readiness.skipped.length ? (
          <Line icon={PenLine} title={`${many(readiness.skipped.length, "answer")} left open on purpose`} detail={skipped.map((q) => q.label).join(", ")}>
            {capabilities.canApprove ? (
              <label className="flex min-h-9 basis-full items-center gap-2 text-sm text-strong">
                <Checkbox checked={ack} onCheckedChange={setAck} /> Approve with {readiness.skipped.length === 1 ? "it" : "them"} still open
              </label>
            ) : null}
          </Line>
        ) : null}
        {readiness.unresolved.length ? <Line icon={PenIcon} title={`${many(readiness.unresolved.length, "blank")} still in the words`} detail="You can say yes, but it can't be sent until they're filled." /> : null}
        {detail.approvedVersion && detail.workflow === "needs_review" ? <Line icon={CheckCircle2} title="One yes is in" detail={`${detail.approvedBy ?? "A team member"} approved it. It needs a second person.`} /> : null}
        {clean ? <Line icon={CheckCircle2} title="Everything is in" detail={detail.origin === "upload" ? "The words are the file's own." : "Every answer is given, and nothing looks off."} /> : null}
        {optional && detail.capabilities.canEdit ? <Choice icon={PenIcon} title="More you could add" detail="Nothing here has to be answered" onPress={() => open("answers")} /> : null}
      </div>
      <FormError message={error} />
      {capabilities.canApprove ? (
        <>
          <div className="flex flex-wrap gap-2">
            <HoldButton
              label="Hold to approve"
              holdingLabel="Keep holding"
              busy={busy}
              disabled={blocked || (readiness.skipped.length > 0 && !ack)}
              className={HOLD}
              onConfirm={() => void run(async () => { const result = await approve({ companyId, agreementId: idOf(detail), version: detail.currentVersion, hash: detail.version.hash, acknowledgeSkipped: ack }); setTold(result.complete ? "Approved." : "That's one yes. A second, different person has to approve it too."); })}
            />
            <Button variant="outline" size="lg" className="min-h-12 rounded-xl" onClick={() => open("answers")}>
              Change it
            </Button>
          </div>
          <Yes>this exact version is approved. Nothing is sent yet.</Yes>
        </>
      ) : detail.workflow === "draft" && capabilities.canEdit ? (
        <>
          <Button variant="primary" size="lg" className="min-h-12 rounded-xl" loading={busy} onClick={() => void run(async () => { await ask({ companyId, agreementId: idOf(detail) }); setTold("An Owner or Manager can read it now."); })}>
            <Hand aria-hidden /> Ask for a yes
          </Button>
          <p className={plainText}>An Owner or Manager reads it and approves it.</p>
        </>
      ) : (
        <p className={plainText}>An Owner or Manager has to approve it.</p>
      )}
      <p role="status" className={cn(plainText, !told && "sr-only")}>
        {told}
      </p>
      <Alongside detail={detail} open={open} from={Object.keys(detail.sources).length} />
    </div>
  );
}

/** Who gets it, how long they have, and sending. Also where one comes back that nobody signed. */
function Sending({ detail, open, title, why }: Turn & { title: string; why?: string }) {
  const { companyId, timezone } = useCompany();
  const send = useMutation(api.agreementSigning.send);
  const blockers = useQuery(api.agreementSigning.blockers, { companyId, agreementId: detail.id });
  const { busy, error, run } = useRun();
  const [days, setDays] = useState(14);
  const signers = detail.parties.filter((party) => party.signer);
  const stopped = blockers?.blockers ?? [];
  const canSend = detail.capabilities.canSend;
  return (
    <div className="grid content-start gap-4">
      <div>
        <Title>{title}</Title>
        {why ? <p className={cn(plainText, "mt-1.5")}>{why}</p> : null}
      </div>
      <ul className="grid gap-2.5" aria-label="Who signs">
        {signers.map((party, index) => (
          <li key={index}>
            <Line picture={<Who name={party.name || "?"} />} trace={party.role !== "company" && index === signers.findIndex((row) => row.role !== "company")} title={party.name || "No name yet"} detail={party.email || "No email yet"}>
              {party.email ? <span className="text-sm font-semibold text-brand-700 dark:text-brand-300">signs</span> : <Button size="sm" variant="secondary" onClick={() => open("who")}>Add it</Button>}
            </Line>
          </li>
        ))}
        {signers.length === 0 ? (
          <Line icon={SignatureIcon} title="Nobody is set to sign">
            <Button size="sm" variant="secondary" onClick={() => open("who")}>
              Pick who
            </Button>
          </Line>
        ) : null}
      </ul>
      {canSend ? (
        <>
          <div className="flex items-center justify-between gap-3 px-1">
            <span className="text-[0.95rem] font-medium text-strong">Open for</span>
            <span className="flex items-center gap-2.5">
              <Button size="icon" variant="outline" aria-label="Fewer days" disabled={days <= 1} onClick={() => setDays((value) => Math.max(1, value - 1))}>
                <Minus aria-hidden />
              </Button>
              <output aria-live="polite" className="min-w-18 text-center text-lg font-semibold tracking-[-0.03em] text-strong tabular-nums">
                {many(days, "day")}
              </output>
              <Button size="icon" variant="outline" aria-label="More days" disabled={days >= 90} onClick={() => setDays((value) => Math.min(90, value + 1))}>
                <Plus aria-hidden />
              </Button>
            </span>
          </div>
          {stopped.length ? (
            <Notice>
              {stopped.map((words) => (
                <span key={words} className="block">
                  {words}
                </span>
              ))}
            </Notice>
          ) : null}
          <FormError message={error} />
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" size="lg" className="min-h-12 flex-1 basis-48 rounded-xl text-base" loading={busy} disabled={!blockers || stopped.length > 0} onClick={() => void run(() => send({ companyId, agreementId: idOf(detail), expiresInDays: days }))}>
              <SendIcon aria-hidden /> {detail.requests.length ? "Send it again" : "Send to sign"}
            </Button>
            {detail.workflow !== "approved" && detail.capabilities.canEdit ? (
              <Button variant="outline" size="lg" className="min-h-12 rounded-xl" onClick={() => open("answers")}>
                Change it
              </Button>
            ) : null}
          </div>
          <p className={plainText}>
            {signers.length > 1 ? "Each gets their own secure link, and you all sign exactly this version." : "They get their own secure link, and sign exactly this version."}
            {detail.approvedBy && detail.approvedAt ? ` ${detail.approvedBy}${detail.secondApprovedBy ? ` and ${detail.secondApprovedBy}` : ""} approved it ${happened(detail.approvedAt, detail.today, timezone)}.` : ""}
          </p>
        </>
      ) : (
        <p className={plainText}>An Owner or Manager has to send it.</p>
      )}
    </div>
  );
}

type Step = { icon: typeof SendIcon; title: string; detail: string; done: boolean; key: string };
/** What has happened to it since it was sent, left to right. */
function Track({ steps }: { steps: readonly Step[] }) {
  return (
    <ol aria-label="Since it was sent" className="grid" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
      {steps.map((step, index) => (
        <li key={step.key} className="relative grid justify-items-center gap-1.5 px-1 text-center">
          {index > 0 ? <span aria-hidden className={cn("absolute top-[22px] right-1/2 w-full", step.done ? "border-t-[5px] border-brand-500 dark:border-brand-400" : "border-t-[4px] border-dotted border-[#b79ff9] dark:border-brand-400/60")} /> : null}
          <span aria-hidden className={cn("relative z-10 grid size-12 place-items-center rounded-full", step.done ? "bg-brand-500 text-white ring-[3px] ring-background" : "border-[2.5px] border-dashed border-brand-500 bg-background text-brand-500 dark:border-brand-400 dark:text-brand-300")}>
            <step.icon className="size-5" />
          </span>
          <span className="text-sm leading-tight font-semibold tracking-[-0.015em] text-strong">{step.title}</span>
          <span className="text-xs text-muted-foreground">{step.detail}</span>
        </li>
      ))}
    </ol>
  );
}

function OutToSign({ detail, open }: Turn) {
  const { companyId, timezone } = useCompany();
  const remind = useMutation(api.agreementSigning.remindSigners);
  const { busy, error, run } = useRun();
  const now = useNow();
  const request = detail.requests[0];
  const { standing, today } = detail;
  const who = standing.who ? callName(standing.who) : null;
  const on = (at: number | null | undefined) => (at ? happened(at, today, timezone) : "");
  const closes = shortDay(new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(request.expiresAt)), today);
  const people = [...request.signers].sort((a, b) => (a.signedAt ?? Infinity) - (b.signedAt ?? Infinity) || a.order - b.order);
  const steps: Step[] = [{ key: "sent", icon: SendIcon, title: "Sent", detail: on(request.sentAt), done: Boolean(request.sentAt) }];
  for (const signer of people) {
    const name = callName(signer.name);
    if (signer.status === "signed") steps.push({ key: signer.email, icon: SignatureIcon, title: `${name} signed`, detail: on(signer.signedAt), done: true });
    else {
      if (signer.viewedAt) steps.push({ key: `${signer.email}:opened`, icon: OpenedMailIcon, title: `${name} opened it`, detail: on(signer.viewedAt), done: true });
      const ahead = signer.role === "company" && detail.signedAhead && standing.kind === "with_signer";
      steps.push({ key: signer.email, icon: PenIcon, title: ahead ? `${name} signed ahead` : `${name} signs`, detail: ahead ? "added last" : `by ${closes}`, done: false });
    }
  }
  // The company's signature was given ahead and no longer covers this one. No email goes out for it: it is signed from the person's own page.
  const byHand = standing.kind === "your_signature" && detail.signedAhead;
  const worker = detail.links.find((link) => link.table === "cleaners")?.recordId;
  const reminded = Boolean(request.lastReminderAt && now - request.lastReminderAt < DAY);
  const title = request.status === "queued" ? "On its way." : standing.kind === "your_signature" ? `${who ?? "Your side"} signs next.` : standing.opened ? `${who} opened it ${on(standing.opened)}.` : standing.reached ? `It's with ${who}.` : `Sent to ${who ?? "sign"}.`;
  return (
    <div className="grid content-start gap-5">
      <Title>{title}</Title>
      {steps.length <= 4 ? (
        <Track steps={steps} />
      ) : (
        <ul className="grid gap-2">
          {steps.map((step) => (
            <li key={step.key}>
              <Line icon={step.icon} title={step.title} detail={step.detail} />
            </li>
          ))}
        </ul>
      )}
      {request.problem ? <Notice tone="warning">{request.problem}</Notice> : null}
      {detail.signedAhead && people.some((signer) => signer.status === "bounced") ? <Notice>The email about it didn&apos;t arrive. It is on their onboarding page too, and they can sign it there.</Notice> : null}
      {!request.hashMatchesCurrent ? <Notice tone="warning">The words have changed since this was sent. They are signing version {request.version}.</Notice> : null}
      <FormError message={error} />
      {byHand && worker ? <Choice icon={SignatureIcon} trace title="Sign it from their page" detail="What was signed ahead doesn't cover this one any more" href={`/app/cleaners/${worker}`} /> : null}
      {detail.capabilities.canSend && byHand ? (
        <Button variant="outline" size="lg" className="min-h-12 justify-self-start rounded-xl" onClick={() => open("back")}>
          Take it back
        </Button>
      ) : detail.capabilities.canSend ? (
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" size="lg" className="min-h-12 flex-1 basis-48 rounded-xl text-base" loading={busy} disabled={reminded || request.status === "queued"} onClick={() => void run(() => remind({ companyId, agreementId: idOf(detail) }))}>
            {reminded ? <Check aria-hidden /> : <Bell aria-hidden />}
            {reminded ? "Reminded today" : people.filter((signer) => signer.status !== "signed" && !(detail.signedAhead && signer.role === "company")).length > 1 ? "Remind them" : `Remind ${who ?? "them"}`}
          </Button>
          <Button variant="outline" size="lg" className="min-h-12 rounded-xl" onClick={() => open("back")}>
            Take it back
          </Button>
        </div>
      ) : null}
      <p className={plainText}>
        One reminder a day. Opened is not signed.
        {request.reminders ? ` ${many(request.reminders, "reminder")} sent, the last ${on(request.lastReminderAt)}.` : ""}
        {standing.kind === "your_signature" && !byHand ? " Their link is in their email." : ""}
      </p>
    </div>
  );
}

/** An email that didn't get there. Put right and sent again in one press, or taken back. */
function NeverArrived({ detail, open }: Turn) {
  const { companyId } = useCompany();
  const fix = useMutation(api.agreementSigning.fixAddress);
  const replace = useMutation(api.agreementSigning.replace);
  const { busy, error, run } = useRun();
  const request = detail.requests[0];
  const lost = request.signers.find((signer) => signer.status === "bounced")!;
  const [email, setEmail] = useState(lost.email);
  const signed = request.signers.filter((signer) => signer.status === "signed");
  const same = email.trim().toLowerCase() === lost.email;
  const who = callName(lost.name);
  const may = detail.capabilities.canSend && detail.capabilities.canApprove && !detail.requiresSecondApproval;
  return (
    <div className="grid content-start gap-4">
      <Title>{who} never got it.</Title>
      <div className={cn("grid gap-4 rounded-3xl p-5", WHITE, TRACE)}>
        <div className="flex items-start gap-3">
          <span aria-hidden className="grid size-9 shrink-0 place-items-center rounded-full bg-destructive/10 text-destructive-foreground">
            <X className="size-4" />
          </span>
          <div className="min-w-0">
            <p className="font-semibold break-words text-strong">{lost.email}</p>
            <p className="text-sm text-muted-foreground">{lost.problem ?? "The email could not be delivered."}</p>
          </div>
        </div>
        {may ? (
          <label className="grid gap-1.5 text-sm">
            <span className="font-medium text-strong">{who}&apos;s email</span>
            <EmailInput value={email} onChange={setEmail} />
          </label>
        ) : null}
      </div>
      <FormError message={error} />
      {may ? (
        <>
          <div className="flex flex-wrap gap-2">
            <HoldButton label="Hold to send it again" holdingLabel="Keep holding" busy={busy} disabled={!email.trim()} className={HOLD} onConfirm={() => void run(() => (same ? replace({ companyId, agreementId: idOf(detail), reason: "Sent again: the email didn't arrive" }) : fix({ companyId, agreementId: idOf(detail), wrong: lost.email, right: email })))} />
            <Button variant="outline" size="lg" className="min-h-12 rounded-xl" onClick={() => open("back")}>
              Take it back
            </Button>
          </div>
          <Yes>
            {same ? "the same address is tried again with a new link." : `the address changes, you approve this version again, and ${who} gets a new link.`}
            {signed.length ? ` ${signed.map((signer) => callName(signer.name)).join(" and ")} signs again too.` : request.signers.length > 1 ? " Everyone who signs gets a new link." : ""}
          </Yes>
        </>
      ) : (
        <p className={plainText}>{detail.requiresSecondApproval ? "This one needs two people to approve it. Take it back, change the address under Who signs, then approve and send it again." : "An Owner or Manager has to put the address right and send it again."}</p>
      )}
      {detail.requiresSecondApproval && detail.capabilities.canSend ? (
        <Button variant="outline" size="lg" className="justify-self-start" onClick={() => open("back")}>
          Take it back
        </Button>
      ) : null}
    </div>
  );
}

/** Signed. What it is now, and the ways on from here. A signed copy is never changed. */
function Signed({ detail, open }: Turn) {
  const { today, lifecycle, renewal } = detail;
  const kind = detail.standing.kind;
  const stops = lifecycle.terminatedOn && lifecycle.terminatedOn > today ? lifecycle.terminatedOn : null;
  const title =
    kind === "starts_later" && lifecycle.effectiveOn
      ? `Signed. Starts ${shortDay(lifecycle.effectiveOn, today)}.`
      : kind === "ended"
        ? lifecycle.supersededBy
          ? "Replaced by a newer one."
          : `It ended${lifecycle.terminatedOn ? ` ${shortDay(lifecycle.terminatedOn, today)}` : lifecycle.expiresOn ? ` ${shortDay(lifecycle.expiresOn, today)}` : ""}.`
        : stops
          ? `Signed. Ends ${shortDay(stops, today)}.`
          : renewal
            ? `In force until ${shortDay(renewal.on, today)}.`
            : "Signed and in force.";
  return (
    <div className="grid content-start gap-4">
      <div>
        <Title>{title}</Title>
        {lifecycle.terminationNote ? <p className={cn(plainText, "mt-1.5")}>{lifecycle.terminationNote}</p> : null}
      </div>
      <div className="grid gap-2.5">
        <Choice icon={Download} trace title="Get the signed copy" detail="With who signed, and when" onPress={() => open("copy")} />
        {lifecycle.supersededBy ? <Choice icon={RefreshCw} title="Open the newer one" href={agreementPath(lifecycle.supersededBy)} /> : null}
        {detail.capabilities.canEdit && !lifecycle.supersededBy ? (
          <>
            {kind === "ended" ? null : <Choice icon={PenLine} title="Change something" detail="A new page you both sign" onPress={() => open("change")} />}
            <Choice icon={RefreshCw} title={kind === "ended" ? "Start a new one" : "Replace it"} detail={kind === "ended" ? "From this one's words" : "A new agreement takes over once it's signed"} onPress={() => open("replace")} />
          </>
        ) : null}
        {kind === "ended" && detail.capabilities.archiveExport ? <Choice icon={ArchiveIcon} title="Put it away" detail="Kept, not deleted" onPress={() => open("more")} /> : null}
      </div>
      <p className={plainText}>A signed copy never changes. This one stays as it is.</p>
    </div>
  );
}

const DOTS = "border-t-[4px] border-dotted border-[#b79ff9] dark:border-brand-400/60";
const DONE = "border-t-[5px] border-brand-500 dark:border-brand-400";

/** The end of its term is near. What happens if nobody does anything, and the last day to say otherwise. */
function Ending({ detail, open }: Turn) {
  const { companyId } = useCompany();
  const keep = useMutation(api.companyAgreements.letItRenew);
  const { busy, error, run } = useRun();
  const end = detail.standing.renewal!;
  const { today, lifecycle } = detail;
  const name = detail.parties.find((party) => party.role !== "company")?.name;
  const who = name ? callName(name) : "them";
  const manage = detail.capabilities.manageRenewals;
  const open_ = end.sayNoBy && end.sayNoBy >= today;
  const marks = [
    ...(lifecycle.effectiveOn ? [{ key: "began", day: shortDay(lifecycle.effectiveOn, today), words: "began", state: "done" as const }] : []),
    ...(end.sayNoBy ? [{ key: "no", day: open_ ? weekDay(end.sayNoBy) : shortDay(end.sayNoBy, today), words: "last day to say no", state: open_ ? ("now" as const) : ("done" as const) }] : []),
    { key: "end", day: shortDay(end.on, today), words: end.renewsItself ? "renews" : "ends", state: "next" as const },
  ];
  return (
    <div className="grid content-start gap-5">
      <Title>{end.renewsItself ? (end.on < today ? "Its term is up." : `It renews itself ${shortDay(end.on, today)}.`) : `It ends ${shortDay(end.on, today)}.`}</Title>
      <ol aria-label="Its dates" className="grid" style={{ gridTemplateColumns: `repeat(${marks.length}, minmax(0, 1fr))` }}>
        {marks.map((mark, index) => (
          <li key={mark.key} className={cn("relative grid gap-1.5 text-sm", index === 0 ? "justify-items-start text-left" : index === marks.length - 1 ? "justify-items-end text-right" : "justify-items-center text-center")}>
            <span aria-hidden className={cn("absolute top-[9px] h-0", index === 0 ? "right-0 left-2" : index === marks.length - 1 ? "right-2 left-0" : mark.state === "now" ? "right-1/2 left-0" : "inset-x-0", mark.state === "next" ? DOTS : DONE)} />
            {mark.state === "now" ? <span aria-hidden className={cn("absolute top-[9px] right-0 left-1/2 h-0", DOTS)} /> : null}
            <span aria-hidden className={cn("relative z-10 size-5.5 rounded-full", mark.state === "done" ? "border-[5px] border-background bg-brand-500" : mark.state === "now" ? "border-[5px] border-brand-500 bg-background" : "border-[2.5px] border-dashed border-brand-500 bg-background")} />
            <span>
              <strong className="block font-semibold tracking-[-0.02em] text-strong">{mark.day}</strong>
              <span className="text-muted-foreground">{mark.words}</span>
            </span>
          </li>
        ))}
      </ol>
      <FormError message={error} />
      {detail.renewsWithContract ? <Line icon={RepeatIcon} title="It belongs to a service contract" detail="Decide on its renewal there. It keeps its own dates and reminders." /> : null}
      <div className="grid gap-2.5">
        {end.renewsItself && end.nextEnd && manage && !detail.renewsWithContract ? <Choice icon={RepeatIcon} trace disabled={busy} title="Let it renew" detail={`Same terms, until ${shortDay(end.nextEnd, today)}`} onPress={() => void run(() => keep({ companyId, agreementId: idOf(detail), endsOn: end.on }))} /> : null}
        {detail.capabilities.canEdit ? <Choice icon={PenLine} trace={!end.renewsItself} title={end.renewsItself ? "Renew with changes" : "Renew it"} detail="New price or terms, you both sign" onPress={() => open("replace")} /> : null}
        {manage ? <Choice icon={CalendarEndIcon} title={end.renewsItself ? "End it" : "Let it end"} detail={end.renewsItself ? (open_ ? `Tell ${who} by ${actBy(end.sayNoBy!, today)}` : "Check what it says about notice first") : "Set its last day"} onPress={() => open("end")} /> : null}
      </div>
      {!manage ? <p className={plainText}>An Owner or Manager decides on this one.</p> : <p className={plainText}>{end.renewsItself ? "If nobody decides, its own words renew it." : "If nobody decides, it ends."} Selestial only reminds you.</p>}
    </div>
  );
}

function PutAway({ detail, open }: Turn) {
  const { companyId } = useCompany();
  const restore = useMutation(api.companyAgreements.restoreAgreement);
  const { busy, error, run } = useRun();
  return (
    <div className="grid content-start gap-4">
      <div>
        <Title>It&apos;s put away.</Title>
        <p className={cn(plainText, "mt-1.5")}>{detail.archiveReason && !/^archived/i.test(detail.archiveReason) ? `${detail.archiveReason}. ` : ""}Kept, not deleted. One that is signed can still hold you to something.</p>
      </div>
      <FormError message={error} />
      <div className="grid gap-2.5">
        {detail.capabilities.archiveExport ? <Choice icon={ArchiveIcon} trace disabled={busy} title="Bring it back" onPress={() => void run(() => restore({ companyId, agreementId: idOf(detail) }))} /> : null}
        {detail.provenance !== "unsigned" ? <Choice icon={Download} title="Get the signed copy" detail="With who signed, and when" onPress={() => open("copy")} /> : null}
      </div>
    </div>
  );
}

/** An earlier version is only for reading. */
function Earlier({ detail }: Turn) {
  const router = useRouter();
  return (
    <div className="grid content-start gap-4">
      <div>
        <Title>This is version {detail.version.version}.</Title>
        <p className={cn(plainText, "mt-1.5")}>An earlier one, kept as it was. The latest is version {detail.currentVersion}.</p>
      </div>
      <Choice icon={RefreshCw} trace title="Go to the latest" onPress={() => router.replace(agreementPath(detail.id), { scroll: false })} />
    </div>
  );
}
