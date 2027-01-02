"use client";

/**
 * The steps Recruiter asks a person to take on one application, done right where it asks: give the
 * applicant's own address, confirm a job board's forwarding, match the application to a role, open a file,
 * copy a link, and record a withdrawal, a do-not-contact request or a removal of their details.
 */
import { useConvex, useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, TextInput, useRun } from "@/components/app/form";
import { Check, Copy, Paperclip } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/selection";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { openInNewTab } from "@/lib/app/new-tab";

const BOARDS: Record<string, string> = { indeed: "Indeed", ziprecruiter: "ZipRecruiter" };
const NEEDS_ADDRESS = ["relay_unverified", "notification_only", "missing", "conflict"];

type Detail = {
  applicationId: Id<"applications">;
  applicantId: Id<"applicants">;
  source: string;
  stage: string;
  role: string | null;
  roleSeen: string | null;
  contact: { status: string; words: string; address: string | null; bounced: boolean };
  contactEvidence: { address: string; kind: string; where?: string }[];
  completion: { submittedAt: number | null };
};

/** Recruiter can't write to this person yet. Give their address, pick the right one, or confirm the job board forwards. */
export function ContactFix({ detail }: { detail: Detail }) {
  const { companyId, role } = useCompany();
  const resolve = useMutation(api.applications.resolveContact);
  const confirmRelay = useMutation(api.recruiter.confirmRelay);
  const { busy, error, run } = useRun();
  const [address, setAddress] = useState("");
  const [done, setDone] = useState<string | null>(null);
  if (!NEEDS_ADDRESS.includes(detail.contact.status) && !detail.contact.bounced) return null;
  const board = BOARDS[detail.source];
  const candidates = [...new Set(detail.contactEvidence.map((row) => row.address))].filter((value) => value !== detail.contact.address || detail.contact.status === "conflict");
  return (
    <section aria-labelledby="contact-fix" className="grid gap-2.5 rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 p-3.5">
      <h3 id="contact-fix" className="text-sm font-semibold text-strong">
        {detail.contact.bounced ? "The last email to this person didn't go through" : "Recruiter needs a way to reach this person"}
      </h3>
      <p className="text-xs text-muted-foreground">{detail.contact.words}</p>
      {detail.contact.status === "conflict" && candidates.length ? (
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs text-muted-foreground">Use:</span>
          {candidates.map((candidate) => (
            <Button key={candidate} size="xs" variant="outline" loading={busy} onClick={() => void run(async () => { await resolve({ companyId, applicationId: detail.applicationId, address: candidate }); setDone(`Recruiter will write to ${candidate}.`); })}>
              {candidate}
            </Button>
          ))}
        </div>
      ) : null}
      <form
        className="flex flex-wrap items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          void run(async () => {
            await resolve({ companyId, applicationId: detail.applicationId, address: address.trim() });
            setDone(`Recruiter will write to ${address.trim()}.`);
            setAddress("");
          });
        }}
      >
        <TextInput type="email" aria-label="The applicant's own email address" placeholder={board ? `Their own email, from ${board}` : "Their own email address"} value={address} onChange={(event) => setAddress(event.target.value)} className="min-w-0 flex-1" />
        <Button type="submit" size="sm" variant="primary" disabled={!address.includes("@")} loading={busy}>
          Use this address
        </Button>
      </form>
      {detail.contact.status === "relay_unverified" && board ? (
        role === "owner" ? (
          <div className="grid gap-1.5 border-t border-brand-500/25 pt-2.5">
            <p className="text-xs text-muted-foreground">
              Or, if you&apos;ve checked that {board}&apos;s forwarding address reaches your applicants, confirm it once. Recruiter then writes through it for this applicant and every other {board} applicant waiting on the same thing. You can take it back in Recruiter&apos;s Playbook.
            </p>
            <Button size="sm" variant="outline" className="justify-self-start" loading={busy} onClick={() => void run(async () => { const result = await confirmRelay({ companyId, source: detail.source as "indeed", confirmed: true }); setDone(`${board} forwarding confirmed. ${result.updated} application${result.updated === 1 ? "" : "s"} can go ahead.`); })}>
              {board}&apos;s forwarding reaches applicants
            </Button>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">An Owner can confirm that {board}&apos;s forwarding reaches applicants.</p>
        )
      ) : null}
      {done ? (
        <p role="status" className="flex items-center gap-1.5 text-xs text-success-foreground">
          <Check className="size-3.5" aria-hidden /> {done}
        </p>
      ) : null}
      <FormError message={error} />
    </section>
  );
}

/** The notice named a role Recruiter couldn't match. A person picks the role, and Recruiter carries on. */
export function RoleFix({ detail }: { detail: Detail }) {
  const { companyId } = useCompany();
  const roles = useQuery(api.hiringNeeds.list, { companyId });
  const assign = useMutation(api.applications.assignRole);
  const { busy, error, run } = useRun();
  const [needId, setNeedId] = useState("");
  if (detail.role || detail.completion.submittedAt || detail.stage === "closed" || detail.stage === "withdrawn") return null;
  const choices = (roles ?? []).filter((row) => row.status !== "closed");
  return (
    <section aria-labelledby="role-fix" className="grid gap-2 rounded-xl border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 p-3.5">
      <h3 id="role-fix" className="text-sm font-semibold text-strong">
        Which role is this for?
      </h3>
      <p className="text-xs text-muted-foreground">{detail.roleSeen ? `The notice said "${detail.roleSeen}", which doesn\u2019t match a role here.` : "The notice didn\u2019t name a role."} Nothing is sent until it&apos;s matched.</p>
      {choices.length ? (
        <div className="flex flex-wrap items-center gap-2">
          <Select value={needId} onValueChange={(next) => setNeedId(next ?? "")} options={choices.map((row) => ({ value: row._id, label: `${row.title || "Untitled role"}${row.status === "open" ? "" : ` (${row.status})`}` }))} placeholder="Choose a role" aria-label="Role" />
          <Button size="sm" variant="primary" disabled={!needId} loading={busy} onClick={() => void run(() => assign({ companyId, applicationId: detail.applicationId, needId: needId as Id<"hiringNeeds"> }))}>
            Match to this role
          </Button>
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">There are no roles yet. Add one in Recruiter&apos;s Playbook, then match this application.</p>
      )}
      <FormError message={error} />
    </section>
  );
}

