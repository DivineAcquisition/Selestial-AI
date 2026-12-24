"use client";

/**
 * Recruiter's guided setup (convex/recruiterOnboarding.ts, docs/recruiter/13-purchase-onboarding.md).
 *
 * Four short stages, then Recruiter is live: the company, the next hire, the hiring inbox, and a review with
 * one action, "Publish application & start Recruiter". It is guided by default and needs no AI credits; the
 * chat in Recruiter's setup workspace stays optional. While the Owner answers, the application, the workforce
 * agreement and the hiring messages are prepared on the server: closing the tab loses nothing, and every
 * answer is saved where it belongs, so a refresh, a Google sign-in or another device resumes in place.
 *
 * Everything shown comes from the server's state; nothing here decides what is paid for or ready.
 */
import { Briefcase, Buildings, Check, CheckCircle, Copy, EnvelopeSimple, FileText, Info, Link as LinkIcon, Lock, WarningCircle } from "@phosphor-icons/react";
import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { ConfirmInbox } from "@/components/app/integrations/confirm-inbox";
import { TimeZonePicker, zoneHint } from "@/components/app/setup/time-zone";
import { Button } from "@/components/ui/button";
import { Checkbox, SegmentedControl, Select } from "@/components/ui/selection";
import { detectedTimeZone } from "@/lib/app/timezones";

import { api } from "../../../../convex/_generated/api";
import { AgentPlan, AgentStrip, AgentWorkspace, LiveBurst, SetupStepper, StagePanel } from "./agent-workspace";
import { copiedLabel, useCopy } from "@/lib/app/clipboard";

export type OnboardingState = NonNullable<ReturnType<typeof useQuery<typeof api.recruiterOnboarding.state>>>;
type Live = Extract<OnboardingState, { exists: true }>;
type Details = NonNullable<Live["details"]>;

const STAGES = [
  { key: "company", label: "Your company", icon: Buildings },
  { key: "role", label: "Your next hire", icon: Briefcase },
  { key: "inbox", label: "Hiring inbox", icon: EnvelopeSimple },
  { key: "review", label: "Review & publish", icon: CheckCircle },
] as const;
type StageKey = (typeof STAGES)[number]["key"];

const card = "rounded-2xl border border-[#e7e3f5] bg-white p-5 sm:p-7 shadow-[0_24px_60px_-48px_rgba(81,38,199,0.5)]";

/** The guided setup, for the Owner. */
export function GuidedSetup({ state }: { state: Live }) {
  const { companyId } = useCompany();
  const goTo = useMutation(api.recruiterOnboarding.goTo);
  const moving = useRun();
  const details = state.details;
  // Google sends the Owner back to the inbox step; show it whatever stage the record was on.
  const [returned] = useState(() => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search)));
  const stage: StageKey = returned?.get("stage") === "inbox" && state.milestones.roleAt ? "inbox" : state.stage;
  const reached = state.milestones.inboxAt ? 3 : state.milestones.roleAt ? 2 : state.milestones.companyAt ? 1 : 0;
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => heading.current?.focus(), [stage]);
  if (!details) return null;
  return (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem] lg:items-start">
      <div className="grid min-w-0 gap-5">
        <SetupStepper steps={STAGES} current={stage} reached={reached} onPick={(key) => void moving.run(() => goTo({ companyId, stage: key as StageKey }))} />
        <FormError message={moving.error} />
        <div className="lg:hidden">
          <AgentStrip state={state} />
        </div>
        <StagePanel stage={stage}>
          {stage === "company" ? <CompanyStage details={details} revision={state.revision} heading={heading} /> : null}
          {stage === "role" ? <RoleStage details={details} revision={state.revision} heading={heading} /> : null}
          {stage === "inbox" ? <InboxStage state={state} details={details} heading={heading} returned={returned} /> : null}
          {stage === "review" ? <ReviewStage state={state} details={details} heading={heading} /> : null}
        </StagePanel>
      </div>
      <aside className="hidden lg:sticky lg:top-6 lg:block">
        <AgentWorkspace state={state} />
      </aside>
    </div>
  );
}

function StageHeader({ heading, title, lead }: { heading: React.RefObject<HTMLHeadingElement | null>; title: string; lead: string }) {
  return (
    <div className="grid gap-1.5">
      <h2 ref={heading} tabIndex={-1} className="font-heading text-2xl tracking-tight text-strong outline-none">
        {title}
      </h2>
      <p className="text-[15px] leading-relaxed text-muted-foreground">{lead}</p>
    </div>
  );
}

// ── Stage A ─────────────────────────────────────────────────────────────────────────────────────

