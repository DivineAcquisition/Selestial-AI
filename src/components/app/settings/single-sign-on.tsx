"use client";

import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextArea, TextInput, useRun } from "@/components/app/form";
import { Panel } from "@/components/app/shell";
import { Check, Copy, ExternalLink } from "@/components/icons";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/components/ui/fields/confirm";
import { Select } from "@/components/ui/selection";
import { copyText } from "@/lib/app/clipboard";
import { InputNotice } from "@/lib/app/request-error";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { SsoProvider } from "../../../../convex/lib/sso/schema";

type Connection = NonNullable<FunctionReturnType<typeof api.singleSignOn.view>["connection"]>;

const PROVIDERS: { value: SsoProvider; label: string; where: string }[] = [
  { value: "google", label: "Google Workspace", where: "In Google Admin: Apps › Web and mobile apps › Add custom SAML app." },
  { value: "microsoft", label: "Microsoft Entra ID", where: "In Entra: Enterprise applications › New application › Create your own › Single sign-on › SAML." },
  { value: "okta", label: "Okta", where: "In Okta: Applications › Create App Integration › SAML 2.0." },
  { value: "other", label: "Another provider (SAML)", where: "Create a SAML 2.0 app in your identity provider." },
];

const day = (at: number) => new Intl.DateTimeFormat("en-US", { month: "long", day: "numeric", year: "numeric" }).format(new Date(at));

/** Which of the four steps is open: the first one that isn't done. */
export function stepOf(c: Pick<Connection, "proved" | "addresses" | "identityAt" | "testedAt">): 1 | 2 | 3 | 4 {
  return !c.proved ? 1 : !c.addresses || c.identityAt === null ? 2 : c.testedAt === null ? 3 : 4;
}

/**
 * Single sign-on (convex/singleSignOn.ts), for the Owner of a company it is offered to. One step is open at a time and
 * each has to be done before the next, so nothing here can lock a team out by accident.
 */
export function SingleSignOnSetting() {
  const { companyId, role } = useCompany();
  const view = useQuery(api.singleSignOn.view, role === "owner" ? { companyId } : "skip");
  if (role !== "owner" || !view || (!view.offered && !view.connection)) return null;
  return (
    <Panel flush title="Single sign-on" action={view.connection?.onAt ? <Badge variant="success" size="sm">On</Badge> : undefined}>
      <div className="grid gap-4 p-4 text-sm sm:p-5">{view.connection ? <Setup c={view.connection} /> : <Start />}</div>
    </Panel>
  );
}

function Start() {
  const { companyId } = useCompany();
  const start = useMutation(api.singleSignOn.start);
  const { run, busy, error } = useRun();
  const [domain, setDomain] = useState("");
  return (
    <form
      className="grid gap-3"
      onSubmit={(event) => {
        event.preventDefault();
        void run(() => start({ companyId, domain }));
      }}
    >
      <p className="text-muted-foreground">Let your team sign in with their Google Workspace, Microsoft or Okta account. When someone leaves and you close that account, they can&apos;t sign in here either.</p>
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Your team's email domain" className="min-w-56 flex-1">
          <TextInput value={domain} onChange={(event) => setDomain(event.target.value)} placeholder="brightside.com" autoCapitalize="none" spellCheck={false} />
        </Field>
        <Button type="submit" size="sm" variant="primary" loading={busy} disabled={!domain.trim()}>
          Start
        </Button>
      </div>
      <FormError message={error} />
    </form>
  );
}

