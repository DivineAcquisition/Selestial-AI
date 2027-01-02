"use client";

import { useSignIn } from "@clerk/nextjs";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";

import { CodeField, Notice, PasswordField, QuietButton, SubmitButton, TextField, useCooldown } from "@/components/auth/fields";
import { enter, useNext, useSkipWhenSignedIn } from "@/components/auth/flow";
import { GoogleButton, OrDivider } from "@/components/auth/google";
import { TeamGathers } from "@/components/art/arrive";
import { AuthAction, AuthLink, AuthShell } from "@/components/auth/shell";
import { problemOf, type AuthProblem } from "@/lib/auth/errors";
import { AUTH, inviteTokenIn, withNext, withParam } from "@/lib/auth/routes";

type Stage = "password" | "second" | "sso" | "emailed";
type SecondFactor = "email_code" | "totp" | "phone_code" | "backup_code";

const REASONS: Record<string, string> = {
  session: "Your session ended. Sign in again to pick up where you left off.",
  signed_out: "You are signed out.",
  password: "Your password was updated. Sign in with the new one.",
  sso: "Your company’s sign-in didn’t finish. Try again, or ask the person who runs it.",
  google: "Signing in with Google didn’t finish. Try again, or sign in with your email and password.",
};

export function LoginScreen({ google = false, sso = false }: { google?: boolean; /** Some company has single sign-on, so the way to it is shown. */ sso?: boolean }) {
  const router = useRouter();
  const next = useNext();
  const reason = useSearchParams().get("reason");
  const { signIn, fetchStatus } = useSignIn();
  const [stage, setStage] = useState<Stage>("password");
  const [factor, setFactor] = useState<SecondFactor>("email_code");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [entering, setEntering] = useState(false);
  const [problem, setProblem] = useState<AuthProblem | null>(null);
  const cooldown = useCooldown("selestial.signin.code", 30);
  const alreadyIn = useSkipWhenSignedIn(!busy && !entering, next);
  const invited = inviteTokenIn(next) !== null;
  const resumed = useRef(false);

  // Back from Google, or a company's own sign-in, with a second step still to do (a code on a new device): carry on from there.
  useEffect(() => {
    if (resumed.current || (reason !== "google" && reason !== "sso") || !signIn) return;
    if (signIn.status !== "needs_second_factor" && signIn.status !== "needs_client_trust") return;
    resumed.current = true;
    void advance().catch(fail);
  });

  /** Reads where the sign-in stands and does the next thing. Nothing moves on until the session is real. */
  async function advance() {
    if (!signIn) return;
    if (signIn.status === "complete") {
      setEntering(true);
      const error = await enter(signIn, router, next);
      if (error) {
        setEntering(false);
        setProblem(problemOf(error));
        return;
      }
      return;
    }
    if (signIn.status === "needs_second_factor" || signIn.status === "needs_client_trust") {
      const offered = signIn.supportedSecondFactors.map((row) => row.strategy as string);
      const pick: SecondFactor | null = offered.includes("email_code") ? "email_code" : offered.includes("totp") ? "totp" : offered.includes("phone_code") ? "phone_code" : offered.includes("backup_code") ? "backup_code" : null;
      if (!pick) {
        setProblem({ message: "This account needs a second step this screen cannot do yet. Contact your workspace owner.", kind: "setup" });
        return;
      }
      setFactor(pick);
      if (pick === "email_code") {
        const { error } = await signIn.mfa.sendEmailCode();
        if (error) return setProblem(problemOf(error));
        cooldown.start();
      } else if (pick === "phone_code") {
        const { error } = await signIn.mfa.sendPhoneCode();
        if (error) return setProblem(problemOf(error));
        cooldown.start();
      }
      setCode("");
      setStage("second");
      return;
    }
    if (signIn.status === "needs_new_password") {
      router.push(AUTH.forgot);
      return;
    }
    setProblem({ message: "That did not go through. Try again.", kind: "unknown" });
  }

  async function submitPassword(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !signIn) return;
    setBusy(true);
    setProblem(null);
    const { error } = await signIn.password({ emailAddress: email.trim(), password });
    if (error) {
      setProblem(problemOf(error));
    } else {
      await advance();
    }
    setBusy(false);
  }

  /** To the company's own sign-in, chosen by the domain of the address. It comes back to the same page Google does. */
  async function submitSso(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !signIn) return;
    setBusy(true);
    setProblem(null);
    const { error } = await signIn.sso({ strategy: "enterprise_sso", identifier: email.trim(), redirectUrl: withNext(AUTH.callback, next), redirectCallbackUrl: withParam(withNext(AUTH.sso, next), "via", "sso") });
    if (error) {
      const found = problemOf(error);
      setProblem(found.kind === "rate" || found.kind === "network" || found.kind === "locked" ? found : { message: "That address doesn’t use single sign-on. Check it, or sign in with your password.", field: "email", kind: "credentials" });
      setBusy(false);
    }
    // Otherwise the browser is already on its way there.
  }

  /** For the person a company keeps a way in for when its own sign-in stops working. Anyone else on that domain is refused by the service. */
  async function emailCode() {
    if (busy || !signIn || cooldown.left > 0) return;
    setBusy(true);
    setProblem(null);
    const { error } = await signIn.emailCode.sendCode({ emailAddress: email.trim() });
    if (error) {
      const found = problemOf(error);
      setProblem(found.kind === "rate" || found.kind === "network" || found.kind === "locked" ? found : { message: "We can’t send a code to that address. Sign in through your company, or ask the Owner.", kind: "credentials" });
    } else {
      cooldown.start();
      setCode("");
      setStage("emailed");
    }
    setBusy(false);
  }

  async function submitEmailed(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !signIn) return;
    setBusy(true);
    setProblem(null);
    const { error } = await signIn.emailCode.verifyCode({ code });
    if (error) setProblem(problemOf(error));
    else await advance();
    setBusy(false);
  }

  async function submitCode(event: React.FormEvent) {
    event.preventDefault();
    if (busy || !signIn) return;
    setBusy(true);
    setProblem(null);
    const result =
      factor === "email_code" ? await signIn.mfa.verifyEmailCode({ code }) : factor === "phone_code" ? await signIn.mfa.verifyPhoneCode({ code }) : factor === "totp" ? await signIn.mfa.verifyTOTP({ code }) : await signIn.mfa.verifyBackupCode({ code });
    if (result.error) {
      setProblem(problemOf(result.error));
    } else {
      await advance();
    }
    setBusy(false);
  }

  async function resend() {
    if (!signIn || cooldown.left > 0 || busy) return;
    setProblem(null);
    const { error } = factor === "phone_code" ? await signIn.mfa.sendPhoneCode() : await signIn.mfa.sendEmailCode();
    if (error) return setProblem(problemOf(error));
    cooldown.start();
  }

  /** Anything unexpected (a dropped connection mid-request, a failure inside the sign-in library) lands here. */
  const fail = (error: unknown) => {
    setProblem(problemOf(error));
    setBusy(false);
    setEntering(false);
  };

  const working = busy || fetchStatus === "fetching";
  // Each detail that is filled in connects one side of the team; being let in opens the mark.
  const emailGiven = /^\S+@\S+\.\S+$/.test(email.trim());
  const given = stage === "second" ? 2 : (((emailGiven ? 1 : 0) + (password !== "" ? 1 : 0)) as 0 | 1 | 2);
  const inside = entering || alreadyIn === true;
  const art = <TeamGathers given={given} running={working || inside} open={inside} />;
  const status = inside ? "Opening your workspace" : busy ? (stage === "second" ? "Checking the code" : "Checking your email and password") : "";

  if (stage === "sso" || stage === "emailed") {
    const back = <AuthAction onClick={() => (setStage("password"), setProblem(null), setCode(""))}>Sign in with a password</AuthAction>;
    if (stage === "emailed")
      return (
        <AuthShell eyebrow="Sign in" title="Check your email" lead={`We sent a six-digit code to ${email.trim()}.`} art={art} status={inside ? "Opening your workspace" : busy ? "Checking the code" : ""} screen="second" below={back}>
          <form onSubmit={(event) => void submitEmailed(event).catch(fail)} className="grid gap-4" noValidate>
            <CodeField value={code} onChange={setCode} error={problem?.field === "code" ? problem.message : null} autoFocus disabled={busy} />
            {problem && problem.field !== "code" ? <Notice tone="error">{problem.message}</Notice> : null}
            <SubmitButton busy={busy || entering} busyLabel={entering ? "Opening your workspace" : "Checking"} disabled={code.length !== 6} hint="Enter the six-digit code to continue.">
              Continue
            </SubmitButton>
            <QuietButton plain onClick={() => void emailCode().catch(fail)} disabled={cooldown.left > 0 || busy}>
              {cooldown.left > 0 ? `Send a new code in ${cooldown.left}s` : "Send a new code"}
            </QuietButton>
          </form>
        </AuthShell>
      );
    return (
      <AuthShell eyebrow="Sign in" title="Sign in through your company" lead="Use the account your company gave you." art={art} status={inside ? "Opening your workspace" : busy ? "Opening your company’s sign-in" : ""} screen="sso" below={back}>
        <form onSubmit={(event) => void submitSso(event).catch(fail)} className="grid gap-4" noValidate>
          <TextField label="Work email" type="email" name="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="username" inputMode="email" autoCapitalize="none" spellCheck={false} required autoFocus error={problem?.field === "email" ? problem.message : null} disabled={entering} />
          {problem && problem.field !== "email" ? <Notice tone="error">{problem.message}</Notice> : null}
          <SubmitButton busy={busy || entering} busyLabel="Opening your company’s sign-in" disabled={!signIn || !emailGiven} hint="Enter your work email to continue.">
            Continue
          </SubmitButton>
          <QuietButton plain onClick={() => void emailCode().catch(fail)} disabled={!emailGiven || busy}>
            Company sign-in not working? Email me a code
          </QuietButton>
        </form>
      </AuthShell>
    );
  }

  if (stage === "second") {
    const fieldError = problem?.field === "code" ? problem.message : null;
    return (
      <AuthShell
        eyebrow="Sign in"
        title="Confirm it is you"
        lead={factor === "totp" ? "Enter the six-digit code from your authenticator app." : factor === "backup_code" ? "Enter one of your backup codes." : factor === "phone_code" ? "We sent a six-digit code to your phone." : `We sent a six-digit code to ${email.trim()}.`}
        art={art}
        status={status}
        screen="second"
        below={
          <AuthAction onClick={() => (setStage("password"), setProblem(null), setPassword(""))}>Use a different account</AuthAction>
        }
      >
        <form onSubmit={(event) => void submitCode(event).catch(fail)} className="grid gap-4" noValidate>
          {factor === "backup_code" ? (
            <TextField label="Backup code" value={code} onChange={(event) => setCode(event.target.value.trim())} autoComplete="off" required autoFocus error={fieldError} />
          ) : (
            <CodeField value={code} onChange={setCode} error={fieldError} autoFocus disabled={busy} />
          )}
          {problem && !fieldError ? <Notice tone="error">{problem.message}</Notice> : null}
          <SubmitButton busy={busy || entering} busyLabel={entering ? "Opening your workspace" : "Checking"} disabled={factor === "backup_code" ? code.length === 0 : code.length !== 6} hint={factor === "backup_code" ? "Enter a backup code to continue." : "Enter the six-digit code to continue."}>
            Continue
          </SubmitButton>
          {factor === "email_code" || factor === "phone_code" ? (
            <QuietButton plain onClick={() => void resend().catch(fail)} disabled={cooldown.left > 0 || busy}>
              {cooldown.left > 0 ? `Send a new code in ${cooldown.left}s` : "Send a new code"}
            </QuietButton>
          ) : null}
        </form>
      </AuthShell>
    );
  }

  const emailError = problem?.field === "email" ? problem.message : null;
  const passwordError = problem?.field === "password" ? problem.message : null;
  return (
    <AuthShell
      eyebrow="Sign in"
      title="Welcome back."
      lead={invited ? "Sign in to accept your invitation." : undefined}
      art={art}
      status={status}
      screen="password"
      below={
        <>
          New here? <AuthLink href={withNext(AUTH.signup, next)}>Create an account</AuthLink>
        </>
      }
    >
      <form onSubmit={(event) => void submitPassword(event).catch(fail)} className="grid gap-4" noValidate>
        {reason && REASONS[reason] && !problem ? <Notice tone="info">{REASONS[reason]}</Notice> : null}
        <TextField label="Email" type="email" name="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="username" inputMode="email" autoCapitalize="none" spellCheck={false} required autoFocus error={emailError} disabled={entering} />
        <PasswordField
          label="Password"
          name="password"
          value={password}
          onChange={(event) => setPassword(event.target.value)}
          autoComplete="current-password"
          required
          error={passwordError}
          disabled={entering}
          trailing={
            <AuthLink href={AUTH.forgot} className="text-xs">
              Forgot password?
            </AuthLink>
          }
        />
        {problem && !emailError && !passwordError ? <Notice tone="error">{problem.message}</Notice> : null}
        <SubmitButton busy={busy || entering} busyLabel={entering ? "Opening your workspace" : "Signing in"} disabled={!signIn || email.trim() === "" || password === ""} hint={email.trim() === "" ? "Enter your email to continue." : password === "" ? "Enter your password to continue." : undefined}>
          Sign in
        </SubmitButton>
        {google ? (
          <>
            <OrDivider />
            <GoogleButton mode="signin" next={next} disabled={busy || entering} onStart={() => setProblem(null)} onProblem={setProblem} />
          </>
        ) : null}
        {sso ? (
          <QuietButton plain onClick={() => (setStage("sso"), setProblem(null))} disabled={busy || entering}>
            Use single sign-on
          </QuietButton>
        ) : null}
      </form>
    </AuthShell>
  );
}