function CompanyStage({ details, revision, heading }: { details: Details; revision: number; heading: React.RefObject<HTMLHeadingElement | null> }) {
  const { companyId } = useCompany();
  const save = useMutation(api.recruiterOnboarding.saveCompany);
  const { busy, error, run } = useRun();
  const c = details.company;
  const [name, setName] = useState(c.name);
  const [city, setCity] = useState(c.city ?? "");
  const [region, setRegion] = useState(c.state ?? "");
  const [email, setEmail] = useState(c.contactEmail ?? "");
  const [phone, setPhone] = useState(c.contactPhone ?? "");
  const [timezone, setTimezone] = useState(c.timezone || detectedTimeZone() || "America/Chicago");
  return (
    <form
      className={`${card} grid gap-5`}
      onSubmit={(event) => {
        event.preventDefault();
        void run(() => save({ companyId, revision, name, timezone, city, state: region, contactEmail: email, contactPhone: phone }));
      }}
    >
      <StageHeader heading={heading} title="Your company" lead="What applicants see on your application. Nothing here sets prices, bookings or finances." />
      <Field label="Company name" required>
        <TextInput value={name} onChange={(e) => setName(e.target.value)} maxLength={120} autoComplete="organization" />
      </Field>
      <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
        <Field label="City" hint="Where you hire.">
          <TextInput value={city} onChange={(e) => setCity(e.target.value)} maxLength={120} autoComplete="address-level2" />
        </Field>
        <Field label="State" hint="Two letters, like TX.">
          <TextInput value={region} onChange={(e) => setRegion(e.target.value.toUpperCase().slice(0, 2))} maxLength={2} autoComplete="address-level1" />
        </Field>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Hiring contact email" hint="Optional.">
          <TextInput type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
        </Field>
        <Field label="Phone" hint="Optional.">
          <TextInput type="tel" value={phone} onChange={(e) => setPhone(e.target.value)} autoComplete="tel" />
        </Field>
      </div>
      <Field label="Time zone" hint={zoneHint(timezone)}>
        <TimeZonePicker value={timezone} onChange={setTimezone} />
      </Field>
      <FormError message={error} />
      <div className="flex justify-end">
        <Button type="submit" variant="default" size="lg" loading={busy}>
          Continue
        </Button>
      </div>
    </form>
  );
}

// ── Stage B ─────────────────────────────────────────────────────────────────────────────────────

const KINDS = [
  { id: "House Cleaner", label: "House cleaner" },
  { id: "Commercial Cleaner", label: "Commercial cleaner" },
  { id: "Turnover Cleaner", label: "Rental turnovers" },
  { id: "", label: "Something else" },
] as const;

const PAY_FREQUENCY_OPTIONS = [
  { value: "weekly", label: "Weekly" },
  { value: "biweekly", label: "Every two weeks" },
  { value: "semimonthly", label: "Twice a month" },
  { value: "monthly", label: "Monthly" },
] as const;
type PayFrequency = (typeof PAY_FREQUENCY_OPTIONS)[number]["value"];
const isPayFrequency = (value: string): value is PayFrequency => PAY_FREQUENCY_OPTIONS.some((option) => option.value === value);
const STATE_OPTIONS = "AL AK AZ AR CA CO CT DE DC FL GA HI ID IL IN IA KS KY LA ME MD MA MI MN MS MO MT NE NV NH NJ NM NY NC ND OH OK OR PA RI SC SD TN TX UT VT VA WA WV WI WY".split(" ").map((code) => ({ value: code, label: code }));

