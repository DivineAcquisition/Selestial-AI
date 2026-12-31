"use client";

/**
 * The last question of a new account, by email or with Google: a mobile number, then the code texted to it. The sign-in
 * service sends and checks the code. The account is made when the code is right, never before.
 */
import { useAuth, useSignUp } from "@clerk/nextjs";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { YourLine } from "@/components/art/arrive";
import { CodeField, Notice, QuietButton, SubmitButton, TextField, useCooldown } from "@/components/auth/fields";
import { goOn, useNext } from "@/components/auth/flow";
import { AuthAction, AuthLink, AuthShell } from "@/components/auth/shell";
import { phoneProblemOf, type AuthProblem } from "@/lib/auth/errors";
import { onlyPhoneLeft, phoneToSend, phoneToShow } from "@/lib/auth/phone";
import { AUTH, withNext } from "@/lib/auth/routes";

export function PhoneScreen() {
  const router = useRouter();
  const next = useNext();
  const { signUp } = useSignUp();
  const { isLoaded, isSignedIn } = useAuth();
  const [typed, setTyped] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [asking, setAsking] = useState<"number" | "code" | null>(null);
  const [busy, setBusy] = useState(false);
  const [entering, setEntering] = useState(false);
  const [problem, setProblem] = useState<AuthProblem | null>(null);
  const [resent, setResent] = useState(false);
  const cooldown = useCooldown("selestial.signup.phone", 30);
  const pending = Boolean(signUp?.id) && signUp?.status === "missing_requirements";
  const ready = pending && onlyPhoneLeft(signUp);
  const given = signUp?.phoneNumber ?? null;
  // After a reload the number is already with the service: go on to its code, where a new one can be asked for.
  const step = asking ?? (given ? "code" : "number");
  const number = typed ?? (given ? phoneToShow(given) : "");
  // Someone who came with Google was asked for less before this.
  const stops = signUp && !signUp.hasPassword ? 3 : 5;
  const unconfirmedEmail = pending && (signUp?.unverifiedFields ?? []).includes("email_address");

  useEffect(() => {
    if (unconfirmedEmail) router.replace(withNext(AUTH.checkEmail, next));
  }, [unconfirmedEmail, next, router]);

  const fail = (error: unknown) => {
    setProblem(phoneProblemOf(error));
    setBusy(false);
    setEntering(false);
  };

  async function send(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !signUp || !ready) return;
    const phoneNumber = phoneToSend(number);
    if (!phoneNumber) return setProblem({ message: "Enter a mobile number with its area code.", field: "phone", kind: "unknown" });
    setBusy(true);
    setProblem(null);
    setResent(false);
    // Stay on the number until its code is on the way: a refusal belongs beside it.
    setAsking("number");
    const { error } = await signUp.update({ phoneNumber });
    if (error) return fail(error);
    const sent = await signUp.verifications.sendPhoneCode();
    if (sent.error) return fail(sent.error);
    cooldown.start();
    setCode("");
    setAsking("code");
    setBusy(false);
  }

  async function confirm(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !signUp) return;
    setBusy(true);
    setProblem(null);
    setResent(false);
    const { error } = await signUp.verifications.verifyPhoneCode({ code });
    if (error) return fail(error);
    if (signUp.status !== "complete") {
      setProblem({ message: "Your number is confirmed, but the account could not be finished. Start again from the sign-up page.", kind: "setup" });
      setBusy(false);
      return;
    }
    setEntering(true);
    const { error: failure } = await signUp.finalize({ navigate: goOn(router, withNext(AUTH.verify, next)) });
    if (failure) return fail(failure);
    setBusy(false);
  }

  async function resend() {
    if (!signUp || cooldown.left > 0 || busy) return;
    setProblem(null);
    setResent(false);
    const { error } = await signUp.verifications.sendPhoneCode();
    if (error) return setProblem(phoneProblemOf(error));
    cooldown.start();
    setResent(true);
  }

  if (isLoaded && isSignedIn && !entering) {
    return (
      <AuthShell eyebrow="Confirm your phone" title="You are already signed in" art={<YourLine stops={stops} at={stops} />}>
        <QuietButton onClick={() => router.replace(withNext(AUTH.callback, next))}>Continue</QuietButton>
      </AuthShell>
    );
  }

  if (signUp && !ready && !unconfirmedEmail && !busy && !entering) {
    return (
      <AuthShell
        eyebrow="Confirm your phone"
        title="There is nothing to confirm here"
        lead="This page finishes a sign-up in the browser where it was started. If the sign-up was left too long, start again. If you already have an account, sign in."
        art={<YourLine stops={stops} at={stops - 1} stopped />}
      >
        <div className="grid gap-3">
          <QuietButton onClick={() => router.push(withNext(AUTH.signup, next))}>Start again</QuietButton>
          <QuietButton onClick={() => router.push(withNext(AUTH.login, next))}>Sign in</QuietButton>
        </div>
      </AuthShell>
    );
  }

  const art = <YourLine stops={stops} at={entering ? stops : stops - 1} running={busy} stopped={problem !== null} />;

  if (step === "number") {
    const fieldError = problem?.field === "phone" ? problem.message : null;
    return (
      <AuthShell
        eyebrow="Confirm your phone"
        title="What’s your mobile number?"
        lead="We’ll text you a code to confirm it."
        art={art}
        status={busy ? "Sending the code" : ""}
        screen="number"
        below={
          <>
            Already have an account? <AuthLink href={withNext(AUTH.login, next)}>Sign in</AuthLink>
          </>
        }
      >
        <form onSubmit={(event) => void send(event).catch(fail)} className="grid gap-4" noValidate>
          <TextField
            label="Mobile number"
            type="tel"
            name="tel"
            value={number}
            onChange={(event) => setTyped(event.target.value)}
            autoComplete="tel"
            inputMode="tel"
            maxLength={30}
            required
            autoFocus
            disabled={busy}
            hint="Message and data rates may apply."
            error={fieldError}
          />
          {problem && !fieldError ? <Notice tone="error">{problem.message}</Notice> : null}
          <SubmitButton busy={busy} busyLabel="Sending the code" disabled={!ready || number.trim() === ""} needs={number.trim() === "" ? "Enter your mobile number to continue." : null}>
            Text me a code
          </SubmitButton>
        </form>
      </AuthShell>
    );
  }

  const codeError = problem?.field === "code" ? problem.message : null;
  return (
    <AuthShell
      eyebrow="Confirm your phone"
      title="Check your phone."
      lead={
        given ? (
          <>
            We texted a six-digit code to <span className="inline-block font-semibold whitespace-nowrap text-[#211a35]">{phoneToShow(given)}</span>.
          </>
        ) : (
          "Loading your sign-up."
        )
      }
      art={art}
      status={entering ? "Signing you in" : busy ? "Checking the code" : ""}
      screen="code"
      below={
        <>
          Wrong number?{" "}
          <AuthAction
            onClick={() => {
              setProblem(null);
              setAsking("number");
            }}
          >
            Use a different one
          </AuthAction>
        </>
      }
    >
      <form onSubmit={(event) => void confirm(event).catch(fail)} className="grid gap-4" noValidate>
        <CodeField value={code} onChange={setCode} error={codeError} autoFocus disabled={busy || entering || !ready} hint="It can take a minute to arrive." />
        {problem && !codeError ? <Notice tone="error">{problem.message}</Notice> : null}
        {resent && !problem ? <Notice tone="success">A new code is on its way.</Notice> : null}
        <SubmitButton busy={busy || entering} busyLabel={entering ? "Signing you in" : "Checking"} disabled={code.length !== 6 || !ready} needs={code.length !== 6 ? "Enter all 6 digits to continue." : null}>
          Confirm phone
        </SubmitButton>
        <QuietButton plain onClick={() => void resend().catch(fail)} disabled={cooldown.left > 0 || busy || entering || !ready}>
          {cooldown.left > 0 ? `Send a new code in ${cooldown.left}s` : "Send a new code"}
        </QuietButton>
      </form>
    </AuthShell>
  );
}
