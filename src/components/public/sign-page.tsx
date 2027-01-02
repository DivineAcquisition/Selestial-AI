"use client";

import { useMutation, useQuery } from "convex/react";
import { useEffect, useRef, useState } from "react";

import { WHITE } from "@/components/app/agreements/look";
import { SignatureLine, SignatureHand } from "@/components/app/agreements/paper";
import { Loading, Notice, Page, problemWords } from "@/components/cleaner/shell";
import { Check, Clock, SignatureIcon, X, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/selection";
import { callName } from "@/lib/app/agreement-words";
import { cn } from "@/lib/utils";

import { api } from "../../../convex/_generated/api";
import { PlainDoc } from "./plain-doc";

const INPUT = "min-h-13 w-full rounded-xl border border-border bg-background px-3.5 text-base text-strong shadow-xs outline-none focus-visible:border-brand-500 focus-visible:ring-3 focus-visible:ring-brand-500/20 aria-invalid:border-destructive";
const said = (at: number) => new Date(at).toLocaleString("en-US", { dateStyle: "long", timeStyle: "short" });

/**
 * Selestial-hosted signing. The signer reads every word of the exact approved version, agrees, types their name and signs.
 * The page shows the version and when it was signed, and prints as the signed copy. It shows no shorter version of the terms:
 * what they sign is the document itself.
 */
export function SignPage({ token }: { token: string }) {
  const view = useQuery(api.sign.view, { token });
  const opened = useMutation(api.sign.opened);
  const noted = useRef(false);
  useEffect(() => {
    if (!view || view.state !== "open" || noted.current) return;
    noted.current = true;
    void opened({ token }).catch(() => { /* An "opened" mark for the company; nothing for the signer to do. */ });
  }, [view, opened, token]);

  if (view === undefined) return <Loading what="the document" />;
  if (view === null)
    return (
      <Page company={null} title="Link not found">
        <Notice tone="bad" title="This link doesn't work">
          Check the link in your message, or ask the company to send a new one.
        </Notice>
      </Page>
    );

  const words = "markdown" in view && view.markdown ? { markdown: view.markdown, version: view.version, hash: view.hash } : null;
  return (
    <main className={cn("mx-auto grid min-h-dvh w-full max-w-6xl content-start gap-x-14 gap-y-6 px-5 pt-6 pb-16 sm:px-8 lg:pt-10 print:block print:max-w-none print:p-0", words && "lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:grid-rows-[auto_1fr]")}>
      <header className="grid content-start gap-5 lg:sticky lg:top-10">
        <p className="flex items-center gap-3 text-base font-semibold tracking-[-0.02em] text-strong" data-testid="company">
          <span aria-hidden className="grid size-10 place-items-center rounded-xl bg-linear-to-b from-[#7a4bf4] to-[#5b2ad6] text-lg text-white print:hidden">
            {view.company.trim().charAt(0).toUpperCase()}
          </span>
          {view.company}
        </p>
        <Where view={view} />
      </header>
      {words ? (
        <article aria-label="The agreement" className="rounded-2xl bg-white p-5 shadow-[0_0_0_1px_rgb(33_26_53/.08),0_14px_22px_-14px_rgb(33_26_53/.24)] sm:p-8 lg:col-start-2 lg:row-span-2 lg:row-start-1 dark:bg-[#221e31] dark:shadow-[0_0_0_1px_rgb(255_255_255/.12)] print:p-0 print:shadow-none">
          <p className="mb-4 text-sm text-foreground print:hidden">{view.state === "signed" ? "Every word you signed." : view.state === "open" ? "Every word. This is what you sign." : "Every word of it."}</p>
          <PlainDoc markdown={words.markdown} />
          <p className="mt-6 border-t border-border pt-3 text-xs text-foreground">
            Version {words.version}, fingerprint {words.hash.slice(0, 12)}
          </p>
        </article>
      ) : null}
      {view.state === "open" && "consent" in view ? (
        <SignHere token={token} hash={view.hash} consent={view.consent} />
      ) : view.state === "signed" && "signature" in view && view.signature ? (
        <div className="grid content-start gap-4">
          <SignatureHand />
          <div className="max-w-sm">
            <SignatureLine signing={{ name: view.signature.typedName, state: "signed", note: said(view.signature.at) }} />
          </div>
          <Button variant="outline" size="lg" className="justify-self-start print:hidden" onClick={() => window.print()}>
            Print or save your copy
          </Button>
        </div>
      ) : null}
    </main>
  );
}

type View = NonNullable<ReturnType<typeof useQuery<typeof api.sign.view>>>;

/** What this page is right now, in one line, and what to do about it. */
function Where({ view }: { view: View }) {
  const title = (text: string) => <h1 className="text-[1.625rem] leading-[1.08] font-semibold tracking-[-0.04em] text-balance text-strong lg:text-[2rem]">{text}</h1>;
  if (view.state === "open" && "signer" in view)
    return (
      <div className="grid gap-2">
        {title(`${callName(view.signer.name)}, read and sign.`)}
        <p className="text-base text-muted-foreground">
          {view.title}
          {view.others.length ? `. Also signing: ${view.others.map((other) => `${other.name}${other.signed ? " (signed)" : ""}`).join(", ")}` : ""}
        </p>
      </div>
    );
  const [icon, heading, detail]: [LucideIcon, string, string] =
    view.state === "signed" && "signature" in view && view.signature
      ? [Check, "You signed it.", `${view.signature.typedName} signed version ${view.version} on ${said(view.signature.at)}. You can print this page as your copy.`]
      : view.state === "declined"
        ? [X, "You declined to sign.", "The company has been told."]
        : view.state === "expired"
          ? [Clock, "This link has expired.", "Ask the company to send a new one."]
          : [X, "This can no longer be signed here.", "The company withdrew or replaced it."];
  const Icon = icon;
  return (
    <div role="status" className="grid gap-3">
      <span aria-hidden className={cn("grid size-11 place-items-center rounded-full print:hidden", view.state === "signed" ? "bg-brand-500 text-white" : "bg-brand-500/10 text-brand-500 dark:text-brand-300")}>
        <Icon className="size-5" />
      </span>
      {title(heading)}
      <p className="text-base text-muted-foreground">
        {view.title}. {detail}
      </p>
    </div>
  );
}

function SignHere({ token, hash, consent }: { token: string; hash: string; consent: string }) {
  const sign = useMutation(api.sign.signNow);
  const decline = useMutation(api.sign.decline);
  const [name, setName] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ about: "agree" | "name" | "all"; words: string } | null>(null);
  const [declining, setDeclining] = useState(false);
  const [reason, setReason] = useState("");
  const nameField = useRef<HTMLInputElement>(null);
  const run = (work: () => Promise<unknown>) => {
    setProblem(null);
    setBusy(true);
    work()
      .catch((caught: unknown) => setProblem({ about: "all", words: problemWords(caught) }))
      .finally(() => setBusy(false));
  };
  // Sign is always there to press. What is missing is said beside it, not hidden behind a button that won't answer.
  const press = () => {
    if (!agreed) return setProblem({ about: "agree", words: "Check the box first. It says you've read this and agree to it." });
    if (name.trim().length < 2) {
      setProblem({ about: "name", words: "Type your full name to sign." });
      return nameField.current?.focus();
    }
    run(() => sign({ token, typedName: name, hash, agreed, userAgent: navigator.userAgent }));
  };
  return (
    <section aria-label="Sign" className="grid content-start gap-5 print:hidden">
      <label className={cn("flex items-start gap-3.5 rounded-2xl p-4 text-[0.95rem] leading-relaxed text-strong", WHITE, problem?.about === "agree" && "border-destructive/60")}>
        <Checkbox className="mt-1" checked={agreed} aria-invalid={problem?.about === "agree" || undefined} onCheckedChange={(checked) => (setAgreed(checked), setProblem(null))} />
        <span>{consent}</span>
      </label>
      <label className="grid gap-2 text-base">
        <span className="font-semibold tracking-[-0.015em] text-strong">Type your full name</span>
        <input ref={nameField} className={INPUT} value={name} aria-invalid={problem?.about === "name" || undefined} aria-describedby={problem ? "sign-problem" : undefined} onChange={(event) => (setName(event.target.value), setProblem(null))} autoComplete="name" />
      </label>
      {problem ? (
        <p id="sign-problem" role="alert" className="text-sm font-medium text-destructive-foreground">
          {problem.words}
        </p>
      ) : null}
      <Button variant="primary" size="lg" className="min-h-13 w-full rounded-xl text-base" loading={busy} onClick={press}>
        <SignatureIcon aria-hidden /> Sign
      </Button>
      {declining ? (
        <div className="grid gap-3 border-t border-border pt-5">
          <label className="grid gap-2 text-sm">
            <span className="font-medium text-strong">Why are you declining? (optional)</span>
            <textarea className={cn(INPUT, "min-h-24 py-2.5")} value={reason} onChange={(event) => setReason(event.target.value)} />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="lg" loading={busy} onClick={() => run(() => decline({ token, reason: reason || undefined }))}>
              Decline to sign
            </Button>
            <Button variant="ghost" size="lg" disabled={busy} onClick={() => setDeclining(false)}>
              Never mind
            </Button>
          </div>
        </div>
      ) : (
        <button type="button" className="min-h-11 justify-self-center text-sm font-medium text-muted-foreground underline underline-offset-3 hover:text-strong" onClick={() => setDeclining(true)}>
          I don&apos;t want to sign this
        </button>
      )}
    </section>
  );
}
