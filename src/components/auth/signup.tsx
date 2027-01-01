"use client";

import { useAuth, useSignUp, useUser } from "@clerk/nextjs";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";

import { LooseEnd, YourLine } from "@/components/art/arrive";

import { CodeField, ConsentField, Notice, PasswordField, QuietButton, Requirements, SubmitButton, TextField, useCooldown } from "@/components/auth/fields";
import { enter, goOn, useNext, useSkipWhenSignedIn } from "@/components/auth/flow";
import { GoogleButton, GoogleChoice, OrDivider } from "@/components/auth/google";
import { AuthAction, AuthLink, AuthShell } from "@/components/auth/shell";
import { problemOf, type AuthProblem } from "@/lib/auth/errors";
import { birthDateProblem, todayIso } from "@/lib/auth/birth";
import { meets, nameProblem, requirements, splitName, type PasswordPolicy } from "@/lib/auth/password";
import { asksPhone, onlyPhoneLeft } from "@/lib/auth/phone";
import { AUTH, inviteTokenIn, withNext } from "@/lib/auth/routes";
import { keepFirstRequest } from "@/lib/app/first-request";

/** What sign-up collects; the phone number is asked after the email is confirmed (phone.tsx). If the sign-in service asks for anything else, the screen says setup is unfinished. */
const COLLECTED = new Set(["email_address", "password", "first_name", "last_name", "legal_accepted", "phone_number"]);

/** A sign-up that continues to Selestial Partners (/partners/join sends people here with next=/partners/...): no company is set up. */
function forPartners(next: string | null | undefined): boolean {
  return typeof next === "string" && (next === "/partners" || next.startsWith("/partners/") || next.startsWith("/partners?"));
}

/** What a new account is made of, one to a screen: an email, a password, and who they are. The code from the email is the fourth stop, and the phone the fifth when the sign-in service asks for one. */
const PARTS = ["email", "password", "you"] as const;
type Part = (typeof PARTS)[number];
const stopsWith = (phone: boolean) => (phone ? 5 : 4);
const partInUrl = (): Part => PARTS.find((part) => `#${part}` === window.location.hash) ?? "email";

/**
 * Creating an account: three short questions, then the account is made with all of them at once, so nothing exists until
 * the last button is pressed. Google answers the first two; the date of birth and the agreement are always the person's own.
 */
