"use client";

/**
 * What opens at the side of one agreement. Everything its old tabs held is here, one press from the page: the answers and
 * signers (terms.tsx), its dates, notes, the signed copy, changing or ending it, taking it back, and the rest under More.
 */
import { useMutation } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { GoogleDocExport } from "@/components/app/agreements/google-doc";
import { Choice, Line, plainText, Side, Who } from "@/components/app/agreements/look";
import { Notice } from "@/components/app/agreements/shared";
import { AllAnswers, FromRecords, SecondLook, WhoSigns, type Answers } from "@/components/app/agreements/terms";
import type { Detail } from "@/components/app/agreements/types";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { ArchiveIcon, ChatIcon, Download, FileText, Hand, PenLine, RefreshCw, Sparkles } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/selection";
import { actBy, callName, shortDay } from "@/lib/app/agreement-words";
import { ACCESS, agreementPath, isoDay, PROVENANCE, READINESS, REQUEST, SIGNER, when, WORKFLOW } from "@/lib/app/agreements";
import { chatLink } from "@/lib/app/chat/links";
import { openInNewTab } from "@/lib/app/new-tab";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";

export type SideId = "answers" | "records" | "look" | "who" | "dates" | "notes" | "more" | "back" | "copy" | "change" | "replace" | "end";
const TITLE: Record<SideId, string> = { answers: "Every answer", records: "From your records", look: "Worth a second look", who: "Who signs", dates: "Its dates", notes: "Notes", more: "More", back: "Take it back", copy: "The signed copy", change: "Change something", replace: "Start a new one", end: "End it" };
const LEAD: Partial<Record<SideId, string>> = { records: "Filled in for you, so nobody is asked twice.", notes: "For your team. Whoever it's with never sees them." };
const idOf = (detail: Detail) => detail.id as Id<"agreements">;

export type SideProps = { detail: Detail; editable: boolean; answers: Answers; onDone: () => void; onOpen: (side: SideId) => void; download: () => void; downloading: boolean; ask: () => void };

export function AgreementSide({ side, focus, onClose, ...rest }: { side: SideId | null; focus: string | null; onClose: () => void } & Omit<SideProps, "onDone">) {
  // What was open stays drawn while the panel slides away.
  const [last, setLast] = useState<SideId>("more");
  if (side && side !== last) setLast(side);
  const at = side ?? last;
  const { detail, editable, answers } = rest;
  const props: SideProps = { ...rest, onDone: onClose };
  const signersEditable = editable || (detail.capabilities.canEdit && !detail.archived && ["approved", "withdrawn", "declined", "expired", "delivery_failed"].includes(detail.workflow));
  return (
    <Side open={side !== null} onClose={onClose} title={at === "replace" && detail.standing.kind === "renewal" ? "Renew it" : TITLE[at]} lead={LEAD[at]} wide={at === "answers"}>
      {at === "answers" ? <AllAnswers key={focus ?? "all"} detail={detail} editable={editable} answers={answers} focus={focus} /> : null}
      {at === "records" ? <FromRecords detail={detail} editable={editable} /> : null}
      {at === "look" ? <SecondLook detail={detail} /> : null}
      {at === "who" ? <WhoSigns detail={detail} editable={signersEditable} /> : null}
      {at === "dates" ? <Dates {...props} /> : null}
      {at === "notes" ? <Notes {...props} /> : null}
      {at === "more" ? <More {...props} /> : null}
      {at === "back" ? <TakeBack {...props} /> : null}
      {at === "copy" ? <SignedCopy {...props} /> : null}
      {at === "change" ? <StartFrom kind="amendment" {...props} /> : null}
      {at === "replace" ? <StartFrom kind="replacement" {...props} /> : null}
      {at === "end" ? <EndIt {...props} /> : null}
    </Side>
  );
}

const DATES = [
  { key: "effectiveOn", label: "Starts" },
  { key: "renewalOn", label: "Decide on renewal by" },
  { key: "expiresOn", label: "Term ends" },
  { key: "terminatedOn", label: "Ended early on" },
] as const;