function Setup({ c }: { c: Connection }) {
  const { companyId } = useCompany();
  const remove = useMutation(api.singleSignOn.remove);
  const turnOff = useMutation(api.singleSignOn.turnOff);
  const { run, busy, error } = useRun();
  const { ask, element } = useConfirm();
  const step = stepOf(c);
  const working = c.job !== null;
  if (c.onAt !== null)
    return (
      <>
        {element}
        <p className="text-muted-foreground">
          Everyone with an address at <span className="font-medium text-strong">{c.domain}</span> signs in through your identity provider.{" "}
          {c.people.elsewhere ? `${c.people.elsewhere === 1 ? "One person uses" : `${c.people.elsewhere} people use`} another address and sign in as before.` : ""}
        </p>
        {c.ownerOnDomain ? <p className="text-muted-foreground">If your provider ever stops working, you can still sign in with a code sent to your email.</p> : null}
        {c.certificateEndsAt ? <p className="text-muted-foreground">Your provider&apos;s certificate is good until {day(c.certificateEndsAt)}. We&apos;ll email you before then.</p> : null}
        <Problem words={c.problem ?? error} />
        <div>
          <Button size="sm" variant="outline" loading={busy || working} onClick={() => void ask({ title: "Turn off single sign-on?", body: `People at ${c.domain} go back to signing in with their email. Anyone who never set a password gets a code by email.`, confirmLabel: "Turn it off", cancelLabel: "Keep it on", action: () => turnOff({ companyId }) })}>
            Turn off
          </Button>
        </div>
      </>
    );
  return (
    <>
      {element}
      <ol className="grid gap-4">
        <Step at={1} step={step} title="Show us the domain is yours" done={c.domain}>
          <Prove c={c} working={working} />
        </Step>
        <Step at={2} step={step} title="Connect your identity provider" done={PROVIDERS.find((row) => row.value === c.provider)?.label}>
          <Connect c={c} working={working} />
        </Step>
        <Step at={3} step={step} title="Try it" done={c.testedAs ? `Signed in as ${c.testedAs}` : undefined}>
          <Try c={c} working={working} />
        </Step>
        <Step at={4} step={step} title="Turn it on">
          <TurnOn c={c} working={working} />
        </Step>
      </ol>
      <Problem words={c.problem ?? error} />
      <div>
        <Button size="sm" variant="ghost" disabled={busy || working} onClick={() => void run(() => remove({ companyId }))}>
          Start over
        </Button>
      </div>
    </>
  );
}

const Problem = ({ words }: { words: string | null }) => <FormError message={words} />;

function Step({ at, step, title, done, children }: { at: number; step: number; title: string; done?: string; children: React.ReactNode }) {
  const past = at < step;
  return (
    <li className="grid grid-cols-[1.5rem_minmax(0,1fr)] gap-x-3" aria-current={at === step ? "step" : undefined}>
      <span aria-hidden className={cn("grid size-6 place-items-center rounded-full text-xs font-semibold", past ? "bg-success/15 text-success-foreground" : at === step ? "bg-brand-500 text-white" : "bg-muted text-muted-foreground")}>
        {past ? <Check className="size-3.5" /> : at}
      </span>
      <div className="grid min-w-0 gap-2.5">
        <h3 className={cn("pt-0.5 font-medium", at > step ? "text-muted-foreground" : "text-strong")}>
          {title}
          {past && done ? <span className="ml-2 font-normal text-muted-foreground">{done}</span> : null}
          {past ? <span className="sr-only"> (done)</span> : null}
        </h3>
        {at === step ? children : null}
      </div>
    </li>
  );
}

