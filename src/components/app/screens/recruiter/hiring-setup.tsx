"use client";

/**
 * Recruiter's Playbook. Everyday first: the roles, what Recruiter sends at each step of an application, and
 * the answers it may give. Behind "More settings": application and message rules (timing, limits,
 * channels) and the hiring inbox with its diagnostics. Hiring decisions are the Owner's: one by one, or as the
 * standing approval they gave for a role (role-path.tsx).
 */
import { useMutation, useQuery } from "convex/react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";

import { HowItWorks, PlaybookHistory, PlaybookSections, SectionIntro, StepFact, type PlaybookFlow, type PlaybookSection, type WorkflowStep } from "@/components/app/agentic";
import { Answer } from "@/components/app/agreements/look";
import { useCompany } from "@/components/app/company";
import { RoleList } from "@/components/app/recruiter-setup/role-list";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { HiringInboxPanel, RecruitingRules } from "@/components/app/settings/recruiting";
import { useUnsavedWarning } from "@/components/app/settings/save-bar";
import { BriefcaseBusiness, ClipboardList, HistoryIcon, Mail, MessageCircleQuestion, Workflow as WorkflowIcon } from "@/components/icons";
import { Panel } from "@/components/app/shell";
import { useNow } from "@/components/app/use-now";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { Switch } from "@/components/ui/selection";
import { whenLabel } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { ApplicationReminders } from "./application-reminders";
import { HiringNeedsScreen } from "./hiring-needs";
import { RolePage } from "./role";
import { HiringModeSettings } from "./role-path";

/** One role, at an address of its own, in place of the playbook's list of them. */
function OneRole({ needId, section }: { needId: string; section: string | null }) {
  const { companyId } = useCompany();
  const needs = useQuery(api.hiringNeeds.list, { companyId });
  if (!needs) return <Skeleton className="h-[32rem] rounded-3xl" />;
  const need = needs.find((row) => row._id === needId);
  if (!need) return <Answer title="This role isn’t here any more." back={{ href: "/app/agents/recruiter/hiring-setup#roles", label: "All roles" }} />;
  return <RolePage need={need} section={section === "screening" || section === "path" || section === "agreement" ? section : null} />;
}