function Dates({ detail }: SideProps) {
  const { companyId } = useCompany();
  const change = useMutation(api.companyAgreements.changeLifecycle);
  const { busy, error, run } = useRun();
  const [saved, setSaved] = useState(false);
  const from = { effectiveOn: detail.lifecycle.effectiveOn ?? "", renewalOn: detail.lifecycle.renewalOn ?? "", expiresOn: detail.lifecycle.expiresOn ?? "", terminatedOn: detail.lifecycle.terminatedOn ?? "", terminationNote: detail.lifecycle.terminationNote ?? "" };
  const [form, setForm] = useState(from);
  const manage = detail.capabilities.manageRenewals;
  const dirty = JSON.stringify(form) !== JSON.stringify(from);
  const set = (key: keyof typeof form, value: string) => (setSaved(false), setForm((current) => ({ ...current, [key]: value })));
  return (
    <div className="grid gap-4">
      {detail.renewal?.renewsItself && detail.renewal.sayNoBy ? <Notice>It renews itself {shortDay(detail.renewal.on, detail.today)}. The last day to say no is {shortDay(detail.renewal.sayNoBy, detail.today)}, {detail.renewal.noticeDays} days before.</Notice> : null}
      <div className="grid gap-4 sm:grid-cols-2">
        {DATES.map(({ key, label }) => (
          <Field key={key} label={label}>
            <TextInput type="date" value={form[key]} disabled={!manage} onChange={(event) => set(key, event.target.value)} />
          </Field>
        ))}
      </div>
      <Field label="Why it ended">
        <TextInput value={form.terminationNote} disabled={!manage} onChange={(event) => set("terminationNote", event.target.value)} />
      </Field>
      <FormError message={error} />
      {manage ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" loading={busy} disabled={!dirty} onClick={() => void run(async () => { await change({ companyId, agreementId: idOf(detail), ...Object.fromEntries(Object.entries(form).filter(([, value]) => value !== "")) }); setSaved(true); })}>
            Save dates
          </Button>
          <span role="status" className="text-sm text-muted-foreground">{saved && !dirty ? "Saved." : ""}</span>
        </div>
      ) : null}
      <p className={plainText}>Being signed and being in force are two things: a signed one can start later. A renewal date is a reminder to decide. Selestial never renews, reprices or ends one by itself.</p>
    </div>
  );
}

function Notes({ detail }: SideProps) {
  const { companyId, timezone } = useCompany();
  const comment = useMutation(api.companyAgreements.comment);
  const resolve = useMutation(api.companyAgreements.resolveComment);
  const { busy, error, run } = useRun();
  const [text, setText] = useState("");
  return (
    <div className="grid gap-4">
      <form
        className="grid gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (text.trim()) void run(async () => { await comment({ companyId, agreementId: idOf(detail), text }); setText(""); });
        }}
      >
        <TextArea aria-label="A note" value={text} onChange={(event) => setText(event.target.value)} rows={3} placeholder="A question, or a change you want" />
        <FormError message={error} />
        <div>
          <Button type="submit" variant="primary" loading={busy} disabled={!text.trim()}>
            Add note
          </Button>
        </div>
      </form>
      {detail.comments.length === 0 ? <p className={plainText}>No notes yet.</p> : null}
      <ul className="grid gap-2.5">
        {detail.comments.map((row) => (
          <li key={row.id}>
            <Line picture={<Who name={row.by ?? "Team"} />} className={row.resolved ? "opacity-65" : undefined} title={row.text} detail={`${row.by ?? "A team member"}, ${when(row.at, timezone)}, on version ${row.version}`}>
              <Button size="sm" variant="outline" onClick={() => void run(() => resolve({ companyId, agreementId: idOf(detail), commentId: row.id as Id<"agreementComments">, resolved: !row.resolved }))}>
                {row.resolved ? "Open again" : "Done"}
              </Button>
            </Line>
          </li>
        ))}
      </ul>
    </div>
  );
}

const Row = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <div className="grid grid-cols-[8.5rem_minmax(0,1fr)] gap-3 py-2 text-sm">
    <dt className="text-muted-foreground">{label}</dt>
    <dd className="min-w-0 break-words text-strong">{children}</dd>
  </div>
);