export function SignupScreen({ policy, google = false, phone = false }: { policy: PasswordPolicy | null; google?: boolean; /** A confirmed phone number is asked for at the end. */ phone?: boolean }) {
  const stops = stopsWith(phone);
  const router = useRouter();
  const next = useNext();
  const { signUp } = useSignUp();
  const [part, setPart] = useState<Part>("email");
  const [withGoogle, setWithGoogle] = useState(false);
  const [name, setName] = useState("");
  const [nameTouched, setNameTouched] = useState(false);
  const [email, setEmail] = useState("");
  const [birth, setBirth] = useState("");
  const [birthTouched, setBirthTouched] = useState(false);
  const [password, setPassword] = useState("");
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<AuthProblem | null>(null);
  // "What would you like your team to accomplish?" asked on the public site arrives as ?ask=; setup offers it back.
  useEffect(() => keepFirstRequest(new URLSearchParams(window.location.search).get("ask")), []);
  // The browser's own Back button goes one question back. What was typed stays; a reload starts from the first.
  useEffect(() => {
    const onPop = () => setPart(partInUrl());
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  useSkipWhenSignedIn(!busy, next);
  const invited = inviteTokenIn(next) !== null;
  const partner = !invited && forPartners(next);
  const birthProblem = birthDateProblem(birth);
  const nameMissing = nameProblem(name);
  const emailGiven = /^\S+@\S+\.\S+$/.test(email.trim());

  function show(to: Part) {
    window.history.pushState(null, "", `${window.location.pathname}${window.location.search}#${to}`);
    setPart(to);
  }
  /** A refusal is shown beside the answer it is about, wherever that was asked. */
  function refuse(found: AuthProblem) {
    setProblem(found);
    if (found.field === "email" || found.kind === "exists") show("email");
    else if (found.field === "password") show("password");
  }

  async function create() {
    if (busy || !signUp || !agreed || birthProblem !== null || nameMissing !== null) return;
    setBusy(true);
    setProblem(null);
    const { firstName, lastName } = splitName(name);
    // The agreement is sent with the account, so the sign-in service records when it was given.
    const { error } = await signUp.password({ emailAddress: email.trim(), password, firstName, lastName, legalAccepted: true, unsafeMetadata: { dateOfBirth: birth } });
    if (error) {
      refuse(problemOf(error));
      setBusy(false);
      return;
    }
    const extra = signUp.missingFields.filter((field) => !COLLECTED.has(field) && field !== "protect_check");
    if (extra.length === 0 && signUp.missingFields.some((field) => field === "protect_check")) {
      setProblem({ message: "The security check could not be completed. Reload the page and try again.", kind: "unknown" });
      setBusy(false);
      return;
    }
    if (extra.length > 0) {
      setProblem({ message: "We couldn’t create your account just now. Nothing was created. Please try again later.", kind: "setup" });
      await signUp.reset();
      setBusy(false);
      return;
    }
    if (signUp.status === "complete") {
      const failure = await enter(signUp, router, next);
      if (failure) setProblem(problemOf(failure));
      setBusy(false);
      return;
    }
    const sent = await signUp.verifications.sendEmailCode();
    if (sent.error) {
      setProblem(problemOf(sent.error));
      setBusy(false);
      return;
    }
    router.push(withNext(AUTH.checkEmail, next));
  }

  const fail = (error: unknown) => {
    setProblem(problemOf(error));
    setBusy(false);
  };

  const emailError = problem?.field === "email" ? problem.message : null;
  const passwordError = problem?.field === "password" ? problem.message : null;
  const other = problem && !emailError && !passwordError ? <Notice tone="error">{problem.message}</Notice> : null;
  // Asked for a later question with nothing before it (a kept address, a reload): start where the answers do.
  const at: Part = part === "email" || (!withGoogle && !emailGiven) ? "email" : part === "you" && !withGoogle && !meets(policy, password) ? "password" : part;

  if (at === "email") {
    return (
      <AuthShell
        eyebrow="Create account"
        title={invited ? "Create your account to join." : partner ? "Become a Selestial Partner." : "Let’s get you a team."}
        lead={invited ? "Use the email your invitation was sent to." : partner ? "Start with your email. You’ll apply next." : "First, your email."}
        art={<YourLine stops={stops} at={0} stopped={problem !== null} />}
        screen="email"
        below={
          <>
            Already have an account? <AuthLink href={withNext(AUTH.login, next)}>Sign in</AuthLink>
          </>
        }
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!emailGiven) return;
            setWithGoogle(false);
            setProblem(null);
            show("password");
          }}
          className="grid gap-4"
          noValidate
        >
          <TextField label="Work email" type="email" name="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" inputMode="email" autoCapitalize="none" spellCheck={false} required autoFocus error={emailError} />
          {other}
          {problem?.kind === "exists" ? (
            <p className="text-sm text-muted-foreground">
              <AuthLink href={withNext(AUTH.login, next)}>Sign in</AuthLink> or <AuthLink href={AUTH.forgot}>reset your password</AuthLink>.
            </p>
          ) : null}
          <SubmitButton busy={false} busyLabel="Continue" disabled={!emailGiven} hint="Enter your work email to continue.">
            Continue
          </SubmitButton>
          {google ? (
            <>
              <OrDivider />
              <GoogleChoice
                onClick={() => {
                  setWithGoogle(true);
                  setProblem(null);
                  show("you");
                }}
              />
            </>
          ) : null}
        </form>
      </AuthShell>
    );
  }

  if (at === "password") {
    const rows = policy ? requirements(policy, password) : null;
    return (
      <AuthShell
        eyebrow="Create account"
        title="Pick a password."
        lead={<>For <span className="inline-block max-w-full font-semibold break-words text-[#211a35]">{email.trim()}</span></>}
        art={<YourLine stops={stops} at={1} stopped={problem !== null} />}
        screen="password"
        below={<AuthAction onClick={() => window.history.back()}>Back</AuthAction>}
      >
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (!meets(policy, password)) return;
            setProblem(null);
            show("you");
          }}
          className="grid gap-4"
          noValidate
        >
          {/* Lets a password manager file the new password under the right account. */}
          <input type="email" name="email" autoComplete="username" value={email.trim()} readOnly hidden />
          <PasswordField
            label="Password"
            name="new-password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete="new-password"
            required
            autoFocus
            error={passwordError}
            hint={rows ? <Requirements rows={rows} extra={policy?.refusesBreached ? "Not one from a known data breach." : undefined} /> : undefined}
          />
          {other}
          <SubmitButton busy={false} busyLabel="Continue" disabled={!meets(policy, password)} hint="Meet the password rules to continue.">
            Continue
          </SubmitButton>
        </form>
      </AuthShell>
    );
  }

  const ready = agreed && birthProblem === null;
  return (
    <AuthShell
      eyebrow="Create account"
      title={withGoogle ? "Before you go to Google." : "And who are you?"}
      lead={withGoogle ? "Two things Google can’t answer for you." : undefined}
      art={<YourLine stops={withGoogle ? (phone ? 3 : 2) : stops} at={withGoogle ? 0 : 2} running={busy} stopped={problem !== null} />}
      status={busy ? "Creating your account" : ""}
      screen="you"
      below={<AuthAction onClick={() => window.history.back()}>Back</AuthAction>}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setBirthTouched(true);
          if (!withGoogle) void create().catch(fail);
        }}
        className="grid gap-4"
        noValidate
      >
        {withGoogle ? null : <TextField label="Full name" name="name" value={name} onChange={(event) => setName(event.target.value)} onBlur={() => setNameTouched(name.trim() !== "")} autoComplete="name" required autoFocus maxLength={120} error={nameTouched ? nameMissing : null} />}
        <TextField
          label="Date of birth"
          type="date"
          name="bday"
          value={birth}
          onChange={(event) => setBirth(event.target.value)}
          onBlur={() => setBirthTouched(true)}
          autoComplete="bday"
          max={todayIso()}
          required
          autoFocus={withGoogle}
          hint="You need to be 18 or older."
          error={birthTouched ? birthProblem : null}
        />
        <ConsentField checked={agreed} onChange={setAgreed} disabled={busy} />
        {other}
        {/* Where the sign-in service draws its bot check (CAPTCHA) when it needs one. Empty otherwise. */}
        <div id="clerk-captcha" data-cl-theme="light" data-cl-size="flexible" />
        {withGoogle ? (
          <GoogleButton mode="signup" next={next} dateOfBirth={birth} disabled={!ready} onStart={() => setProblem(null)} onProblem={setProblem} />
        ) : (
          <SubmitButton busy={busy} busyLabel="Creating your account" disabled={!signUp || nameMissing !== null || !ready} hint={name.trim() === "" ? "Enter your name to continue." : nameMissing ? "Add your last name to continue." : birthProblem ? "Enter a date of birth to continue." : !agreed ? "Agree to the terms to continue." : undefined}>
            Create account
          </SubmitButton>
        )}
      </form>
    </AuthShell>
  );
}