export function HiringSetupScreen() {
  // Google sends the Owner back with ?mailbox=<outcome>; open the inbox section so they see the result.
  const params = useSearchParams();
  const initial = params.get("mailbox") ? "inbox" : undefined;
  const sent = useWhatRecruiterSends();
  const asked = params.get("role");
  if (asked) return <OneRole needId={asked} section={params.get("section")} />;
  const sections: PlaybookSection[] = [
    { id: "communication", label: "What Recruiter sends", flows: sent.flows, content: sent.flows.length ? undefined : <Skeleton className="h-64 rounded-[1.75rem]" /> },
    {
      id: "roles",
      label: "Roles",
      icon: BriefcaseBusiness,
      detail: "The roles you hire for, and what you need next",
      content: (
        <div className="grid gap-3">
          <SectionIntro>The roles Recruiter hires for. Each has its own application form and approved details.</SectionIntro>
          <RoleList />
          <HiringNeedsScreen embedded />
        </div>
      ),
    },
    {
      id: "faq",
      label: "Hiring answers",
      icon: MessageCircleQuestion,
      detail: "What a reply to an applicant may say",
      content: (
        <div className="grid gap-3">
          <SectionIntro>With a role&apos;s approved details, these are all a reply to an applicant may say.</SectionIntro>
          <HiringFaq />
        </div>
      ),
    },
    {
      id: "rules",
      label: "Application & messages",
      icon: ClipboardList,
      detail: "Reminder times, limits and sending hours",
      group: "detailed",
      content: (
        <div className="grid gap-4">
          <SectionIntro>The application, reminder times and limits, channels and sending hours.</SectionIntro>
          <HiringModeSettings />
          <RecruitingRules inbox={false} />
          <Services />
        </div>
      ),
    },
    {
      id: "inbox",
      label: "Hiring inbox",
      icon: Mail,
      detail: "Where it reads hiring mail, and nowhere else",
      group: "detailed",
      content: (
        <div className="grid gap-4">
          <SectionIntro>Where Recruiter reads hiring mail, job-board forwarding, and its recent reads. Recruiter never opens mail outside the boundary you choose.</SectionIntro>
          <Discovery />
          <HiringInboxPanel />
          <JobBoardForwarding />
          <RecentReads />
        </div>
      ),
    },
    { id: "workflows", label: "Workflows", icon: WorkflowIcon, detail: "Your own rules for reminding applicants", group: "detailed", content: <ApplicationReminders /> },
    {
      id: "history",
      label: "Change history",
      icon: HistoryIcon,
      detail: "Who changed what, and when",
      group: "detailed",
      content: (
        <div className="grid gap-4">
          <SectionIntro>Who saved Recruiter&apos;s rules, and when.</SectionIntro>
          <PlaybookHistory agent="recruiter" />
        </div>
      ),
    },
  ];
  return (
    <PlaybookSections
      label="Recruiter's Playbook"
      initial={initial}
      sections={sections}
      notice={sent.notice}
      how={
        <HowItWorks
          does={["Reads hiring mail only inside the boundary you set for each inbox", "Files applications and sends application links, when you allow it", "Reminds applicants and answers routine questions from your approved answers", ...(sent.automatic ? ["Sends your approved offer to applicants who meet every requirement, on the roles whose hiring path you approved"] : [])]}
          comesToYou={[sent.automatic ? "Who to interview, offer or decline, on every role whose hiring path you haven't approved, and anyone who doesn't clearly meet every requirement" : "Who to interview, offer or decline: Recruiter never sends a hiring decision by itself", "Pay, and anything your approved answers don't cover", "Anything unclear: a missing address, a possible duplicate, a flagged message"]}
        />
      }
    />
  );
}

const BOARD_NAMES = { indeed: "Indeed", ziprecruiter: "ZipRecruiter" } as const;

/**
 * Indeed and ZipRecruiter often hide an applicant's address behind their own forwarding address. Recruiter
 * writes through it only once the Owner has confirmed it reaches applicants. Confirming lets every waiting
 * application from that board go ahead; taking it back stops new writing through it.
 */