/** What it is, on the record, and the less common things to do with it. */
function More({ detail, download, downloading, ask, onDone }: SideProps) {
  const { companyId, timezone } = useCompany();
  const routing = useMutation(api.companyAgreements.setSecondApproval);
  const unapprove = useMutation(api.companyAgreements.unapprove);
  const review = useMutation(api.companyAgreements.submitForReview);
  const archive = useMutation(api.companyAgreements.archiveAgreement);
  const restore = useMutation(api.companyAgreements.restoreAgreement);
  const { busy, error, run } = useRun();
  const caps = detail.capabilities;
  const id = idOf(detail);
  const early = ["draft", "needs_review"].includes(detail.workflow);
  const out = ["sent", "partially_signed"].includes(detail.workflow);
  return (
    <div className="grid gap-5">
      <FormError message={error} />
      <div className="grid gap-2.5">
        {caps.archiveExport ? <Choice icon={Download} title="Download as a PDF" detail={`Version ${detail.version.version}, as it is now`} disabled={downloading} onPress={download} /> : null}
        {detail.conversation?.id ? <Choice icon={ChatIcon} title="Open its chat" href={chatLink({ kind: "general", id: detail.conversation.id })} /> : caps.canEdit ? <Choice icon={Sparkles} title="Ask Selestial about it" detail="It reads it and asks what's still open" onPress={ask} /> : null}
        {caps.canEdit && detail.workflow === "draft" ? <Choice icon={Hand} disabled={busy} title="Ask someone to read it" detail="It waits for an Owner or Manager's yes" onPress={() => void run(async () => { await review({ companyId, agreementId: id }); onDone(); })} /> : null}
        {caps.canApprove && detail.approvedVersion && ["approved", "needs_review"].includes(detail.workflow) ? <Choice icon={RefreshCw} disabled={busy} title="Take the yes back" detail="It goes back to being written" onPress={() => void run(async () => { await unapprove({ companyId, agreementId: id }); onDone(); })} /> : null}
        {caps.archiveExport ? (
          detail.archived ? (
            <Choice icon={ArchiveIcon} disabled={busy} title="Bring it back" onPress={() => void run(async () => { await restore({ companyId, agreementId: id }); onDone(); })} />
          ) : (
            <Choice icon={ArchiveIcon} disabled={busy || out} title="Put it away" detail={out ? "Take it back first: someone can still sign it" : "Kept, not deleted. You can bring it back."} onPress={() => void run(async () => { await archive({ companyId, agreementId: id, reason: "Archived from the agreement" }); onDone(); })} />
          )
        ) : null}
      </div>
      {caps.archiveExport ? <GoogleDocExport agreementId={detail.id} version={detail.version.version} /> : null}
      {caps.canApprove && detail.workflow !== "signed" ? (
        <label className="flex items-start gap-2.5 text-sm text-strong">
          <Checkbox className="mt-0.5" checked={detail.requiresSecondApproval} disabled={!early || busy} onCheckedChange={(checked) => void run(() => routing({ companyId, agreementId: id, required: checked }))} />
          <span>
            Two different people have to approve this one
            {!detail.entitlements.expand.advanced_approval ? <span className="block text-muted-foreground">Not part of your plan.</span> : !early ? <span className="block text-muted-foreground">This can change only before it&apos;s approved.</span> : null}
          </span>
        </label>
      ) : null}
      <dl className="divide-y divide-border border-y border-border">
        <Row label="Kind">
          {detail.typeLabel}
          {detail.readinessLabel !== "template" ? <span className="block text-muted-foreground">{READINESS[detail.readinessLabel]?.meaning}</span> : null}
        </Row>
        {detail.note ? <Row label="Read closely">{detail.note}</Row> : null}
        <Row label="Where it is">
          {WORKFLOW[detail.workflow]?.label ?? detail.workflow}
          <span className="block text-muted-foreground">{WORKFLOW[detail.workflow]?.meaning}</span>
        </Row>
        {detail.approvedVersion ? (
          <Row label="Approved">
            Version {detail.approvedVersion} by {detail.approvedBy ?? "a team member"}
            {detail.secondApprovedBy ? ` and ${detail.secondApprovedBy}` : ""}
            {detail.approvedAt ? `, ${when(detail.approvedAt, timezone)}` : ""}
          </Row>
        ) : null}
        <Row label="Signatures">
          {PROVENANCE[detail.provenance]?.label}
          <span className="block text-muted-foreground">{PROVENANCE[detail.provenance]?.meaning}</span>
        </Row>
        <Row label="Who can see it">{ACCESS[detail.access]}</Row>
        <Row label="This version">
          Version {detail.version.version}, {when(detail.version.createdAt, timezone)}
          <span className="block text-muted-foreground">Fingerprint {detail.version.hash.slice(0, 12)}</span>
        </Row>
        {detail.supersedes ? (
          <Row label="Comes from">
            <Link href={agreementPath(detail.supersedes)} className="font-medium text-brand-700 underline underline-offset-2 dark:text-brand-300">
              An earlier agreement
            </Link>
            <span className="block text-muted-foreground">That one isn&apos;t changed by this one until this is signed.</span>
          </Row>
        ) : null}
      </dl>
      {detail.requests.length ? <Requests detail={detail} /> : null}
      {!detail.signing.configured || detail.signing.testMode ? <Notice tone="warning">{detail.signing.why}</Notice> : null}
    </div>
  );
}