/** The screen after sign-up: the address the code went to, the code itself, and a way to get another. */
export function CheckEmailScreen() {
  const router = useRouter();
  const next = useNext();
  const { signUp } = useSignUp();
  const { isLoaded, isSignedIn } = useAuth();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [entering, setEntering] = useState(false);
  const [problem, setProblem] = useState<AuthProblem | null>(null);
  const [resent, setResent] = useState(false);
  const cooldown = useCooldown("selestial.signup.code", 30);
  const address = signUp?.emailAddress ?? null;
  const pending = Boolean(signUp?.id) && signUp?.status === "missing_requirements" && address !== null;
  const stops = stopsWith(asksPhone(signUp));
  // The email is confirmed already (a reload, the Back button): the phone is what is left.
  const phoneNext = pending && !busy && onlyPhoneLeft(signUp);
  useEffect(() => {
    if (phoneNext) router.replace(withNext(AUTH.phone, next));
  }, [phoneNext, next, router]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !signUp) return;
    setBusy(true);
    setProblem(null);
    setResent(false);
    const { error } = await signUp.verifications.verifyEmailCode({ code });
    if (error) {
      setProblem(problemOf(error));
      setBusy(false);
      return;
    }
    if (signUp.status !== "complete" && onlyPhoneLeft(signUp)) {
      router.replace(withNext(AUTH.phone, next));
      return;
    }
    if (signUp.status !== "complete") {
      setProblem({ message: "Your email is confirmed, but the account could not be finished. Start again from the sign-up page.", kind: "setup" });
      setBusy(false);
      return;
    }
    setEntering(true);
    const { error: failure } = await signUp.finalize({ navigate: goOn(router, withNext(AUTH.verify, next)) });
    if (failure) {
      setEntering(false);
      setProblem(problemOf(failure));
    }
    setBusy(false);
  }

  async function resend() {
    if (!signUp || cooldown.left > 0 || busy) return;
    setProblem(null);
    const { error } = await signUp.verifications.sendEmailCode();
    if (error) return setProblem(problemOf(error));
    cooldown.start();
    setResent(true);
  }

  if (isLoaded && isSignedIn && !entering) {
    return (
      <AuthShell eyebrow="Confirm your email" title="You are already signed in" art={<YourLine stops={stops} at={stops} />}>
        <QuietButton onClick={() => router.replace(withNext(AUTH.callback, next))}>Continue</QuietButton>
      </AuthShell>
    );
  }

  if (signUp && !pending && !entering) {
    return (
      <AuthShell
        eyebrow="Confirm your email"
        title="There is nothing to confirm here"
        lead="A code can only be entered in the browser where the account was started. If you opened this page somewhere else, or the sign-up was left too long, start again. If you already confirmed your email, sign in."
        art={<YourLine stops={stops} at={3} stopped />}
      >
        <div className="grid gap-3">
          <QuietButton onClick={() => router.push(withNext(AUTH.signup, next))}>Start again</QuietButton>
          <QuietButton onClick={() => router.push(withNext(AUTH.login, next))}>Sign in</QuietButton>
        </div>
      </AuthShell>
    );
  }

  const fail = (error: unknown) => {
    setProblem(problemOf(error));
    setBusy(false);
    setEntering(false);
  };

  const fieldError = problem?.field === "code" ? problem.message : null;
  return (
    <AuthShell
      eyebrow="Confirm your email"
      title="Check your email."
      lead={
        address ? (
          <>
            We sent a six-digit code to <span className="inline-block max-w-full font-semibold break-words text-[#211a35]">{address}</span>.
          </>
        ) : (
          "Loading your sign-up."
        )
      }
      art={<YourLine stops={stops} at={entering ? stops : 3} running={busy} stopped={problem !== null} />}
      status={entering ? "Signing you in" : busy ? "Checking the code" : ""}
      below={
        <>
          Wrong address? <AuthLink href={withNext(AUTH.signup, next)}>Use a different email</AuthLink>
        </>
      }
    >
      <form onSubmit={(event) => void submit(event).catch(fail)} className="grid gap-4" noValidate>
        <CodeField value={code} onChange={setCode} error={fieldError} autoFocus disabled={busy || entering || !pending} hint="Not there? Check spam." />
        {problem && !fieldError ? <Notice tone="error">{problem.message}</Notice> : null}
        {resent && !problem ? <Notice tone="success">A new code is on its way. Earlier codes no longer work.</Notice> : null}
        <SubmitButton busy={busy || entering} busyLabel={entering ? "Signing you in" : "Checking"} disabled={code.length !== 6 || !pending} hint="Enter the six-digit code to continue.">
          Confirm email
        </SubmitButton>
        <QuietButton plain onClick={() => void resend().catch(fail)} disabled={cooldown.left > 0 || busy || entering || !pending}>
          {cooldown.left > 0 ? `Send a new code in ${cooldown.left}s` : "Send a new code"}
        </QuietButton>
      </form>
    </AuthShell>
  );
}