function JobBoardForwarding() {
  const { companyId, role } = useCompany();
  const playbook = useQuery(api.recruiter.playbook, { companyId });
  const inboxes = useQuery(api.inboxes.list, { companyId });
  const confirm = useMutation(api.recruiter.confirmRelay);
  const readNow = useMutation(api.recruiter.readInboxNow);
  const { busy, error, run } = useRun();
  const [note, setNote] = useState<string | null>(null);
  if (!playbook) return <Skeleton className="h-28 rounded-2xl" />;
  const verified = playbook.settings.verifiedRelays as string[];
  const hiring = (inboxes?.inboxes ?? []).filter((row) => row.status === "connected" && row.purposes.some((purpose) => purpose.id === "hiring"));
  return (
    <Panel title="Job board forwarding">
      <div className="grid gap-3 text-sm">
        <p className="text-muted-foreground">Some job boards only give a forwarding address instead of the applicant&apos;s own. Confirm a board once you&apos;ve checked that a message to its forwarding address reaches the applicant. Until then, Recruiter asks you for the applicant&apos;s own address.</p>
        <ul className="grid gap-2">
          {(Object.keys(BOARD_NAMES) as (keyof typeof BOARD_NAMES)[]).map((board) => {
            const on = verified.includes(board);
            return (
              <li key={board} className="flex flex-wrap items-center gap-2 rounded-xl border border-border px-3 py-2">
                <span className="min-w-0 flex-1">
                  <span className="font-medium text-strong">{BOARD_NAMES[board]}</span> <span className="text-xs text-muted-foreground">{on ? "· confirmed: Recruiter writes through its forwarding address" : "· not confirmed: Recruiter asks you for the applicant's own address"}</span>
                </span>
                {role === "owner" ? (
                  <Button size="xs" variant={on ? "ghost" : "outline"} loading={busy} onClick={() => void run(async () => { const result = await confirm({ companyId, source: board, confirmed: !on }); setNote(on ? `${BOARD_NAMES[board]} forwarding is no longer confirmed.` : `${BOARD_NAMES[board]} forwarding confirmed. ${result.updated} waiting application${result.updated === 1 ? "" : "s"} can go ahead.`); })}>
                    {on ? "Take back" : "It reaches applicants"}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
        {hiring.length ? (
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
            <span className="text-xs text-muted-foreground">Don&apos;t want to wait for the next scheduled read?</span>
            {hiring.map((inbox) => (
              <Button key={inbox.id} size="xs" variant="outline" loading={busy} onClick={() => void run(async () => { await readNow({ companyId, connectionId: inbox.id }); setNote(`Reading ${inbox.address} now. New applications appear in Applicants as they're filed.`); })}>
                Check {inbox.address} now
              </Button>
            ))}
          </div>
        ) : null}
        {note ? <p role="status" className="text-xs text-muted-foreground">{note}</p> : null}
        <FormError message={error} />
      </div>
    </Panel>
  );
}

const MODES = [
  { id: "hiring_inbox", title: "A hiring inbox", recommended: true, words: "The whole mailbox is for hiring (for example hiring@yourcompany). Recruiter still leaves alone what is plainly not hiring mail." },
  { id: "label", title: "A Gmail label", recommended: true, words: "You file hiring mail under one label in your business inbox. Recruiter reads only mail with that label, including mail you label later." },
  { id: "search", title: "Find hiring emails in my business inbox", recommended: false, words: "Recruiter searches a shared inbox for job-board notices and clear hiring words. It may miss an inquiry that never says what it's about; those can land in “Possibly hiring-related”." },
] as const;

/** How Recruiter finds hiring mail in each connected inbox. */
function Discovery() {
  const { companyId, role } = useCompany();
  const overview = useQuery(api.recruiter.overview, { companyId });
  const set = useMutation(api.recruiter.setDiscovery);
  const { busy, error, run } = useRun();
  const [labels, setLabels] = useState<Record<string, string>>({});
  if (!overview) return <Skeleton className="h-40 rounded-2xl" />;
  const inboxes = overview.inbox.filter((row) => row.status !== "disconnected");
  if (inboxes.length === 0) return null;
  return (
    <Panel title="Where Recruiter looks for hiring mail">
      <p className="mb-3 text-sm text-muted-foreground">A dedicated inbox or a label gives the clearest boundary. Recruiter never opens mail outside the choice you make here, whichever way new mail arrives.</p>
      <FormError message={error} />
      <div className="grid gap-5">
        {inboxes.map((inbox) => {
          const label = labels[inbox.connectionId] ?? inbox.label ?? "";
          return (
            <fieldset key={inbox.connectionId} className="grid gap-2" disabled={role !== "owner" || busy}>
              <legend className="mb-1 text-sm font-medium text-strong">{inbox.address}</legend>
              <div className="grid gap-2 md:grid-cols-3">
                {MODES.map((mode) => {
                  const on = inbox.discovery === mode.id;
                  return (
                    <label key={mode.id} className={cn("grid cursor-pointer gap-1 rounded-xl border p-3 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-brand-500", on ? "border-brand-500 bg-brand-500/5" : "border-border hover:border-brand-500/50")}>
                      <span className="flex items-center gap-2">
                        <input
                          type="radio"
                          name={`mode-${inbox.connectionId}`}
                          className="sr-only"
                          checked={on}
                          onChange={() => {
                            if (mode.id === "label" && !label.trim()) return setLabels({ ...labels, [inbox.connectionId]: label });
                            void run(() => set({ companyId, connectionId: inbox.connectionId as Id<"mailboxConnections">, mode: mode.id, label: mode.id === "label" ? label : undefined }));
                          }}
                        />
                        <span aria-hidden className={cn("grid size-4 place-items-center rounded-full border", on ? "border-brand-500" : "border-border")}>{on ? <span className="size-2 rounded-full bg-brand-500" /> : null}</span>
                        <span className="font-medium text-strong">{mode.title}</span>
                        {mode.recommended ? <Badge variant="outline" size="sm">Recommended</Badge> : null}
                      </span>
                      <span className="text-xs leading-relaxed text-muted-foreground">{mode.words}</span>
                    </label>
                  );
                })}
              </div>
              <div className="flex flex-wrap items-end gap-2">
                <Field label="Label name" hint="Needed for the label option. It must already exist in Gmail; Recruiter doesn't create labels or filters.">
                  <TextInput value={label} placeholder="Hiring" onChange={(event) => setLabels({ ...labels, [inbox.connectionId]: event.target.value })} className="max-w-[14rem]" />
                </Field>
                <Button size="sm" variant="outline" disabled={!label.trim() || role !== "owner"} loading={busy} onClick={() => void run(() => set({ companyId, connectionId: inbox.connectionId as Id<"mailboxConnections">, mode: "label", label }))}>
                  Use this label
                </Button>
              </div>
            </fieldset>
          );
        })}
      </div>
      <p className="mt-4 text-xs text-muted-foreground">Gmail&apos;s read permission covers your whole mailbox: Google can&apos;t limit it to hiring mail. Selestial keeps to the boundary you choose here, and keeps nothing from mail outside it except an id that stops it being looked at twice.</p>
    </Panel>
  );
}

/** The latest reads, as they really happened. */
function RecentReads() {
  const { companyId, role, timezone } = useCompany();
  const now = useNow();
  const runs = useQuery(api.recruiter.inboxRuns, role === "office" ? "skip" : { companyId });
  if (!runs || runs.length === 0) return null;
  return (
    <Panel title="Recent reads">
      <div className="grid gap-4">
        {runs.map((inbox) => (
          <div key={inbox.connectionId}>
            <p className="mb-1.5 text-sm font-medium text-strong">
              {inbox.address} {inbox.status !== "connected" ? <Badge variant="warning" size="sm">Needs attention</Badge> : null}
            </p>
            {inbox.problem ? <p className="mb-2 text-sm text-warning-foreground">{inbox.problem}</p> : null}
            {inbox.runs.length === 0 ? (
              <p className="text-sm text-muted-foreground">Not read yet.</p>
            ) : (
              <ul className="grid gap-1 text-sm">
                {inbox.runs.map((entry) => (
                  <li key={entry.startedAt} className="flex flex-wrap items-center gap-2">
                    <Badge variant={entry.outcome === "failed" ? "error" : entry.outcome === "partial" ? "warning" : entry.outcome === "read" ? "success" : "outline"} size="sm">
                      {entry.outcome === "failed" ? "Didn't finish" : entry.outcome === "partial" ? "More to read" : entry.outcome === "read" ? "Read" : "Reading"}
                    </Badge>
                    <span className="text-muted-foreground">{whenLabel(entry.startedAt, now, timezone)}</span>
                    <span className="text-strong">
                      {entry.filed} looked at · {entry.opened} opened{entry.possible ? ` · ${entry.possible} possibly hiring-related` : ""}
                    </span>
                    {entry.problem ? <span className="text-xs text-warning-foreground">{entry.problem}</span> : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        ))}
      </div>
    </Panel>
  );
}

/**
 * What Recruiter sends, in the order an application moves. Each message step is one of the five switches
 * (a permission level underneath, so Agent Controls shows the same thing). The decisions between them are
 * fixed: they are a person's, one by one or as the standing approval an Owner gave for a role.
 */
function useWhatRecruiterSends(): { flows: PlaybookFlow[]; notice: React.ReactNode; automatic: boolean } {
  const { companyId, role } = useCompany();
  const list = useQuery(api.recruiterAutomation.list, { companyId });
  const set = useMutation(api.recruiterAutomation.set);
  const { busy, error, run } = useRun();
  // Some role's hiring path is approved and on: what is said here about who decides has to say so.
  const mode = useQuery(api.hiringPath.company, { companyId });
  const automatic = mode?.hiring.on === true && mode.roles.some((row) => row.path !== "interview_review" && !row.paused);
  if (!list) return { flows: [], notice: null, automatic };
  const items = new Map(list.items.map((item) => [item.key as string, item]));
  const owner = role === "owner";

  const message = (key: string, title: string, when: string): WorkflowStep | null => {
    const item = items.get(key);
    if (!item) return null;
    const labelId = `auto-${item.key}`;
    return {
      id: item.key,
      kind: "message",
      title,
      when,
      summary: item.on ? "Sends by itself" : "Recruiter prepares it; you send it with one click",
      flag: item.on ? { label: "On", tone: "changed" } : { label: "Ask me first", tone: "info" },
      details: (
        <>
          <StepFact label="Runs when">{item.trigger}</StepFact>
          <StepFact label="Sends">{item.message}</StepFact>
          <StepFact label="Stops early when">{item.stops}</StepFact>
          {item.limitation ? <p className="text-xs text-warning-foreground">{item.limitation}</p> : null}
          <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
            <span id={labelId} className="sr-only">
              {item.title}
            </span>
            <label className="flex items-center gap-2 text-sm text-strong">
              <Switch labelledBy={labelId} checked={item.on} disabled={!owner || busy} onChange={(on) => void run(() => set({ companyId, key: item.key, on }))} />
              {item.on ? "Sends by itself" : "Ask me first"}
            </label>
            {!owner ? <span className="text-xs text-muted-foreground">Only the Owner changes this.</span> : null}
          </div>
        </>
      ),
    };
  };

  const line = (steps: (WorkflowStep | null)[]) => steps.filter((step): step is WorkflowStep => step !== null);
  const note = list.paused ? "Recruiter is paused, so nothing goes by itself whatever these say." : undefined;
  const flows: PlaybookFlow[] = [
    {
      id: "applying",
      label: "Someone applies",
      title: "When someone wants to work for you",
      note,
      steps: line([
        {
          id: "arrives",
          kind: "trigger",
          title: "They write or apply",
          when: "First",
          summary: "An application or a question about work arrives in the hiring inbox, or through your application form.",
          fixed: "Recruiter reads only hiring mail inside the boundary you set under Hiring inbox, and writes to applicants only about recruiting.",
        },
        message("inquiry_replies", "Reply to their question", "If they asked"),
        message("application_links", "Send the application link", "Then"),
        message("reminders", "Remind them to finish", "If they stop"),
        {
          id: "review",
          kind: "person",
          title: "You decide who moves forward",
          when: "Always",
          summary: automatic ? "On roles whose hiring path you approved, people who meet every requirement get your offer without an interview. Everyone else is your decision." : "Screening and interviews are your decision.",
          fixed: automatic ? "Anyone who doesn't clearly meet every requirement comes to you, and nobody is turned down automatically on that path. Pause or end it on the role, under Hiring path." : "Recruiter prepares the application, flags anything unclear and suggests next steps. Who is interviewed is always a person's decision; nothing about it is sent by itself.",
        },
      ]),
    },
    {
      id: "interviewing",
      label: "Interviews",
      title: "Once you pick someone",
      note,
      steps: line([
        { id: "picked", kind: "trigger", title: "You book the interview", when: "First", summary: "Who is interviewed is always your decision." },
        message("interview_reminders", "Remind them of it", "Before it"),
        message("routine_answers", "Answer routine questions", "Any time"),
        {
          id: "decision",
          kind: "person",
          title: "You make the offer or decline",
          when: "Always",
          summary: automatic ? "Yours, on every role whose hiring path you haven't approved." : "Always yours: Recruiter never sends a hiring decision by itself.",
          fixed: automatic ? "Pay is always yours to approve. On a role whose hiring path you approved, Recruiter sends exactly the offer you approved there and nothing else." : "Offers, pay and declines are approved and sent by a person. Recruiter can prepare the words; it never sends a hiring decision by itself.",
        },
      ]),
    },
  ];
  return { flows, notice: error ? <FormError message={error} /> : null, automatic };
}

/** The Owner's own answers, which with a role's approved details are all a drafted reply may say. */
function HiringFaq() {
  const { companyId, role } = useCompany();
  const playbook = useQuery(api.recruiter.playbook, { companyId });
  const update = useMutation(api.recruiter.updatePlaybook);
  const { busy, error, run } = useRun();
  const [text, setText] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const stored = playbook?.settings.hiringFaq ?? "";
  const changed = text !== null && text !== stored;
  const leave = useUnsavedWarning(role === "owner" && changed, undefined, "the hiring answers");
  if (!playbook) return <Skeleton className="h-40 rounded-2xl" />;
  const value = text ?? stored;
  return (
    <Panel>
      {leave}
      <Field label="Answers Recruiter may give applicants" hint="For example: whether you provide supplies, whether a car is needed, typical hours, how long hiring takes. Recruiter's drafted replies say nothing that isn't here or on the role.">
        <TextArea rows={8} value={value} disabled={role !== "owner"} onChange={(event) => (setText(event.target.value), setSaved(false))} placeholder={"Supplies: we provide all supplies and equipment.\nTransport: you need your own car.\nHours: most visits are weekdays between 8am and 4pm."} />
      </Field>
      {role === "owner" ? (
        <div className="mt-3 flex items-center gap-2">
          <Button size="sm" variant="primary" loading={busy} disabled={!changed} onClick={() => void run(async () => (await update({ companyId, settings: { hiringFaq: value } }), setText(null), setSaved(true)))}>
            Save
          </Button>
          <span className="text-xs text-muted-foreground" role="status" aria-live="polite">
            {busy ? "Saving…" : changed ? "You have unsaved changes." : saved ? "Saved." : ""}
          </span>
        </div>
      ) : null}
      <FormError message={error} />
    </Panel>
  );
}

/** The services Recruiter relies on, in plain words, out of the way. */
function Services() {
  const { companyId } = useCompany();
  const overview = useQuery(api.recruiter.overview, { companyId });
  if (!overview) return null;
  const rows = [
    { label: "Application links for applicants", on: overview.connections.applicantLinks, words: overview.connections.applicantLinks ? "Ready" : "Not set up yet" },
    { label: "Sending email", on: overview.connections.email !== null, words: overview.inbox.some((row) => row.sendsApplicantEmail) ? "From your connected inbox" : overview.connections.email ? "From a Selestial address under your company's name" : "Not set up yet" },
    { label: "Texting applicants who agreed", on: overview.connections.texting !== null, words: overview.connections.texting ? "Ready" : "Not set up yet" },
    { label: "Calendar for interview times", on: overview.connections.calendar !== null, words: overview.connections.calendar ? "Connected" : "Not connected: interview times are the ones you add" },
    { label: "Electronic signatures", on: overview.connections.signing !== null, words: overview.connections.signing ? "Connected" : "Not connected: a person records each signed agreement" },
    { label: "Reading emails", on: true, words: overview.connections.reader === "rules" ? "Job-board notices by Selestial's rules; AI reading isn't switched on" : "Job-board notices by rules first, other emails by AI (1 credit each)" },
  ];
  return (
    <details className="rounded-2xl border border-border bg-card p-4">
      <summary className="cursor-pointer text-sm font-medium text-strong">Services Recruiter uses</summary>
      <ul className="mt-3 grid gap-1.5 text-sm">
        {rows.map((row) => (
          <li key={row.label} className="flex flex-wrap items-center gap-2">
            <span aria-hidden className={cn("size-1.5 rounded-full", row.on ? "bg-success" : "bg-warning")} />
            <span className="text-strong">{row.label}:</span> <span className="text-muted-foreground">{row.words}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}