function RoleStage({ details, revision, heading }: { details: Details; revision: number; heading: React.RefObject<HTMLHeadingElement | null> }) {
  const { companyId } = useCompany();
  const save = useMutation(api.recruiterOnboarding.saveRole);
  const { busy, error, run } = useRun();
  const role = details.role;
  const locked = role !== null && role.status !== "draft";
  const [title, setTitle] = useState(role?.title ?? "House Cleaner");
  const [engagement, setEngagement] = useState<"contractor" | "employee" | "">(role?.engagement ?? "");
  const [openings, setOpenings] = useState(String(role?.openings ?? 1));
  const [location, setLocation] = useState(role?.location || [details.company.city, details.company.state].filter(Boolean).join(", "));
  const [availability, setAvailability] = useState(role?.requiredAvailability ?? "");
  const [responsibilities, setResponsibilities] = useState(role?.responsibilities ?? "");
  const [equipment, setEquipment] = useState(role?.equipment ?? "");
  const [rate, setRate] = useState(role?.pay ? (role.pay.kind === "share" ? String(role.pay.shareBps / 100) : String(role.pay.hourlyCents / 100)) : "");
  const [payWords, setPayWords] = useState(details.answers.payWords ?? "");
  // A schedule from the list only. An older answer in someone's own words isn't preselected as a choice.
  const savedFrequency = details.answers.payFrequency ?? "";
  const [payFrequency, setPayFrequency] = useState<PayFrequency | "">(isPayFrequency(savedFrequency) ? savedFrequency : "");
  const [governingState, setGoverningState] = useState(details.answers.governingState ?? "");
  const [payLater, setPayLater] = useState(details.answers.later.includes("Pay"));

  if (locked && role) {
    return (
      <div className={`${card} grid gap-4`}>
        <StageHeader heading={heading} title="Your next hire" lead={`"${role.title}" is already ${role.status === "open" ? "open for applicants" : role.status}. Setup keeps it as it is.`} />
        <p className="text-sm text-muted-foreground">Change it in Recruiter whenever you like; nothing here republishes it.</p>
        <FormError message={error} />
        <div className="flex justify-end">
          <Button variant="default" size="lg" loading={busy} onClick={() => void run(() => save({ companyId, revision, keep: true }))}>
            Continue with this role
          </Button>
        </div>
      </div>
    );
  }
  const amount = Number(rate);
  const pay = !payLater && engagement && rate && Number.isFinite(amount) && amount > 0 ? (engagement === "contractor" ? { kind: "share" as const, shareBps: Math.round(amount * 100) } : { kind: "hourly" as const, hourlyCents: Math.round(amount * 100) }) : undefined;
  return (
    <form
      className={`${card} grid gap-5`}
      onSubmit={(event) => {
        event.preventDefault();
        void run(() =>
          save({
            companyId,
            revision,
            title,
            engagement: engagement || undefined,
            openings: Number(openings) || 1,
            location,
            requiredAvailability: availability,
            responsibilities,
            equipment,
            pay,
            payWords: payLater ? "" : payWords,
            payFrequency: payLater ? "" : payFrequency,
            governingState,
            later: payLater ? ["Pay"] : [],
          }),
        );
      }}
    >
      <StageHeader heading={heading} title="Your next hire" lead="Tell us who you need. Anything you don't know yet can wait: nothing is filled in for you, and it stays a draft until you publish." />
      <fieldset className="grid gap-2">
        <legend className="pb-1.5 text-sm font-medium text-strong">Role</legend>
        <div className="flex flex-wrap gap-2">
          {KINDS.map((kind) => (
            <button key={kind.label} type="button" aria-pressed={title === kind.id && kind.id !== ""} onClick={() => setTitle(kind.id)} className={`rounded-full border px-3.5 py-1.5 text-sm transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6838ef] ${title === kind.id && kind.id !== "" ? "border-[#6838ef]/50 bg-[#eee8ff] text-[#3b1d97]" : "border-[#e7e3f5] bg-white text-strong hover:border-[#6838ef]/30"}`}>
              {kind.label}
            </button>
          ))}
        </div>
      </fieldset>
      <Field label="Role title" required>
        <TextInput value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} />
      </Field>
      <SegmentedControl
        label="How you'll work together (required)"
        value={engagement}
        onChange={(value) => setEngagement(value)}
        options={[
          { id: "contractor", label: "Independent contractor", hint: "Chooses jobs, paid per job" },
          { id: "employee", label: "Employee", hint: "On your payroll" },
        ]}
      />
      <div className="grid gap-4 sm:grid-cols-[8rem_1fr]">
        <Field label="Openings" required>
          <TextInput type="number" min={1} max={500} inputMode="numeric" value={openings} onChange={(e) => setOpenings(e.target.value)} />
        </Field>
        <Field label="Where the work is" required hint="A city or service area.">
          <TextInput value={location} onChange={(e) => setLocation(e.target.value)} maxLength={200} />
        </Field>
      </div>
      <Field label="Availability you need" required hint="For example: weekdays 8am to 4pm, some Saturdays.">
        <TextInput value={availability} onChange={(e) => setAvailability(e.target.value)} maxLength={1000} />
      </Field>
      <Field label="What they'll do" required>
        <TextArea value={responsibilities} onChange={(e) => setResponsibilities(e.target.value)} maxLength={4000} placeholder="Clean clients' homes following each visit's checklist, and leave every home ready for the client." />
      </Field>
      <Field label="Equipment or transport" hint="Optional. For example: brings own supplies, needs a car.">
        <TextInput value={equipment} onChange={(e) => setEquipment(e.target.value)} maxLength={1000} />
      </Field>
      <fieldset className="grid gap-3 rounded-xl border border-[#e7e3f5] bg-[#fbfaff] p-4">
        <legend className="px-1 text-sm font-medium text-strong">Pay</legend>
        <label className="flex items-center gap-2 text-sm text-strong">
          <Checkbox checked={payLater} onCheckedChange={setPayLater} />
          I&apos;ll decide pay later
        </label>
        {payLater ? (
          <p className="text-sm text-muted-foreground">Applicants can still apply. No offer goes out until you set and approve pay, and the agreement draft leaves it for you.</p>
        ) : (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={engagement === "employee" ? "Hourly rate ($)" : "Share of each job (%)"} hint={engagement ? "Only what you set is used." : "Choose contractor or employee first."}>
              <TextInput type="number" step="0.01" min={0} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} disabled={!engagement} />
            </Field>
            <Field label="How often pay is issued" hint={savedFrequency && !isPayFrequency(savedFrequency) ? `You wrote "${savedFrequency}". Choose a schedule, or write it in the document yourself.` : "Optional. Anything else, you write in the document yourself."}>
              <Select value={payFrequency} onValueChange={(value) => setPayFrequency(value ?? "")} options={PAY_FREQUENCY_OPTIONS} placeholder="Decide later" emptyLabel="Decide later" />
            </Field>
            <Field label="Notes about pay, for you" hint="Optional. Kept as your note: it isn't copied into the agreement or offer letter." className="sm:col-span-2">
              <TextInput value={payWords} onChange={(e) => setPayWords(e.target.value)} maxLength={300} />
            </Field>
          </div>
        )}
      </fieldset>
      <Field label="Which state's law governs the agreement" hint="Usually the state where the work is done. Not taken from your business address: choose it, or decide later.">
        <Select value={governingState} onValueChange={(value) => setGoverningState(value ?? "")} options={STATE_OPTIONS} placeholder="Decide later" emptyLabel="Decide later" searchable="auto" />
      </Field>
      <FormError message={error} />
      <div className="flex justify-end">
        <Button type="submit" variant="default" size="lg" loading={busy}>
          Continue
        </Button>
      </div>
    </form>
  );
}