/** Every time it was sent, and what each signer did. */
function Requests({ detail }: { detail: Detail }) {
  const { timezone } = useCompany();
  return (
    <details className="group">
      <summary className="flex min-h-10 cursor-pointer list-none items-center text-sm font-semibold text-strong underline-offset-2 hover:underline">
        {detail.requests.length === 1 ? "The time it was sent" : `The ${detail.requests.length} times it was sent`}
      </summary>
      <ul className="mt-2 grid gap-4">
        {detail.requests.map((request) => (
          <li key={request.id} className="grid gap-1.5 text-sm">
            <p className="font-medium text-strong">
              Version {request.version}: {REQUEST[request.status] ?? request.status}
              <span className="font-normal text-muted-foreground">{request.sentAt ? `, sent ${when(request.sentAt, timezone)}` : ""}</span>
            </p>
            {request.signers.map((signer) => (
              <p key={signer.email} className="text-muted-foreground">
                {signer.name}, {signer.email}: {(SIGNER[signer.status]?.label ?? signer.status).toLowerCase()}
                {signer.signedAt ? ` ${when(signer.signedAt, timezone)}` : signer.viewedAt ? ` ${when(signer.viewedAt, timezone)}` : signer.deliveredAt ? ` ${when(signer.deliveredAt, timezone)}` : ""}
                {signer.problem ? `. ${signer.problem}` : ""}
              </p>
            ))}
            {request.problem ? <p className="text-muted-foreground">{request.problem}</p> : null}
          </li>
        ))}
      </ul>
      <p className={cn(plainText, "mt-3")}>A sent email isn&apos;t a signature. Selestial shows one only when it was recorded.</p>
    </details>
  );
}

function TakeBack({ detail, onDone }: SideProps) {
  const { companyId } = useCompany();
  const withdraw = useMutation(api.agreementSigning.withdrawRequest);
  const replace = useMutation(api.agreementSigning.replace);
  const { busy, error, run } = useRun();
  const [reason, setReason] = useState("");
  const args = { companyId, agreementId: idOf(detail), reason: reason || undefined };
  return (
    <div className="grid gap-4">
      <Field label="Why" hint="Optional. Kept in its history.">
        <TextInput value={reason} onChange={(event) => setReason(event.target.value)} />
      </Field>
      <FormError message={error} />
      <div className="grid gap-2.5">
        <Choice icon={RefreshCw} trace disabled={busy} title="Take it back" detail="The links stop working. You can change it and send it again." onPress={() => void run(async () => { await withdraw(args); onDone(); })} />
        <Choice icon={PenLine} disabled={busy} title="Send fresh links" detail="Same version. The old links stop, and everyone signs again." onPress={() => void run(async () => { await replace(args); onDone(); })} />
      </div>
    </div>
  );
}

/** The document everyone signed, with who and when. How it was signed is said as the record has it. */
function SignedCopy({ detail, download, downloading }: SideProps) {
  const { companyId, timezone } = useCompany();
  const signedFile = useMutation(api.agreementSigning.signedDownload);
  const retry = useMutation(api.agreementSigning.retrySigned);
  const original = useMutation(api.agreementFiles.downloadUrl);
  const { busy, error, run } = useRun();
  const request = detail.requests.find((row) => row.status === "completed");
  const outside = detail.externalVerification;
  const here = request?.provider === "selestial";
  return (
    <div className="grid gap-4">
      <ul className="grid gap-2.5">
        {(request?.signers ?? []).map((signer) => (
          <li key={signer.email}>
            <Line picture={<Who name={signer.name} />} title={signer.name} detail={signer.signedAt ? `Signed ${when(signer.signedAt, timezone)}` : (SIGNER[signer.status]?.label ?? signer.status)} />
          </li>
        ))}
        {(outside?.signers ?? []).map((name) => (
          <li key={name}>
            <Line picture={<Who name={name} />} title={name} detail={outside!.signedOn ? `Signed ${isoDay(outside!.signedOn)}` : "Signed elsewhere"} />
          </li>
        ))}
      </ul>
      {outside ? (
        <Notice>
          Signed outside Selestial. {outside.verifiedByName ?? "A team member"} checked it on {when(outside.verifiedAt, timezone)}: {outside.note}
        </Notice>
      ) : null}
      <FormError message={error} />
      <div className="grid gap-2.5">
        {request?.hasSignedFile ? (
          <Choice icon={Download} trace disabled={busy} title="Download the signed copy" detail={request.evidence ? `With ${request.evidence}` : "Exactly what everyone signed"} onPress={() => void run(() => openInNewTab(async () => (await signedFile({ companyId, agreementId: idOf(detail) })).url))} />
        ) : request && here ? (
          <Choice icon={Download} trace disabled={downloading} title="Download the signed copy" detail="Exactly what everyone signed, with each signature under it" onPress={download} />
        ) : request ? (
          <Choice icon={RefreshCw} trace disabled={busy} title="Get the signed file" detail={request.problem ?? "The signing service hasn't handed it over yet. Try again."} onPress={() => void run(() => retry({ companyId, agreementId: idOf(detail) }))} />
        ) : null}
        {detail.files.map((file) => (
          <Choice key={file.id} icon={FileText} trace={!request} disabled={busy} title={file.name} detail="The file you added, as it was" onPress={() => void run(() => openInNewTab(async () => (await original({ companyId, fileId: file.id as Id<"agreementFiles"> })).url))} />
        ))}
      </div>
      {!detail.capabilities.archiveExport && here ? <p className={plainText}>An Owner or Manager can download it.</p> : null}
    </div>
  );
}

