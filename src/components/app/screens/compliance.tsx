"use client";

import { useMutation, useQuery } from "convex/react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { AddressField } from "@/components/app/address-field";
import { DeletionStatus } from "@/components/app/closing";
import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { AlertTriangle, ArrowRight, CircleCheckIcon, Download, ShieldCheck } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { Checkbox, Select } from "@/components/ui/selection";
import { EmailInput, formatUsPhone, NumberField, PhoneInput } from "@/components/ui/fields";
import { calendarDate } from "@/lib/app/finance";

/**
 * The parts of trust and compliance, each shown where an owner looks for it: legal identity in
 * Company profile, sending, registration and consent wording in Email & texting, and the company's
 * data in Privacy & data. Every check shown is the same one the server runs before a message goes out.
 * Only the operation a gap affects is blocked: a missing texting registration stops texts, not email.
 */

/** Parts that used to live on this page, by their old anchor, and where they live now. */
const MOVED: Record<string, string> = {
  identity: "/app/settings/business#identity",
  messaging: "/app/settings/messaging#messaging",
  registration: "/app/settings/messaging#registration",
  disclosures: "/app/settings/messaging#disclosures",
  readiness: "/app/settings/messaging",
};

/** Settings → Privacy & data. Old links to the parts that moved are carried to their new page. */
export function ComplianceScreen() {
  const router = useRouter();
  useEffect(() => {
    const target = MOVED[window.location.hash.replace(/^#/, "")];
    if (target) router.replace(target);
  }, [router]);
  return <DataAndConnections />;
}

const STATE: Record<"ready" | "blocked" | "attention", { label: string; variant: "success" | "error" | "warning" }> = {
  ready: { label: "Ready", variant: "success" },
  blocked: { label: "Blocked", variant: "error" },
  attention: { label: "Needs attention", variant: "warning" },
};

export function Readiness() {
  const company = useCompany();
  const readiness = useQuery(api.compliance.readiness, { companyId: company.companyId });
  return (
    <Panel title="Can your company send messages?">
      {readiness === undefined ? (
        <div className="grid gap-2">
          <Skeleton className="h-14" />
          <Skeleton className="h-14" />
        </div>
      ) : (
        <ul className="grid gap-2.5" aria-label="What the company is ready to do">
          {readiness.operations.map((operation) => {
            const state = STATE[operation.state];
            return (
              <li key={operation.key} className="rounded-xl border border-border bg-background/60 px-3.5 py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="flex items-center gap-2 text-sm font-semibold text-strong">
                    {operation.state === "ready" ? <CircleCheckIcon className="size-4 text-success-foreground" aria-hidden /> : <AlertTriangle className="size-4 text-warning-foreground" aria-hidden />}
                    {operation.label}
                  </p>
                  <Badge variant={state.variant}>{state.label}</Badge>
                </div>
                {operation.blockers.length > 0 ? (
                  <ul className="mt-2 grid gap-1.5">
                    {operation.blockers.map((blocker) => (
                      <li key={blocker.key} className="text-sm leading-relaxed">
                        <span className="text-strong">{blocker.words}</span> <span className="text-muted-foreground">{blocker.next}</span>{" "}
                        {blocker.href ? (
                          <Link href={blocker.href} className="inline-flex items-center gap-0.5 font-medium text-brand-600 underline-offset-2 hover:underline">
                            Fix
                            <ArrowRight className="size-3.5" aria-hidden />
                          </Link>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}

type Profile = NonNullable<ReturnType<typeof useProfile>>;
function useProfile() {
  const company = useCompany();
  return useQuery(api.compliance.profile, { companyId: company.companyId });
}

function OwnerOnly({ owner }: { owner: boolean }) {
  return owner ? null : <p className="text-xs text-muted-foreground">Only the Owner changes these.</p>;
}

export function Identity() {
  const profile = useProfile();
  return (
    <section id="identity" className="scroll-mt-20">
      <Panel title="Legal details">{profile === undefined ? <Skeleton className="h-40" /> : <IdentityForm profile={profile} />}</Panel>
    </section>
  );
}

function IdentityForm({ profile }: { profile: Profile }) {
  const company = useCompany();
  const owner = company.role === "owner";
  const update = useMutation(api.compliance.updateIdentity);
  const { busy, error, run } = useRun();
  const [saved, setSaved] = useState(false);
  const identity = profile.identity;
  const [form, setForm] = useState({
    legalName: identity.legalName ?? "",
    tradingName: identity.tradingName ?? "",
    line1: identity.address?.line1 ?? "",
    line2: identity.address?.line2 ?? "",
    city: identity.address?.city ?? "",
    region: identity.address?.region ?? "",
    postalCode: identity.address?.postalCode ?? "",
    country: (identity.address?.country ?? "US") as "US" | "CA",
    repName: identity.representative?.name ?? "",
    repTitle: identity.representative?.title ?? "",
    repEmail: identity.representative?.email ?? "",
    supportEmail: identity.supportEmail ?? "",
    supportPhone: shownNumber(identity.supportPhone),
  });
  const setValue = (key: keyof typeof form, value: string) => {
    setSaved(false);
    setForm((current) => ({ ...current, [key]: value }));
  };
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setValue(key, event.target.value);
  const hasAddress = form.line1.trim() || form.city.trim() || form.region.trim() || form.postalCode.trim();
  const hasRep = form.repName.trim() || form.repTitle.trim() || form.repEmail.trim();
  return (
    <form
      className="grid gap-3 @lg:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await update({
            companyId: company.companyId,
            legalName: form.legalName,
            tradingName: form.tradingName,
            supportEmail: form.supportEmail,
            supportPhone: internationalNumber(form.supportPhone),
            ...(hasAddress ? { address: { line1: form.line1, line2: form.line2 || undefined, city: form.city, region: form.region, postalCode: form.postalCode, country: form.country } } : {}),
            ...(hasRep ? { representative: { name: form.repName, title: form.repTitle, email: form.repEmail } } : {}),
          });
          setSaved(true);
        });
      }}
    >
      <p className="text-sm text-muted-foreground @lg:col-span-2">The business people deal with when they hear from you, and who answers for its messages. Carriers check these against your texting registration, and Email &amp; texting uses them as they are saved here.</p>
      <Field label="Legal name" hint="As registered.">
        <TextInput value={form.legalName} onChange={set("legalName")} disabled={!owner} autoComplete="organization" />
      </Field>
      <Field label="Trading name" hint="If customers know you by another name.">
        <TextInput value={form.tradingName} onChange={set("tradingName")} disabled={!owner} />
      </Field>
      <AddressField
        label="Street address"
        className="@lg:col-span-2"
        value={form.line1}
        disabled={!owner}
        onChange={(line1) => {
          setSaved(false);
          setForm((current) => ({ ...current, line1 }));
        }}
        onPick={(picked) => {
          setSaved(false);
          setForm((current) => ({ ...current, line1: picked.line1, line2: picked.line2 ?? current.line2, city: picked.city, region: picked.region, postalCode: picked.postalCode, country: "US" }));
        }}
      />
      <Field label="Address line 2">
        <TextInput value={form.line2} onChange={set("line2")} disabled={!owner} autoComplete="address-line2" />
      </Field>
      <Field label="City">
        <TextInput value={form.city} onChange={set("city")} disabled={!owner} autoComplete="address-level2" />
      </Field>
      <Field label="State or province">
        <TextInput value={form.region} onChange={set("region")} disabled={!owner} autoComplete="address-level1" />
      </Field>
      <Field label="Postal code">
        <TextInput value={form.postalCode} onChange={set("postalCode")} disabled={!owner} autoComplete="postal-code" />
      </Field>
      <Field label="Country">
        <Select value={form.country} onValueChange={(next) => setValue("country", next ?? "")} options={[{ value: "US", label: "United States" }, { value: "CA", label: "Canada" }]} disabled={!owner} />
      </Field>
      <span className="hidden @lg:block" />
      <Field label="Authorised representative">
        <TextInput value={form.repName} onChange={set("repName")} disabled={!owner} placeholder="Full name" />
      </Field>
      <Field label="Their title">
        <TextInput value={form.repTitle} onChange={set("repTitle")} disabled={!owner} placeholder="Owner, Operations Manager…" />
      </Field>
      <Field label="Their email">
        <EmailInput value={form.repEmail} onChange={(text) => set("repEmail")({ target: { type: "text", value: text } } as unknown as React.ChangeEvent<HTMLInputElement>)} disabled={!owner} />
      </Field>
      <span className="hidden @lg:block" />
      <Field label="Support email" hint="Where people can ask for help. Texts that answer HELP name this or the phone.">
        <EmailInput value={form.supportEmail} onChange={(text) => set("supportEmail")({ target: { type: "text", value: text } } as unknown as React.ChangeEvent<HTMLInputElement>)} disabled={!owner} />
      </Field>
      <Field label="Support phone" hint="With the area code. Texts that answer HELP name this or the email.">
        <PhoneInput value={form.supportPhone} onChange={(text) => set("supportPhone")({ target: { type: "text", value: text } } as unknown as React.ChangeEvent<HTMLInputElement>)} disabled={!owner} />
      </Field>
      <div className="grid gap-2 @lg:col-span-2">
        <FormError message={error} />
        {saved ? <p role="status" className="text-sm text-success-foreground">Saved.</p> : null}
        {owner ? (
          <div>
            <Button type="submit" variant="primary" size="sm" loading={busy}>
              Save legal details
            </Button>
          </div>
        ) : (
          <OwnerOnly owner={owner} />
        )}
      </div>
    </form>
  );
}

const REGISTRATION: Record<string, { label: string; variant: "success" | "error" | "warning" | "info" }> = {
  not_started: { label: "Not started", variant: "warning" },
  submitted: { label: "Submitted, waiting for the carrier", variant: "info" },
  approved: { label: "Approved", variant: "success" },
  rejected: { label: "Rejected", variant: "error" },
  suspended: { label: "Suspended by the carriers", variant: "error" },
};

export function Messaging() {
  const profile = useProfile();
  const company = useCompany();
  return (
    <section id="messaging" className="scroll-mt-20">
      <Panel title="Sending">
        {profile === undefined ? (
          <Skeleton className="h-40" />
        ) : (
          <div className="grid gap-6">
            {profile.suspendedAt ? (
              <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive-foreground">
                Selestial has suspended sending for this company. Nothing is texted or emailed until that is lifted. Write to support to ask why.
              </p>
            ) : null}
            <MessagingForm profile={profile} />
            <Registration profile={profile} />
          </div>
        )}
      </Panel>
    </section>
  );
}

function MessagingForm({ profile }: { profile: Profile }) {
  const company = useCompany();
  const owner = company.role === "owner";
  const update = useMutation(api.compliance.updateMessaging);
  const { busy, error, run } = useRun();
  const [saved, setSaved] = useState(false);
  const m = profile.messaging;
  const [form, setForm] = useState({
    senderName: m.senderName ?? "",
    assistantName: m.assistantName ?? "",
    smsNumber: shownNumber(m.smsNumber),
    emailFromAddress: m.emailFromAddress ?? "",
    quiet: m.quietHours !== null,
    start: m.quietHours?.start ?? "21:00",
    end: m.quietHours?.end ?? "08:00",
    operational: m.quietHours?.appliesToOperational ?? false,
    marketing: String(m.frequency.marketingPerWeek),
    recruiting: String(m.frequency.recruitingPerWeek),
  });
  const set = (key: keyof typeof form) => (event: React.ChangeEvent<HTMLInputElement>) => {
    setSaved(false);
    const value = event.target.type === "checkbox" ? event.target.checked : event.target.value;
    setForm((current) => ({ ...current, [key]: value }));
  };
  return (
    <form
      className="grid gap-3 @lg:grid-cols-2"
      onSubmit={(event) => {
        event.preventDefault();
        void run(async () => {
          await update({
            companyId: company.companyId,
            senderName: form.senderName,
            assistantName: form.assistantName,
            smsNumber: internationalNumber(form.smsNumber),
            emailFromAddress: form.emailFromAddress,
            quietHours: form.quiet ? { start: form.start, end: form.end, appliesToOperational: form.operational } : null,
            frequency: { marketingPerWeek: Number(form.marketing), recruitingPerWeek: Number(form.recruiting) },
          });
          setSaved(true);
        });
      }}
    >
      <Field label="Sender name" hint="Every text names your business.">
        <TextInput value={form.senderName} onChange={set("senderName")} disabled={!owner} maxLength={60} />
      </Field>
      <Field label="Assistant's name" hint={`Optional. Sales and Care introduce themselves with it: "this is ${form.assistantName.trim() || "Jess"}, ${form.senderName.trim() || company.name}'s assistant." A client who asks is told it's automated.`}>
        <TextInput value={form.assistantName} onChange={set("assistantName")} disabled={!owner} maxLength={20} />
      </Field>
      <Field label="Texting number" hint="Your US number with the texting provider. Changing it means registering again.">
        <PhoneInput value={form.smsNumber} onChange={(text) => (setSaved(false), setForm((current) => ({ ...current, smsNumber: text })))} disabled={!owner} />
      </Field>
      <Field label="Emails are sent from" className="@lg:col-span-2">
        <EmailInput value={form.emailFromAddress} onChange={(text) => set("emailFromAddress")({ target: { type: "text", value: text } } as unknown as React.ChangeEvent<HTMLInputElement>)} disabled={!owner} />
      </Field>
      <fieldset className="grid gap-3 rounded-xl border border-border p-3.5 @lg:col-span-2 @lg:grid-cols-2">
        <legend className="px-1 text-sm font-medium text-strong">Quiet hours</legend>
        <label className="flex items-center gap-2 text-sm @lg:col-span-2">
          <Checkbox checked={form.quiet} onCheckedChange={(checked) => set("quiet")({ target: { type: "checkbox", checked } } as unknown as React.ChangeEvent<HTMLInputElement>)} disabled={!owner} />
          Hold marketing and recruiting texts during quiet hours
        </label>
        <p className="-mt-1 text-xs text-muted-foreground @lg:col-span-2">These hours apply to every agent. Recruiter also has its own sending hours in Recruiter&apos;s Playbook; a recruiting text goes out only when both allow it.</p>
        {form.quiet ? (
          <>
            <Field label="From" hint={`On your company clock (${company.timezone}).`}>
              <TextInput type="time" value={form.start} onChange={set("start")} disabled={!owner} />
            </Field>
            <Field label="Until">
              <TextInput type="time" value={form.end} onChange={set("end")} disabled={!owner} />
            </Field>
            <label className="flex items-start gap-2 text-sm @lg:col-span-2">
              <Checkbox checked={form.operational} onCheckedChange={(checked) => set("operational")({ target: { type: "checkbox", checked } } as unknown as React.ChangeEvent<HTMLInputElement>)} disabled={!owner} className="mt-0.5" />
              <span>
                Hold work texts too
                <span className="block text-xs text-muted-foreground">Visit changes and offers to cleaners would wait until the morning.</span>
              </span>
            </label>
          </>
        ) : null}
      </fieldset>
      <Field label="Marketing texts per person per week" hint="The most anyone receives. 0 sends none.">
        <NumberField min={0} max={14} stepper suffix="per week" value={form.marketing} onChange={(text) => (setSaved(false), setForm((current) => ({ ...current, marketing: text })))} disabled={!owner} />
      </Field>
      <Field label="Recruiting texts per person per week">
        <NumberField min={0} max={14} stepper suffix="per week" value={form.recruiting} onChange={(text) => (setSaved(false), setForm((current) => ({ ...current, recruiting: text })))} disabled={!owner} />
      </Field>
      <div className="grid gap-2 @lg:col-span-2">
        <FormError message={error} />
        {saved ? <p role="status" className="text-sm text-success-foreground">Saved.</p> : null}
        {owner ? (
          <div>
            <Button type="submit" variant="primary" size="sm" loading={busy}>
              Save messaging
            </Button>
          </div>
        ) : (
          <OwnerOnly owner={owner} />
        )}
      </div>
    </form>
  );
}

function Registration({ profile }: { profile: Profile }) {
  const company = useCompany();
  const owner = company.role === "owner";
  const record = useMutation(api.compliance.recordRegistration);
  const { busy, error, run } = useRun();
  const [reference, setReference] = useState(profile.messaging.registration.reference ?? "");
  const registration = profile.messaging.registration;
  const shown = REGISTRATION[registration.status] ?? REGISTRATION.not_started;
  const submitted = registration.status !== "not_started";
  const steps = [
    { done: Boolean(profile.identity.legalName && profile.identity.address), words: "Your legal details are complete.", fix: { href: "/app/settings/business#identity", label: "Open Company profile" } },
    { done: submitted, words: "Your texting provider has your registration. Most providers ask for it when you request a number; it uses the legal details above.", fix: null },
    { done: registration.status === "approved", words: "Selestial checks with the provider and marks it approved. You don't need to do anything for this step.", fix: null },
  ];
  return (
    <div id="registration" className="grid scroll-mt-20 gap-3 border-t border-border pt-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-semibold text-strong">Carrier registration</h3>
        <Badge variant={shown.variant}>{shown.label}</Badge>
      </div>
      <p className="text-sm text-muted-foreground">Carriers in the US and Canada approve a business before its texts are delivered.</p>
      <ol className="grid gap-1.5 text-sm">
        {steps.map((step, index) => (
          <li key={index} className="flex items-start gap-2">
            {step.done ? <CircleCheckIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-success-foreground" /> : <span aria-hidden className="mt-0.5 inline-flex size-4 shrink-0 items-center justify-center rounded-full border border-border text-2xs text-muted-foreground">{index + 1}</span>}
            <span className={step.done ? "text-muted-foreground" : "text-strong"}>
              <span className="sr-only">{step.done ? "Done: " : "To do: "}</span>
              {step.words}{" "}
              {!step.done && step.fix ? (
                <Link href={step.fix.href} className="font-medium text-brand-600 underline-offset-2 hover:underline">
                  {step.fix.label}
                </Link>
              ) : null}
            </span>
          </li>
        ))}
      </ol>
      {registration.note ? <p className="rounded-lg bg-overlay/[0.04] px-3 py-2 text-sm text-strong">{registration.note}</p> : null}
      {owner && registration.status !== "approved" ? (
        <form
          className="grid gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            void run(() => record({ companyId: company.companyId, status: "submitted", ...(reference.trim() ? { reference } : {}) }));
          }}
        >
          <details className="rounded-lg border border-border px-3 py-2 text-sm" open={Boolean(registration.reference)}>
            <summary className="cursor-pointer text-muted-foreground">Did your provider give you a registration or campaign ID? (optional)</summary>
            <Field label="Registration or campaign ID" hint="It helps Selestial find your registration faster. You can leave it empty." className="mt-2 max-w-sm">
              <TextInput value={reference} onChange={(event) => setReference(event.target.value)} maxLength={120} />
            </Field>
          </details>
          <div>
            <Button type="submit" size="sm" loading={busy}>
              {submitted ? "Update my registration" : "I've submitted my registration"}
            </Button>
          </div>
        </form>
      ) : null}
      <FormError message={error} />
    </div>
  );
}

const CATEGORY_LABEL: Record<string, string> = { operational: "Work messages", marketing: "Marketing", recruiting: "Recruiting" };
const CHANNEL_LABEL: Record<string, string> = { sms: "Texts", email: "Email" };

export function Disclosures() {
  const company = useCompany();
  const owner = company.role === "owner";
  const rows = useQuery(api.compliance.disclosures, { companyId: company.companyId });
  const add = useMutation(api.compliance.addDisclosure);
  const { busy, error, run } = useRun();
  const [channel, setChannel] = useState<"sms" | "email">("sms");
  const [category, setCategory] = useState<"operational" | "marketing" | "recruiting">("marketing");
  const [words, setWords] = useState("");
  const latest = new Map<string, NonNullable<typeof rows>[number]>();
  for (const row of rows ?? []) {
    const key = `${row.channel}:${row.category}`;
    if (!latest.has(key)) latest.set(key, row);
  }
  return (
    <section id="disclosures" className="scroll-mt-20">
      <Panel title="Consent wording">
        <p className="text-sm text-muted-foreground">
          The exact words people see when they agree to hear from you. Every permission points at the version they saw, so changing the wording adds a new version and keeps the old one. No marketing text goes out without wording on file.
        </p>
        {rows === undefined ? (
          <Skeleton className="mt-3 h-20" />
        ) : latest.size === 0 ? (
          <p className="mt-3 text-sm text-strong">No wording on file yet.</p>
        ) : (
          <ul className="mt-3 grid gap-2">
            {[...latest.values()].map((row) => (
              <li key={row._id} className="rounded-xl border border-border px-3.5 py-3">
                <p className="text-xs font-medium text-muted-foreground">
                  {CHANNEL_LABEL[row.channel]} · {CATEGORY_LABEL[row.category]} · version {row.version}
                </p>
                <p className="mt-1 text-sm text-strong">{row.text}</p>
              </li>
            ))}
          </ul>
        )}
        {owner ? (
          <form
            className="mt-4 grid gap-3 @lg:grid-cols-2"
            onSubmit={(event) => {
              event.preventDefault();
              void run(async () => {
                await add({ companyId: company.companyId, channel, category, text: words });
                setWords("");
              });
            }}
          >
            <Field label="Channel">
              <Select value={channel} onValueChange={(next) => setChannel((next ?? "") as "sms" | "email")} options={[{ value: "sms", label: "Texts" }, { value: "email", label: "Email" }]} />
            </Field>
            <Field label="Kind of message">
              <Select value={category} onValueChange={(next) => setCategory((next ?? "") as typeof category)} options={[{ value: "operational", label: "Work messages" }, { value: "marketing", label: "Marketing" }, { value: "recruiting", label: "Recruiting" }]} />
            </Field>
            <Field label="Wording" className="@lg:col-span-2" hint="Name your business, what you will send, that rates may apply, and that replying STOP ends it and HELP gets help.">
              <TextArea value={words} onChange={(event) => setWords(event.target.value)} required maxLength={2000} />
            </Field>
            <div className="grid gap-2 @lg:col-span-2">
              <FormError message={error} />
              <div>
                <Button type="submit" size="sm" loading={busy} disabled={!words.trim()}>
                  Add as a new version
                </Button>
              </div>
            </div>
          </form>
        ) : null}
      </Panel>
    </section>
  );
}

function DataAndConnections() {
  const company = useCompany();
  if (company.role !== "owner") {
    return (
      <section id="data" className="scroll-mt-20">
        <Panel title="Your data">
          <p className="text-sm text-muted-foreground">The Owner can download everything the company holds, erase a person&rsquo;s details, or ask for the company to be deleted.</p>
        </Panel>
      </section>
    );
  }
  return (
    <section id="data" className="scroll-mt-20">
      <Panel title="Your data">
        <div className="grid gap-6">
          <Exports />
          <Erase />
          <CompanyDeletion />
        </div>
      </Panel>
    </section>
  );
}

const when = (at: number) => new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

function Exports() {
  const company = useCompany();
  const rows = useQuery(api.dataRights.exports, { companyId: company.companyId });
  const request = useMutation(api.dataRights.requestExport);
  const download = useMutation(api.dataRights.downloadUrl);
  const { busy, error, run } = useRun();
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-strong">Download everything</h3>
          <p className="text-sm text-muted-foreground">One file with every record the company holds. The link works for 24 hours.</p>
        </div>
        <Button size="sm" loading={busy} onClick={() => void run(() => request({ companyId: company.companyId }))}>
          <Download className="size-4" aria-hidden />
          Prepare an export
        </Button>
      </div>
      <FormError message={error} />
      {rows && rows.length > 0 ? (
        <ul className="grid gap-1.5">
          {rows.map((row) => (
            <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border px-3 py-2 text-sm">
              <span className="text-strong">Asked for {when(row.createdAt)}</span>
              {row.status === "ready" ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() =>
                    void run(async () => {
                      const { url } = await download({ companyId: company.companyId, exportId: row.id });
                      window.location.assign(url);
                    })
                  }
                >
                  Download
                </Button>
              ) : (
                <span className="text-muted-foreground">{row.status === "preparing" ? "Being prepared" : row.status === "expired" ? "Expired" : (row.problem ?? "Failed")}</span>
              )}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function Erase() {
  const company = useCompany();
  const [kind, setKind] = useState<"customer" | "cleaner">("customer");
  const [target, setTarget] = useState("");
  const [confirm, setConfirm] = useState("");
  const customers = useQuery(api.customers.list, kind === "customer" ? { companyId: company.companyId } : "skip");
  const cleaners = useQuery(api.cleaners.list, kind === "cleaner" ? { companyId: company.companyId } : "skip");
  const eraseCustomer = useMutation(api.dataRights.eraseCustomer);
  const eraseCleaner = useMutation(api.dataRights.eraseCleaner);
  const history = useQuery(api.dataRights.deletions, { companyId: company.companyId });
  const { busy, error, run } = useRun();
  const [done, setDone] = useState(false);
  const people = (kind === "customer" ? customers : cleaners) ?? [];
  return (
    <div className="grid gap-3 border-t border-border pt-5">
      <div>
        <h3 className="text-sm font-semibold text-strong">Erase a person&rsquo;s details</h3>
        <p className="text-sm text-muted-foreground">Removes their name, contact details and notes, and keeps a record that it was done. Visits and amounts stay, without the person. This cannot be undone.</p>
      </div>
      <form
        className="grid gap-3 sm:grid-cols-3"
        onSubmit={(event) => {
          event.preventDefault();
          setDone(false);
          void run(async () => {
            if (kind === "customer") await eraseCustomer({ companyId: company.companyId, customerId: target as Id<"customers">, confirm: "ERASE" });
            else await eraseCleaner({ companyId: company.companyId, cleanerId: target as Id<"cleaners">, confirm: "ERASE" });
            setTarget("");
            setConfirm("");
            setDone(true);
          });
        }}
      >
        <Field label="Who">
          <Select value={kind} onValueChange={(next) => {
              setKind((next ?? "") as "customer" | "cleaner");
              setTarget("");
            }} options={[{ value: "customer", label: "A customer" }, { value: "cleaner", label: "A cleaner" }]} />
        </Field>
        <Field label="Person">
          <Select value={target} onValueChange={(next) => setTarget(next ?? "")} options={people.map((person) => ({ value: person._id, label: person.name }))} emptyLabel="Choose" placeholder="Choose" required searchable="auto" />
        </Field>
        <Field label='Type "ERASE" to confirm'>
          <TextInput value={confirm} onChange={(event) => setConfirm(event.target.value)} autoComplete="off" />
        </Field>
        <div className="grid gap-2 sm:col-span-3">
          <FormError message={error} />
          {done ? <p role="status" className="text-sm text-success-foreground">Erased.</p> : null}
          <div>
            <Button type="submit" size="sm" variant="destructive-outline" loading={busy} disabled={!target || confirm !== "ERASE"}>
              Erase
            </Button>
          </div>
        </div>
      </form>
      {history && history.length > 0 ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted-foreground">Erased so far ({history.length})</summary>
          <ul className="mt-2 grid gap-1">
            {history.map((row) => (
              <li key={row._id} className="text-muted-foreground">
                {when(row.at)} · {row.subject.kind === "customer" ? "A customer" : "A cleaner"}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function CompanyDeletion() {
  const company = useCompany();
  const ask = useMutation(api.dataRights.requestCompanyDeletion);
  const { busy, error, run } = useRun();
  const [note, setNote] = useState("");
  const [reference, setReference] = useState<string | null>(null);
  const status = useQuery(api.companyDeletion.status, { companyId: company.companyId });
  // Once asked: where the request stands and exactly what is kept, instead of the form.
  if (status && status.state !== "completed") {
    return (
      <div className="grid gap-3 border-t border-border pt-5">
        <h3 className="text-sm font-semibold text-strong">Deleting the company</h3>
        <DeletionStatus companyId={company.companyId} />
      </div>
    );
  }
  return (
    <div className="grid gap-3 border-t border-border pt-5">
      <div>
        <h3 className="text-sm font-semibold text-strong">Delete the company</h3>
        <p className="text-sm text-muted-foreground">This sends a request to Selestial’s team. Nothing is deleted when you click: a person checks the request with you, then closes the account and deletes the company’s records within 90 days, as the Privacy Notice says. Download an export first if you want to keep anything.</p>
        <p className="text-sm text-muted-foreground">Some records are kept after that because they have to be: opt-out records, so nobody who asked not to be contacted is contacted again; invoices and payment records your business or Selestial must keep for tax and accounting; the record that messages were sent and with what permission, which phone carriers require; and the record that the deletion was done. Open invoices, card payments in progress and your texting number are settled or released first.</p>
      </div>
      {reference ? (
        <p role="status" className="text-sm text-strong">
          Asked. Your reference is <span className="font-mono font-semibold">{reference}</span>.
        </p>
      ) : (
        <form
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void run(async () => {
              const result = await ask({ companyId: company.companyId, note: note || undefined });
              setReference(result.reference);
            });
          }}
        >
          <Field label="Anything we should know">
            <TextArea value={note} onChange={(event) => setNote(event.target.value)} maxLength={2000} />
          </Field>
          <FormError message={error} />
          <div>
            <Button type="submit" size="sm" variant="destructive-outline" loading={busy}>
              Ask Selestial to delete the company
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

/** Where the company stands on Selestial's Terms, and the Owner's way to accept the version in force. */
export function AgreementsPanel() {
  const company = useCompany();
  const status = useQuery(api.agreements.status, { companyId: company.companyId });
  const accept = useMutation(api.agreements.accept);
  const { busy, error, run } = useRun();
  const [read, setRead] = useState(false);
  const owner = company.role === "owner";
  return (
    <section id="agreements" className="scroll-mt-20">
      <Panel title="Agreements">
        {status === undefined ? (
          <Skeleton className="h-16" />
        ) : (
          <div className="grid gap-3 text-sm">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold text-strong">{status.terms.title}</p>
              <Badge variant={status.terms.current ? "success" : "warning"}>{status.terms.current ? "Accepted" : "Not accepted"}</Badge>
            </div>
            <p className="text-muted-foreground">
              Version in effect from {calendarDate(status.terms.effectiveOn)}.{" "}
              {status.terms.latestAcceptance ? `Last accepted by ${status.terms.latestAcceptance.acceptedByName} on ${when(status.terms.latestAcceptance.at)}.` : "Nobody has accepted it yet."}{" "}
              <a href="/terms" target="_blank" rel="noreferrer" className="font-medium text-brand-600 underline-offset-2 hover:underline">
                Read the Terms
              </a>
            </p>
            {!status.terms.current && owner ? (
              <form
                className="grid gap-2"
                onSubmit={(event) => {
                  event.preventDefault();
                  void run(() => accept({ companyId: company.companyId, documentId: status.terms.documentId }));
                }}
              >
                <label className="flex items-start gap-2">
                  <Checkbox checked={read} onCheckedChange={(checked) => setRead(checked)} className="mt-0.5" />
                  <span className="text-strong">I have read the {status.terms.title} and accept them for {company.name}.</span>
                </label>
                <FormError message={error} />
                <div>
                  <Button type="submit" variant="primary" size="sm" loading={busy} disabled={!read}>
                    Accept
                  </Button>
                </div>
              </form>
            ) : !status.terms.current ? (
              <p className="text-muted-foreground">Only the Owner accepts the Terms.</p>
            ) : null}
          </div>
        )}
      </Panel>
    </section>
  );
}

/** A link from the main Settings page. */
export function ComplianceLink() {
  return (
    <Link href="/app/settings/compliance" className="group flex items-center justify-between gap-3 rounded-2xl border border-border bg-card px-4 py-4 transition-colors hover:border-brand-500/40 sm:px-5">
      <span>
        <span className="flex items-center gap-2 font-heading text-base text-strong">
          <ShieldCheck className="size-4.5 text-brand-600" aria-hidden />
          Trust &amp; Compliance
        </span>
        <span className="mt-0.5 block text-sm text-muted-foreground">Business identity, texting setup, consent wording, your data and agreements.</span>
      </span>
      <ArrowRight className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" aria-hidden />
    </Link>
  );
}

/** A stored number the way people write it: "+15125550100" as "(512) 555-0100". A number from outside the US and Canada stays as stored. */
export function shownNumber(stored: string | null | undefined): string {
  return stored?.startsWith("+1") ? formatUsPhone(stored) : (stored ?? "");
}

/** A US number as typed, in the international form phone numbers are stored in ("+15125550100"). Anything else is sent as typed, for the server to explain. */
export function internationalNumber(text: string): string {
  if (/^\s*\+(?!\s*1)/.test(text)) return text.trim();
  const digits = text.replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return text.trim();
}