// ── Stage C ─────────────────────────────────────────────────────────────────────────────────────

const RETURN_WORDS: Record<string, string> = {
  denied: "Google wasn't given permission, so nothing was connected. You can try again, or connect later.",
  permissions: "Google didn't grant permission to read the inbox, so nothing was connected. Try again and leave every box ticked on Google's screen.",
  failed: "The connection didn't finish, so nothing was connected. You can try again, or connect later.",
  expired: "That took too long, so nothing was connected. Please start again.",
};

function InboxStage({ state, details, heading, returned }: { state: Live; details: Details; heading: React.RefObject<HTMLHeadingElement | null>; returned: URLSearchParams | null }) {
  const { companyId } = useCompany();
  const connect = useMutation(api.recruiterMailbox.startGmailConnect);
  const choose = useMutation(api.recruiterOnboarding.chooseInbox);
  const { busy, error, run } = useRun();
  const inbox = state.checklist.inbox;
  // Selestial business email: shown only when it really works (sending and replies), never as a promise.
  const hiringEmail = useQuery(api.managedEmail.card, { companyId });
  const outcome = returned?.get("mailbox") ?? null;
  const pending = outcome === "confirm" ? returned?.get("pending") : null;
  const problem = outcome && outcome !== "confirm" ? (RETURN_WORDS[returned?.get("reason") ?? ""] ?? RETURN_WORDS[outcome] ?? RETURN_WORDS.failed) : null;
  const start = () =>
    void run(async () => {
      const { url } = await connect({ companyId, returnTo: window.location.origin, page: "onboarding" });
      window.location.assign(url);
    });
  return (
    <div className={`${card} grid gap-5`}>
      <StageHeader heading={heading} title="Your hiring inbox" lead="Connect the inbox where applicants already contact you. Recruiter can organize recruiting emails and help applicants move to your application." />
      <div className="flex gap-3 rounded-xl border border-[#e7e3f5] bg-[#fbfaff] p-4 text-sm text-muted-foreground">
        <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-[#6838ef]" />
        <p>Signing in to Selestial with Google doesn&apos;t connect your inbox. Connecting is a separate step: Google asks you to let Selestial read recruiting email and send replies from that address. Works with Gmail and Google Workspace. You can disconnect at any time.</p>
      </div>
      {hiringEmail ? (
        <div className="grid gap-1 rounded-xl border border-[#6838ef]/30 bg-[#eee8ff]/60 p-4 text-sm">
          <p className="font-medium text-strong">You don&apos;t need Gmail to email applicants</p>
          <p className="text-muted-foreground">
            Recruiter emails applicants as <span className="font-medium text-strong">{hiringEmail.fromName}</span> <span className="break-all">&lt;{hiringEmail.address}&gt;</span>, and their replies come to your Selestial Inbox. Connect Gmail only if you want Recruiter to find recruiting emails already in your inbox. Using Selestial email doesn&apos;t give Selestial access to your Gmail.
          </p>
        </div>
      ) : null}
      {pending ? <ConfirmInbox token={pending} /> : null}
      {problem ? (
        <p role="alert" className="flex gap-2 rounded-lg border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-strong">
          <WarningCircle aria-hidden className="mt-0.5 size-4 shrink-0" />
          {problem}
        </p>
      ) : null}
      <dl className="grid gap-1 rounded-xl border border-[#e7e3f5] p-4 text-sm">
        <dt className="text-muted-foreground">Status</dt>
        <dd className="font-medium text-strong" role="status" aria-live="polite">
          {inbox.connected ? `Connected: ${inbox.address}` : inbox.attention ? `Needs reconnecting: ${inbox.address}` : "Not connected"}
        </dd>
      </dl>
      <p className="text-sm text-muted-foreground">Your application link works with or without an inbox. You can connect it any time from Recruiter.</p>
      <FormError message={error} />
      <div className="flex flex-wrap justify-end gap-3">
        {inbox.connected ? (
          <Button variant="default" size="lg" loading={busy} onClick={() => void run(() => choose({ companyId, choice: "connect" }))}>
            Continue
          </Button>
        ) : (
          <>
            <Button variant="outline" size="lg" disabled={busy} onClick={() => void run(() => choose({ companyId, choice: "later" }))}>
              I&apos;ll connect this later
            </Button>
            <Button variant="default" size="lg" loading={busy} onClick={start}>
              <EnvelopeSimple aria-hidden />
              {inbox.attention ? "Reconnect Gmail" : "Connect Gmail"}
            </Button>
          </>
        )}
      </div>
      <p className="sr-only">{details.inbox.choice ?? ""}</p>
    </div>
  );
}

// ── Stage D ─────────────────────────────────────────────────────────────────────────────────────

function ReviewStage({ state, details, heading }: { state: Live; details: Details; heading: React.RefObject<HTMLHeadingElement | null> }) {
  const { companyId } = useCompany();
  const publish = useMutation(api.recruiterOnboarding.publish);
  const { busy, error, run } = useRun();
  const [confirmed, setConfirmed] = useState(false);
  const role = details.role;
  const agreement = state.checklist.agreement;
  return (
    <div className="grid gap-5">
      <div className={`${card} grid gap-5`}>
        <StageHeader heading={heading} title="Review and publish" lead="Everything Recruiter prepared, from your answers. Publishing opens your application. Nothing is sent to anyone, and no agreement is approved or signed." />
        <Section title="Role" action={{ label: "Change", stage: "role" }}>
          {role ? (
            <p className="text-sm text-strong">
              {role.title} · {role.engagement === "employee" ? "Employee" : role.engagement === "contractor" ? "Independent contractor" : "Employee or contractor: undecided"} · {role.openings} opening{role.openings === 1 ? "" : "s"} · {role.location}
              <span className="block text-muted-foreground">{role.payWords ?? details.answers.payWords ?? "Pay: you'll decide later"}</span>
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">Not described yet.</p>
          )}
        </Section>
        <HandleField details={details} />
        <Section title="Application preview">
          {details.application ? (
            <ApplicationPreview application={details.application} />
          ) : (
            <p className="text-sm text-muted-foreground">Being prepared…</p>
          )}
        </Section>
        <Section title={agreement?.title ?? "Workforce agreement"}>
          {agreement ? (
            <div className="grid gap-1.5 text-sm">
              <p className="text-strong">{agreement.words}. Free: no credits were used.</p>
              {agreement.decisions.length ? <p className="text-muted-foreground">Needs your decision: {agreement.decisions.join(", ")}.</p> : null}
              {agreement.perHire.length ? <p className="text-muted-foreground">Filled in for each person you hire: {agreement.perHire.join(", ")}.</p> : null}
              <Link className="font-medium text-brand-300 underline-offset-4 hover:underline" href={`/app/agreements/${agreement.agreementId}`}>
                Review draft
              </Link>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Being prepared…</p>
          )}
        </Section>
        <Section title="Hiring messages">
          {details.messages.length ? (
            <ul className="grid gap-2">
              {details.messages.map((message) => (
                <li key={message.key}>
                  <details className="rounded-lg border border-[#e7e3f5] px-3 py-2 text-sm">
                    <summary className="cursor-pointer font-medium text-strong">{message.title}</summary>
                    <p className="mt-2 text-xs text-muted-foreground">{message.trigger}. {message.timing}</p>
                    <p className="mt-2 font-medium text-strong">{message.subject}</p>
                    <p className="mt-1 whitespace-pre-line text-muted-foreground">{message.body}</p>
                  </details>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">Being prepared…</p>
          )}
        </Section>
        <Section title="Gmail" action={{ label: state.checklist.inbox.connected ? "Change" : "Connect", stage: "inbox" }}>
          <p className="text-sm text-strong">{state.checklist.inbox.connected ? `Connected: ${state.checklist.inbox.address}` : "Not connected. The application link works without it."}</p>
        </Section>
        <Section title="What Recruiter may do on its own">
          <p className="text-sm text-strong">{details.autonomy?.words ?? "Recruiter asks you first for every message"}. Offers and declines always need you.</p>
        </Section>
      </div>
      <div className={`${card} grid gap-4`}>
        {details.blockers.length ? (
          <div role="status" className="grid gap-1 text-sm">
            <p className="font-medium text-strong">Before you publish:</p>
            <ul className="list-disc pl-5 text-muted-foreground">
              {details.blockers.map((blocker) => (
                <li key={blocker}>{blocker}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <label className="flex items-start gap-2.5 text-sm text-strong">
          <Checkbox checked={confirmed} onCheckedChange={setConfirmed} className="mt-0.5" />
          I&apos;ve reviewed the role and the application, and I want to open the application to applicants.
        </label>
        <FormError message={error} />
        <div className="flex justify-end">
          <Button variant="primary" size="xl" className="w-full sm:w-auto" loading={busy} disabled={!confirmed || !details.canPublish} onClick={() => void run(() => publish({ companyId, confirm: true, revision: state.revision }))}>
            <span className="sm:hidden">Publish &amp; start Recruiter</span>
            <span className="hidden sm:inline">Publish application &amp; start Recruiter</span>
          </Button>
        </div>
      </div>
    </div>
  );
}

function Section({ title, action, children }: { title: string; action?: { label: string; stage: StageKey }; children: React.ReactNode }) {
  const { companyId } = useCompany();
  const goTo = useMutation(api.recruiterOnboarding.goTo);
  const moving = useRun();
  return (
    <section className="grid gap-2 border-t border-[#efedf7] pt-4 first:border-t-0 first:pt-0">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold text-strong">{title}</h3>
        {action ? (
          <button type="button" className="text-sm font-medium text-brand-300 underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-[#6838ef]" disabled={moving.busy} onClick={() => void moving.run(() => goTo({ companyId, stage: action.stage }))}>
            {action.label}
          </button>
        ) : null}
      </div>
      <FormError message={moving.error} />
      {children}
    </section>
  );
}

function HandleField({ details }: { details: Details }) {
  const { companyId } = useCompany();
  const set = useMutation(api.recruiterOnboarding.setHandle);
  const { busy, error, run } = useRun();
  const [value, setValue] = useState(details.handle.current ?? details.handle.suggestion ?? "");
  const check = useQuery(api.recruiterOnboarding.handleAvailable, value.length >= 3 ? { companyId, handle: value } : "skip");
  const saved = details.handle.current !== null && details.handle.current === value;
  return (
    <Section title="Application address">
      <div className="grid gap-2">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <Field label="Your address" hint={saved ? "Saved. Applicants use this link." : check && !check.ok ? check.why : "Lower-case letters, numbers and dashes. Also used by booking pages if you add them later."} className="flex-1">
            <TextInput value={value} onChange={(e) => setValue(e.target.value.toLowerCase())} maxLength={40} spellCheck={false} />
          </Field>
          {saved ? (
            <span className="inline-flex h-10 items-center gap-1.5 text-sm font-medium text-[#3b1d97]">
              <Check aria-hidden /> Saved
            </span>
          ) : (
            <Button variant="outline" loading={busy} disabled={!check?.ok} onClick={() => void run(() => set({ companyId, handle: value }))}>
              Use this address
            </Button>
          )}
        </div>
        <FormError message={error} />
      </div>
    </Section>
  );
}

function ApplicationPreview({ application }: { application: NonNullable<Details["application"]> }) {
  return (
    <div className="grid gap-3 rounded-xl border border-[#e7e3f5] bg-[#f8f9fc] p-4">
      <div>
        <p className="font-medium text-strong">{application.title}</p>
        <p className="text-xs text-muted-foreground">{application.intro}</p>
      </div>
      {application.sections.map((section) => (
        <div key={section.id} className="grid gap-1">
          <p className="text-xs font-semibold text-brand-300">{section.title}</p>
          <ul className="grid gap-0.5 text-sm text-strong">
            {section.fields.map((field) => (
              <li key={field.key}>
                {field.label}
                {field.required ? "" : <span className="text-muted-foreground"> (optional)</span>}
              </li>
            ))}
          </ul>
        </div>
      ))}
      <p className="text-xs text-muted-foreground">
        <Lock aria-hidden className="mr-1 inline size-3.5" />
        Text messages are asked for separately, and only with the applicant&apos;s permission.
      </p>
    </div>
  );
}

// ── Preparation status ──────────────────────────────────────────────────────────────────────────


/** What is being prepared in the background, as Recruiter's plan, with a retry for anything that stopped. */
export function Preparing({ state }: { state: Live }) {
  if (state.tasks.every((task) => task.state === "not_started")) return null;
  return <AgentPlan state={state} />;
}

// ── Completion and the persistent checklist ─────────────────────────────────────────────────────

/** The checklist on the completion screen and on Recruiter's home, from the real records. */
export function RecruiterChecklist({ state, compact = false }: { state: Live; compact?: boolean }) {
  const { checklist } = state;
  const { state: copyState, copy } = useCopy();
  const rows = useMemo(
    () => [
      {
        key: "application",
        done: checklist.application.live,
        title: checklist.application.live ? "Application live" : checklist.application.words,
        detail: checklist.application.url ?? "Publish it to get your link.",
        action: checklist.application.url ? { label: copiedLabel(copyState, "Copy link"), copy: checklist.application.url } : { label: "Finish setup", href: "/app/recruiter-start" },
        icon: LinkIcon,
      },
      {
        key: "agreement",
        done: Boolean(checklist.agreement),
        title: checklist.agreement ? "Agreement prepared" : "Agreement not prepared yet",
        detail: checklist.agreement ? `${checklist.agreement.words}. Nothing is signed or sent until you choose.` : "Prepared from your role.",
        action: checklist.agreement ? { label: "Review draft", href: `/app/agreements/${checklist.agreement.agreementId}` } : null,
        icon: FileText,
      },
      {
        key: "messages",
        done: checklist.messages.ready,
        title: checklist.messages.ready ? "Hiring messages prepared" : "Hiring messages not prepared yet",
        detail: checklist.messages.ready ? "Invitation, reminder and interview invite. Recruiter asks you before sending unless you chose otherwise." : checklist.messages.words,
        action: { label: "Preview", href: "/app/agents/recruiter/hiring-setup" },
        icon: EnvelopeSimple,
      },
      {
        key: "inbox",
        done: checklist.inbox.connected,
        title: checklist.inbox.connected ? "Gmail connected" : checklist.inbox.attention ? "Gmail needs reconnecting" : "Gmail not connected",
        detail: checklist.inbox.connected ? (checklist.inbox.address ?? "") : "Collect applicants who contact you by email.",
        action: checklist.inbox.connected || !state.owner ? null : { label: "Connect inbox", href: "/app/agents/recruiter/hiring-setup#inbox" },
        icon: EnvelopeSimple,
      },
      {
        key: "decisions",
        done: checklist.decisions.length === 0,
        title: checklist.decisions.length ? "Remaining decisions" : "No decisions waiting",
        detail: checklist.decisions.length ? checklist.decisions.join(" ") : "Everything setup asked is answered.",
        action: checklist.decisions.length && state.owner ? { label: "Finish setup", href: "/app/agents/recruiter/hiring-setup" } : null,
        icon: CheckCircle,
      },
    ],
    [checklist, copyState, state.owner],
  );
  return (
    <ul className={`grid ${compact ? "gap-2" : "gap-3"}`}>
      {rows.map((row) => {
        const Icon = row.icon;
        return (
          <li key={row.key} className="flex items-start gap-3 rounded-xl border border-[#e7e3f5] bg-white p-3 sm:p-4">
            <span aria-hidden className={`grid size-8 shrink-0 place-items-center rounded-full ${row.done ? "bg-[#eee8ff] text-[#6838ef]" : "bg-[#f3f1fa] text-[#8a84a3]"}`}>
              {row.done ? <Check weight="bold" className="size-4" /> : <Icon className="size-4" />}
            </span>
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium text-strong">
                {row.title}
                <span className="sr-only">{row.done ? " (done)" : " (to do)"}</span>
              </p>
              <p className="break-words text-xs text-muted-foreground">{row.detail}</p>
            </div>
            {row.action ? (
              "copy" in row.action && row.action.copy ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    void copy(row.action && "copy" in row.action ? (row.action.copy ?? "") : "");
                  }}
                >
                  <Copy aria-hidden />
                  {row.action.label}
                </Button>
              ) : "href" in row.action && row.action.href ? (
                <Button variant="outline" size="sm" render={<Link href={row.action.href} />}>
                  {row.action.label}
                </Button>
              ) : null
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export function Completed({ state }: { state: Live }) {
  const url = state.checklist.application.url;
  const live = state.checklist.application.live && Boolean(url);
  const agreement = state.checklist.agreement;
  const docLabel = agreement?.title.startsWith("Employee Offer Letter") ? "offer letter" : "agreement";
  const formId = state.checklist.application.formId;
  const { state: copyState, copied, copy } = useCopy();
  return (
    <div className="grid gap-6">
      <div className={`${card} relative grid gap-5 overflow-hidden`}>
        <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-40 bg-[radial-gradient(90%_100%_at_50%_0%,#eee8ff_0%,rgba(238,232,255,0)_75%)]" />
        <div className="relative grid justify-items-center gap-3 text-center">
          {live ? <LiveBurst /> : null}
          {/* "Live" only when the address really opens the published application (checked on the server). */}
          <h2 className="font-heading text-2xl tracking-tight text-strong sm:text-3xl">{live ? "Your application is live" : "Recruiter is set up"}</h2>
          <p className="max-w-md text-[15px] text-muted-foreground">{live ? "Share your application link to start collecting applicants. Recruiter keeps track of every applicant and tells you when something needs you." : "Your application isn't open to the public yet. Finish publishing it in Recruiter to get a link to share."}</p>
        </div>
        {live && url ? (
          <div className="relative grid gap-3 rounded-xl border border-[#d9d2f3] bg-[#f8f9fc] p-3">
            <div className="flex min-w-0 items-center gap-2">
              <LinkIcon aria-hidden className="size-5 shrink-0 text-[#6838ef]" />
              <p className="min-w-0 flex-1 truncate font-mono text-sm text-strong">{url.replace(/^https?:\/\//, "")}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="default" size="sm" onClick={() => void copy(url)}>
                <Copy aria-hidden />
                {copyState === "failed" ? "Couldn’t copy" : copied ? "Link copied" : "Copy link"}
              </Button>
              <Button variant="outline" size="sm" render={<a href={url} target="_blank" rel="noopener noreferrer" />}>
                Open application
              </Button>
            </div>
            <span aria-live="polite" className="sr-only">{copied ? "Application link copied." : copyState === "failed" ? "The link couldn’t be copied. Select it and copy it yourself." : ""}</span>
          </div>
        ) : null}
        <div className="relative flex flex-wrap gap-2">
          {agreement ? (
            <Button variant="outline" size="sm" render={<Link href={`/app/agreements/${agreement.agreementId}`} />}>
              <FileText aria-hidden />
              Review {docLabel}
            </Button>
          ) : null}
          {formId ? (
            <Button variant="outline" size="sm" render={<Link href={`/app/agents/recruiter/forms/${formId}`} />}>
              Edit screening questions
            </Button>
          ) : null}
        </div>
        <div className="relative">
          <Preparing state={state} />
        </div>
      </div>
      <SetupEmailStatus />
      <RecruiterChecklist state={state} />
      <div className="flex flex-wrap justify-end gap-3">
        <Button variant="default" size="lg" render={<Link href="/app/agents/recruiter" />}>
          Open Recruiter
        </Button>
      </div>
    </div>
  );
}

/**
 * What happened to the setup email, from its own record: "Sent" means the email service accepted it, and only
 * "Delivered" means it arrived. The Owner can have it sent again to themselves, a few times, spaced out.
 */
function SetupEmailStatus() {
  const { companyId } = useCompany();
  const status = useQuery(api.recruiterOnboarding.emailStatus, { companyId });
  const resend = useMutation(api.recruiterOnboarding.resendEmail);
  const { busy, error, run } = useRun();
  const [asked, setAsked] = useState(false);
  if (!status) return null;
  const latest = status.emails.at(-1);
  return (
    <section aria-labelledby="setup-email" className={`${card} grid gap-3`}>
      <div className="flex items-center gap-2">
        <EnvelopeSimple aria-hidden className="size-5 text-[#6838ef]" />
        <h3 id="setup-email" className="text-base font-semibold text-strong">Setup email</h3>
      </div>
      {latest ? (
        <ul className="grid gap-1.5 text-sm">
          {status.emails.map((email, index) => (
            <li key={index} className="flex flex-wrap items-baseline justify-between gap-2">
              <span className="text-strong">{email.kind === "document" ? "Document ready" : email.kind === "resend" ? "Sent again" : "Your recap"} to {email.to}</span>
              <span role="status" className={email.status === "failed" || email.status === "not_sent" ? "text-destructive-foreground" : "text-muted-foreground"}>{email.words}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{status.planned ? "The recap email went to the Owner who started setup." : "The recap email goes once everything has finished preparing."}</p>
      )}
      {status.canResend ? (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="outline" size="sm" loading={busy} disabled={Boolean(status.resendAfter) || asked} onClick={() => void run(async () => { await resend({ companyId }); setAsked(true); })}>
            Send it to me again
          </Button>
          {status.resendAfter ? <span className="text-xs text-muted-foreground">You can ask again after {new Date(status.resendAfter).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.</span> : null}
        </div>
      ) : null}
      <FormError message={error} />
    </section>
  );
}

/** What staff see while the Owner sets Recruiter up: the status, never the Owner's questions. */
export function StaffStatus({ state }: { state: Live }) {
  return (
    <div className={`${card} grid gap-3`}>
      <h2 className="font-heading text-xl tracking-tight text-strong">{state.status === "complete" ? "Recruiter is set up" : "Your company Owner is setting up Recruiter"}</h2>
      <p className="text-sm text-muted-foreground">{state.status === "complete" ? "Open Recruiter to see applicants." : "You'll be able to work with applicants as soon as the application is published."}</p>
      <Preparing state={state} />
      {state.status === "complete" ? (
        <div>
          <Button variant="default" render={<Link href="/app/agents/recruiter" />}>
            Open Recruiter
          </Button>
        </div>
      ) : null}
    </div>
  );
}