/** A signed agreement is changed by a new document that points back at it. */
function StartFrom({ kind, detail }: SideProps & { kind: "amendment" | "replacement" }) {
  const { companyId } = useCompany();
  const router = useRouter();
  const amend = useMutation(api.companyAgreements.amend);
  const { busy, error, run } = useRun();
  const renewing = detail.standing.kind === "renewal";
  return (
    <div className="grid gap-4">
      <p className={plainText}>
        {kind === "amendment"
          ? "This starts a new page that says what changes. You both sign it, and this one stays as it is beside it."
          : renewing
            ? "This starts a new agreement from this one's words. Change the price, the dates or anything else, and you both sign it. This one runs until then."
            : "This starts a new agreement from this one's words. Once you both sign it, it takes over from this one."}
      </p>
      <FormError message={error} />
      <div>
        <Button variant="primary" size="lg" loading={busy} onClick={() => void run(async () => router.push(agreementPath(await amend({ companyId, agreementId: idOf(detail), kind }))))}>
          {kind === "amendment" ? "Start the change" : renewing ? "Start the renewal" : "Start the new one"}
        </Button>
      </div>
    </div>
  );
}

/** Setting the day it stops, and writing the notice that says so. Saving a day tells nobody by itself. */
function EndIt({ detail, onDone }: SideProps) {
  const { companyId } = useCompany();
  const router = useRouter();
  const change = useMutation(api.companyAgreements.changeLifecycle);
  const create = useMutation(api.companyAgreements.create);
  const { busy, error, run } = useRun();
  const end = detail.renewal;
  const [on, setOn] = useState(end?.on ?? "");
  const [why, setWhy] = useState("");
  const name = detail.parties.find((party) => party.role !== "company")?.name;
  const who = name ? callName(name) : "the other side";
  const links = detail.links.filter((row) => ["customers", "properties"].includes(row.table)).map((row) => ({ table: row.table as "customers", id: row.recordId }));
  return (
    <div className="grid gap-5">
      {end?.renewsItself && end.sayNoBy ? <Notice>{end.sayNoBy >= detail.today ? `It asks for ${end.noticeDays} days' written notice, so ${who} has to hear by ${actBy(end.sayNoBy, detail.today)}.` : `Its last day to say no was ${shortDay(end.sayNoBy, detail.today)}. Check what it says before you end it.`}</Notice> : null}
      {links.length ? <Choice icon={PenLine} trace disabled={busy} title="Write the notice" detail={`A short notice to ${who}, for you to read and send`} onPress={() => void run(async () => router.push(agreementPath(await create({ companyId, docType: "termination_notice", links }))))} /> : null}
      <div className="grid gap-4">
        <Field label="Last day">
          <TextInput type="date" value={on} onChange={(event) => setOn(event.target.value)} />
        </Field>
        <Field label="Why" hint="Optional. Kept on this agreement.">
          <TextInput value={why} onChange={(event) => setWhy(event.target.value)} />
        </Field>
        <FormError message={error} />
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="primary" loading={busy} disabled={!on} onClick={() => void run(async () => { await change({ companyId, agreementId: idOf(detail), terminatedOn: on, terminationNote: why || undefined }); onDone(); })}>
            Save its last day
          </Button>
        </div>
        <p className={plainText}>This only records it here. It doesn&apos;t tell {who}, and it doesn&apos;t change any visit.</p>
      </div>
    </div>
  );
}