/** A file the applicant sent, opened through a short-lived private address. */
export function FileLink({ attachmentId, fileName }: { attachmentId: Id<"applicantAttachments">; fileName: string }) {
  const { companyId } = useCompany();
  const convex = useConvex();
  const [problem, setProblem] = useState<string | null>(null);
  return (
    <button
      type="button"
      className="inline-flex min-w-0 items-center gap-2 text-left text-strong underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500"
      onClick={async () => {
        setProblem(null);
        const opened = await openInNewTab(() => convex.query(api.applications.attachmentUrl, { companyId, attachmentId })).catch(() => false);
        // A file still being checked has no address yet (convex/lib/files/intake.ts), as well as one that is gone.
        if (!opened) setProblem("This file can't be opened right now. If it was just uploaded, it may still be being checked: try again in a minute.");
      }}
    >
      <Paperclip className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span className="truncate">{fileName}</span>
      {problem ? <span className="text-xs text-destructive-foreground">{problem}</span> : null}
    </button>
  );
}

const LINK_FOR: Record<string, { purpose: "apply" | "interview" | "hiring-offer"; label: string } | undefined> = {
  invited: { purpose: "apply", label: "Copy their application link" },
  application_started: { purpose: "apply", label: "Copy their application link" },
  interview: { purpose: "interview", label: "Copy their interview link" },
  offer_sent: { purpose: "hiring-offer", label: "Copy their offer link" },
};

/** Less common steps on an application, kept together and out of the way. */
export function MoreActions({ detail, doNotContact }: { detail: Detail; doNotContact: boolean }) {
  const { companyId } = useCompany();
  const reveal = useMutation(api.applications.revealLink);
  const withdraw = useMutation(api.applications.recordWithdrawal);
  const setDoNotContact = useMutation(api.applications.setDoNotContact);
  const remove = useMutation(api.applications.removeApplicantData);
  const { busy, error, run } = useRun();
  const [confirm, setConfirm] = useState<"withdraw" | "remove" | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const link = LINK_FOR[detail.stage];
  const open = detail.stage !== "closed" && detail.stage !== "withdrawn";
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-xs font-semibold text-muted-foreground">More</summary>
      <div className="mt-2 grid gap-2">
        <div className="flex flex-wrap gap-2">
          {link ? (
            <Button
              size="xs"
              variant="outline"
              loading={busy}
              onClick={() =>
                void run(async () => {
                  const { url } = await reveal({ companyId, applicationId: detail.applicationId, purpose: link.purpose });
                  try {
                    await navigator.clipboard.writeText(url);
                    setCopied("Copied. It's their personal link: only share it with them.");
                  } catch {
                    setCopied(url);
                  }
                })
              }
            >
              <Copy aria-hidden /> {link.label}
            </Button>
          ) : null}
          {open ? (
            <Button size="xs" variant="outline" onClick={() => setConfirm("withdraw")}>
              They withdrew
            </Button>
          ) : null}
          <Button size="xs" variant="outline" loading={busy} onClick={() => void run(() => setDoNotContact({ companyId, applicantId: detail.applicantId, doNotContact: !doNotContact }))}>
            {doNotContact ? "They may be contacted again" : "They asked not to be contacted"}
          </Button>
          {!open ? (
            <Button size="xs" variant="destructive-outline" onClick={() => setConfirm("remove")}>
              Remove their personal details
            </Button>
          ) : null}
        </div>
        {copied ? <p role="status" className="break-all text-xs text-muted-foreground">{copied}</p> : null}
        {confirm ? (
          <div role="alertdialog" aria-label="Confirm" className="flex flex-wrap items-center gap-2 rounded-lg border border-brand-500/25 bg-brand-500/[.06] dark:bg-brand-500/15 p-2.5 text-xs text-strong">
            <span className="min-w-0 flex-1">{confirm === "withdraw" ? "Close this application as withdrawn. Recruiter stops every message about it." : "Remove their name, contact details, answers and files. A line with no person in it stays for your records. This can't be undone."}</span>
            <Button
              size="xs"
              variant={confirm === "remove" ? "destructive-outline" : "secondary"}
              loading={busy}
              onClick={() => void run(async () => { if (confirm === "withdraw") await withdraw({ companyId, applicationId: detail.applicationId }); else await remove({ companyId, applicantId: detail.applicantId }); setConfirm(null); })}
            >
              {confirm === "withdraw" ? "Record withdrawal" : "Remove details"}
            </Button>
            <Button size="xs" variant="ghost" onClick={() => setConfirm(null)}>
              Cancel
            </Button>
          </div>
        ) : null}
        <FormError message={error} />
      </div>
    </details>
  );
}