const LINK_RESULT: Record<string, { title: string; body: string; ok: boolean }> = {
  verified: { title: "Your email is confirmed", body: "This address now belongs to your account.", ok: true },
  expired: { title: "That link has expired", body: "Confirmation links stop working after a while. Ask for a new one from the page where you started.", ok: false },
  failed: { title: "That link did not work", body: "It may have been used already or copied incompletely. Ask for a new one from the page where you started.", ok: false },
  client_mismatch: { title: "Open the link in the same browser", body: "For your safety, a confirmation link works only in the browser where it was requested. Open it there, or ask for a new one.", ok: false },
};

/** The result of confirming an email: after a code on the last screen, or from a link in a message. */
export function VerifyScreen() {
  const router = useRouter();
  const next = useNext();
  const params = useSearchParams();
  const { isLoaded, isSignedIn } = useAuth();
  const { user } = useUser();
  const phoned = user?.primaryPhoneNumber?.verification?.status === "verified";
  const stops = stopsWith(phoned);
  const confirmed = phoned ? "Your email and phone are confirmed." : "Your email is confirmed.";
  const invited = inviteTokenIn(next) !== null;
  const partner = !invited && forPartners(next);
  const linked = LINK_RESULT[params.get("__clerk_status") ?? ""] ?? null;

  if (!isLoaded) {
    return (
      <AuthShell eyebrow="Confirm your email" title="One moment" art={<YourLine stops={stops} at={stops} />}>
        <p className="text-sm text-muted-foreground" role="status">
          Confirming your session.
        </p>
      </AuthShell>
    );
  }
  if (linked && !linked.ok) {
    return (
      <AuthShell eyebrow="Confirm your email" title={linked.title} lead={linked.body} art={<LooseEnd />}>
        <div className="grid gap-3">
          <QuietButton onClick={() => router.push(isSignedIn ? "/app/settings" : withNext(AUTH.login, next))}>{isSignedIn ? "Go to security settings" : "Sign in"}</QuietButton>
        </div>
      </AuthShell>
    );
  }
  if (isSignedIn) {
    return (
      <AuthShell eyebrow="Confirm your email" title="You’re in." lead={`${confirmed} ${invited ? "Go back to your invitation to join the company." : partner ? "Next, apply to Selestial Partners." : "Next, your company."}`} art={<YourLine stops={stops} at={stops} />}>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            router.replace(withNext(AUTH.callback, next));
          }}
        >
          <SubmitButton busy={false} busyLabel="Opening">
            {invited ? "Go to my invitation" : partner ? "Continue to my partner application" : "Set up my workspace"}
          </SubmitButton>
        </form>
      </AuthShell>
    );
  }
  return (
    <AuthShell
      eyebrow="Confirm your email"
      title={linked?.ok ? linked.title : "There is nothing to confirm here"}
      lead={linked?.ok ? "Sign in to continue." : "If you were creating an account, go back to the code screen in the browser where you started. If your email is already confirmed, sign in."}
      art={linked?.ok ? <YourLine stops={stops} at={stops} /> : <LooseEnd />}
    >
      <div className="grid gap-3">
        <QuietButton onClick={() => router.push(withNext(AUTH.login, next))}>Sign in</QuietButton>
        {linked?.ok ? null : <QuietButton onClick={() => router.push(withNext(AUTH.checkEmail, next))}>Enter my code</QuietButton>}
      </div>
    </AuthShell>
  );
}