function CopyRow({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const { error, run } = useRun();
  return (
    <div className="grid gap-1">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <span className="flex items-center gap-2">
        <code className="min-w-0 flex-1 rounded-lg border border-border bg-muted/40 px-2.5 py-1.5 text-xs [overflow-wrap:anywhere] text-strong">{value}</code>
        <Button
          size="icon-sm"
          variant="outline"
          aria-label={copied ? `${label} copied` : `Copy ${label}`}
          onClick={() =>
            void run(async () => {
              if (!(await copyText(value))) throw new InputNotice("Your browser didn’t allow copying. Select it and copy it yourself.");
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            })
          }
        >
          {copied ? <Check aria-hidden /> : <Copy aria-hidden />}
        </Button>
      </span>
      <FormError message={error} />
    </div>
  );
}

function Prove({ c, working }: { c: Connection; working: boolean }) {
  const { companyId } = useCompany();
  const prove = useMutation(api.singleSignOn.prove);
  const { run, busy, error } = useRun();
  return (
    <>
      <p className="text-muted-foreground">Where {c.domain}&apos;s DNS is managed, add a TXT record with these two values. It can take up to an hour to show.</p>
      <CopyRow label="Name" value={c.record.name} />
      <CopyRow label="Value" value={c.record.value} />
      <FormError message={error} />
      <div>
        <Button size="sm" variant="primary" loading={busy || working} onClick={() => void run(() => prove({ companyId }))}>
          Check the record
        </Button>
      </div>
    </>
  );
}

function Connect({ c, working }: { c: Connection; working: boolean }) {
  const { companyId } = useCompany();
  const connect = useMutation(api.singleSignOn.connect);
  const save = useMutation(api.singleSignOn.saveIdentity);
  const { run, busy, error } = useRun();
  const [provider, setProvider] = useState<SsoProvider>("google");
  const [metadata, setMetadata] = useState("");
  if (!c.addresses)
    return (
      <div className="flex flex-wrap items-end gap-2">
        <Field label="Where your team's accounts are" className="min-w-56 flex-1">
          <Select value={provider} onValueChange={(next) => next && setProvider(next as SsoProvider)} options={PROVIDERS.map(({ value, label }) => ({ value, label }))} disabled={working} />
        </Field>
        <Button size="sm" variant="primary" loading={busy || working} onClick={() => void run(() => connect({ companyId, provider }))}>
          Continue
        </Button>
        <FormError message={error} />
      </div>
    );
  return (
    <form
      className="grid gap-2.5"
      onSubmit={(event) => {
        event.preventDefault();
        void run(() => save({ companyId, metadata }));
      }}
    >
      <p className="text-muted-foreground">{PROVIDERS.find((row) => row.value === c.provider)?.where} Give it these two addresses, and have it send each person&apos;s email.</p>
      <CopyRow label="Sign-on address (ACS URL)" value={c.addresses.acsUrl} />
      <CopyRow label="Entity ID" value={c.addresses.entityId} />
      <Field label="Its metadata" hint="The address it gives you, or the whole file pasted here.">
        <TextArea rows={3} value={metadata} onChange={(event) => setMetadata(event.target.value)} spellCheck={false} placeholder="https://…" />
      </Field>
      <FormError message={error} />
      <div>
        <Button type="submit" size="sm" variant="primary" loading={busy || working} disabled={!metadata.trim()}>
          Save
        </Button>
      </div>
    </form>
  );
}

function Try({ c, working }: { c: Connection; working: boolean }) {
  const { companyId } = useCompany();
  const startTest = useMutation(api.singleSignOn.startTestSignIn);
  const check = useMutation(api.singleSignOn.checkTest);
  const { run, busy, error } = useRun();
  return (
    <>
      <p className="text-muted-foreground">Sign in once as yourself or someone on your team. Nothing changes for anyone yet.</p>
      <FormError message={error} />
      <div className="flex flex-wrap gap-2">
        {c.testUrl ? (
          <>
            <a href={c.testUrl} target="_blank" rel="noopener noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 font-medium text-strong hover:border-brand-500/50 focus-visible:outline-2 focus-visible:outline-brand-500">
              Open the test sign-in <ExternalLink className="size-3.5" aria-hidden />
            </a>
            <Button size="sm" variant="primary" loading={busy || working} onClick={() => void run(() => check({ companyId }))}>
              I signed in
            </Button>
          </>
        ) : null}
        <Button size="sm" variant={c.testUrl ? "ghost" : "primary"} loading={!c.testUrl && (busy || working)} disabled={busy || working} onClick={() => void run(() => startTest({ companyId }))}>
          {c.testUrl ? "New test" : "Start a test"}
        </Button>
      </div>
    </>
  );
}

function TurnOn({ c, working }: { c: Connection; working: boolean }) {
  const { companyId } = useCompany();
  const turnOn = useMutation(api.singleSignOn.turnOn);
  const { ask, element } = useConfirm();
  const many = c.people.onDomain;
  return (
    <>
      {element}
      <p className="text-muted-foreground">
        {many === 0 ? `Nobody on your team has an address at ${c.domain} yet.` : `${many === 1 ? "One person" : `${many} people`} on your team will sign in this way from their next sign-in.`} New people still need an invitation from you.
      </p>
      <div>
        <Button size="sm" variant="primary" loading={working} onClick={() => void ask({ title: "Turn on single sign-on?", body: `Passwords and Google sign-in stop working for addresses at ${c.domain}.${c.ownerOnDomain ? " You keep a way in with a code by email." : ""}`, confirmLabel: "Turn it on", cancelLabel: "Not yet", action: () => turnOn({ companyId }) })}>
          Turn it on
        </Button>
      </div>
    </>
  );
}
