"use client";

import { useMutation } from "convex/react";
import Link from "next/link";
import { useState } from "react";

import { IntegrationMark } from "@/components/app/integration-mark";
import { useCompany } from "@/components/app/company";
import { Check, Copy, ExternalLink, Eye, Rocket, Sparkles } from "@/components/icons";
import { Button } from "@/components/ui/button";

import { api } from "../../../../convex/_generated/api";
import { copyText, Problem, savedWords, StatusBadge, useSaving, type Setup, type Tab } from "./shared";

const first = (text: string | null | undefined, fallback = "not set") => (text && text.trim() ? text.trim() : fallback);

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-1.5 border-b border-border/70 py-3 last:border-b-0">
      <h3 className="text-xs font-semibold text-muted-foreground">{title}</h3>
      {children}
    </section>
  );
}

/** Where a part of the setup came from, as a small disclosure. No made-up citations: only the records' own provenance. */
function BasedOn({ setup }: { setup: Setup }) {
  const notes = new Map<string, string[]>();
  for (const part of setup.role?.parts ?? []) {
    if (!part.value || part.state === "missing" || part.state === "optional") continue;
    const note = part.state === "suggested" ? "A Recruiter suggestion you accepted" : part.note === "Saved in Recruiter's Playbook" ? "Existing hiring role" : (part.note ?? (part.state === "supplied" ? "Your answer" : part.state));
    notes.set(note, [...(notes.get(note) ?? []), part.label]);
  }
  if (!notes.size) return null;
  return (
    <details className="text-xs text-muted-foreground">
      <summary className="cursor-pointer select-none font-medium text-brand-300 focus-visible:outline-2 focus-visible:outline-brand-500">Based on</summary>
      <ul className="mt-1.5 grid gap-1">
        {[...notes.entries()].map(([note, labels]) => (
          <li key={note}>
            <span className="font-medium text-foreground">{note}:</span> {labels.join(", ")}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function ShareLink({ setup }: { setup: Setup }) {
  const [copied, setCopied] = useState<boolean | null>(null);
  const url = setup.link.url;
  const applicants = setup.role?.applicants ?? 0;
  if (!url) {
    return (
      <div className="rounded-xl border border-border bg-card p-4 text-sm">
        <p className="font-medium text-strong">{setup.link.why ?? "The link works once you publish."}</p>
        {setup.link.why?.includes("Booking rules") ? (
          <Button size="sm" variant="outline" className="mt-2" render={<Link href="/app/settings" />}>
            Choose your page address <ExternalLink aria-hidden />
          </Button>
        ) : null}
      </div>
    );
  }
  return (
    <div className="grid gap-2 rounded-xl border border-success/30 bg-success/5 p-4">
      <p className="text-sm font-semibold text-strong">{applicants === 0 ? "Your application is ready. Share the link where you're hiring." : `${applicants} applicant${applicants === 1 ? "" : "s"} so far. The application is live.`}</p>
      <p className="break-all rounded-lg border border-border bg-card px-3 py-2 text-xs text-foreground">{url}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          variant="primary"
          onClick={async () => {
            setCopied(await copyText(url));
            setTimeout(() => setCopied(null), 2500);
          }}
        >
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />} {copied === false ? "Copy it by hand" : copied ? "Copied" : "Copy link"}
        </Button>
        <Button size="sm" variant="outline" render={<a href={url} target="_blank" rel="noreferrer" />}>
          <Eye aria-hidden /> Preview <span className="sr-only">(opens in a new tab)</span>
        </Button>
      </div>
      <p aria-live="polite" className="sr-only">{copied ? "Link copied" : ""}</p>
    </div>
  );
}

export function BriefPreview({ setup, owner, goTab, ask }: { setup: Setup; owner: boolean; goTab: (tab: Tab) => void; ask: (text: string) => void }) {
  const { companyId } = useCompany();
  const publish = useMutation(api.recruiterSetup.publish);
  const { busy, problem, run } = useSaving();
  const [reviewed, setReviewed] = useState<number | null>(null);
  const confirming = reviewed === setup.revision;
  const [published, setPublished] = useState<number | null>(null);
  const role = setup.role;
  const part = (key: string) => role?.parts.find((row) => row.key === key);
  const readiness = setup.readiness;
  const missing = (role?.parts ?? []).filter((row) => row.state === "missing");
  const live = role?.status === "open";
  const blocked = [...readiness.blockers];
  const canActivate = readiness.canPublish && owner;
  const heading = readiness.canPublish || live ? "Your recruiting setup is ready to review" : "Your hiring setup brief";

  return (
    <section aria-labelledby="brief-title" className="grid gap-3">
      <header className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <h2 id="brief-title" tabIndex={-1} className="font-heading text-lg tracking-tight text-strong outline-none">
            {heading}
          </h2>
          <p className="text-xs text-muted-foreground">A working summary of the real records. It changes as they do. {savedWords(setup.updatedAt)}</p>
        </div>
      </header>

      <div className="rounded-xl border border-border bg-card px-4">
        <Section title="Who you're hiring">
          {role ? (
            <>
              <p className="text-sm text-strong">
                {part("openings")?.state === "missing" ? "Some" : first(part("openings")?.value)} × <strong>{first(role.title)}</strong> in {first(part("location")?.value)}.
                {part("engagement")?.value ? ` ${part("engagement")!.value}.` : ""}
              </p>
              <p className="text-sm text-muted-foreground">Availability: {first(part("requiredAvailability")?.value, "needs your input")}.</p>
              <BasedOn setup={setup} />
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Nothing yet. Tell Recruiter who you need.</p>
          )}
        </Section>
        <Section title="Requirements">
          <p className="whitespace-pre-line text-sm text-foreground">{part("requirements")?.value ?? "None set. Everything optional until you say otherwise."}</p>
        </Section>
        <Section title="Prepared">
          <ul className="grid gap-1.5">
            {readiness.items.map((item) => (
              <li key={item.key} className="flex flex-wrap items-center gap-2 text-sm">
                <span className="min-w-28 font-medium text-strong">{item.label}</span>
                <StatusBadge status={item.status} label={item.words} />
                {item.key === "role" ? <ReviewLink onClick={() => goTab("role")}>Review</ReviewLink> : null}
                {item.key === "application" && item.status !== "not_started" ? <ReviewLink onClick={() => goTab("application")}>Preview application</ReviewLink> : null}
                {item.key === "messages" && item.status !== "not_started" ? <ReviewLink onClick={() => goTab("messages")}>Review messages</ReviewLink> : null}
                {item.key === "permissions" ? <ReviewLink onClick={() => goTab("controls")}>Review controls</ReviewLink> : null}
              </li>
            ))}
          </ul>
        </Section>
        <Section title="Outstanding decisions">
          {missing.length === 0 && readiness.open.length === 0 && blocked.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing is waiting on you.</p>
          ) : (
            <ul className="grid list-disc gap-1 pl-5 text-sm text-foreground">
              {missing.map((row) => (
                <li key={row.key}>
                  {row.label}: {row.note ?? "needs your input"}
                </li>
              ))}
              {readiness.open.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
        </Section>
        <Section title="What you can do now">
          <p className="text-sm text-foreground">
            {live ? "The application is live. Share the link below." : canActivate ? "Publish the application. Gmail and texting aren't needed to share it." : blocked.length ? "Not yet:" : "Finish the role and the application, then publish."}
          </p>
          {!live && blocked.length ? (
            <ul className="grid list-disc gap-1 pl-5 text-sm text-warning-foreground">
              {blocked.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          ) : null}
        </Section>
      </div>

      {role ? (
        <div className="grid gap-2 rounded-xl border border-border bg-card p-4">
          <p className="text-sm font-semibold text-strong">Next steps</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" disabled aria-label="Drafts are saved automatically">
              <Check aria-hidden /> Drafts saved
            </Button>
            <Button size="sm" variant="outline" disabled={!setup.application} onClick={() => goTab("application")}>
              <Eye aria-hidden /> Preview application
            </Button>
            <Button size="sm" variant="primary" disabled={!canActivate || busy} onClick={() => setReviewed(setup.revision)}>
              <Rocket aria-hidden /> Publish application
            </Button>
            <Button size="sm" variant="outline" render={<Link href="/app/agents/recruiter/hiring-setup#inbox" />}>
              <IntegrationMark id="gmail" size="xs" /> Connect Gmail
            </Button>
            <Button size="sm" variant="outline" onClick={() => goTab("controls")}>
              Enable approved follow-ups
            </Button>
          </div>
          {!owner ? <p className="text-xs text-muted-foreground">Only the Owner publishes.</p> : null}
          {confirming ? (
            <div role="alertdialog" aria-label="Confirm publishing" className="grid gap-2 rounded-lg border border-brand-500/40 bg-brand-950/60 p-3 text-sm">
              <p className="font-semibold text-strong">Publish this application and open the role?</p>
              <ul className="grid list-disc gap-1 pl-5 text-xs text-foreground">
                <li>Anyone with the link can apply once it&apos;s published.</li>
                <li>Applicants already in progress keep the version they started on.</li>
                <li>Nothing is emailed by publishing. Whether Recruiter invites or reminds people on its own stays as set in Recruiter controls.</li>
                <li>You can pause the role any time. Emails already sent can&apos;t be recalled.</li>
              </ul>
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  loading={busy}
                  onClick={async () => {
                    const result = await run(() => publish({ companyId, expectedRevision: setup.revision }));
                    if (result?.ok) {
                      setReviewed(null);
                      setPublished((result as { version: number }).version);
                    }
                  }}
                >
                  Publish now
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setReviewed(null)}>
                  Not yet
                </Button>
              </div>
            </div>
          ) : null}
          <Problem problem={problem} />
          {published ? <p role="status" className="text-xs text-success-foreground">Published version {published}. The role is open.</p> : null}
        </div>
      ) : null}
      {role && role.status !== "draft" ? <ShareLink setup={setup} /> : null}

      {setup.changes.length ? (
        <details className="rounded-xl border border-border bg-card px-4 py-3 text-sm">
          <summary className="cursor-pointer select-none font-semibold text-strong">What changed recently</summary>
          <ul className="mt-2 grid gap-1.5 text-xs text-muted-foreground">
            {setup.changes.map((change) => (
              <li key={change.changeId}>
                <span className="text-foreground">{change.summary.join("; ")}</span> · {change.via !== "controls" ? "Recruiter" : "you"} · {new Date(change.at).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })}
                {change.undone ? " · undone" : ""}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      <Button size="sm" variant="ghost" className="justify-self-start" onClick={() => ask("Change something in the setup: ")}>
        <Sparkles aria-hidden /> Ask Recruiter to change something
      </Button>
    </section>
  );
}

function ReviewLink({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" onClick={onClick} className="text-xs font-medium text-brand-300 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
      {children}
    </button>
  );
}
