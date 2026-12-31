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
import { AUTH, inviteTokenIn, withNext } from "@/lib/auth/routes";

type Stage = "password" | "second";
type SecondFactor = "email_code" | "totp" | "phone_code" | "backup_code";

const REASONS: Record<string, string> = {
  session: "Your session ended. Sign in again to pick up where you left off.",
  signed_out: "You are signed out.",
  password: "Your password was updated. Sign in with the new one.",
  google: "Signing in with Google didn’t finish. Try again, or sign in with your email and password.",
};

export function LoginScreen({ google = false }: { google?: boolean }) {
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

  // Back from Google with a second step still to do (a code on a new device): carry on from there.
  useEffect(() => {
    if (resumed.current || reason !== "google" || !signIn) return;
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
          <SubmitButton busy={busy || entering} busyLabel={entering ? "Opening your workspace" : "Checking"} disabled={factor === "backup_code" ? code.length === 0 : code.length !== 6} needs={factor === "backup_code" ? (code.length === 0 ? "Enter a backup code to continue." : null) : code.length !== 6 ? "Enter all 6 digits to continue." : null}>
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
        <SubmitButton busy={busy || entering} busyLabel={entering ? "Opening your workspace" : "Signing in"} disabled={!signIn || email.trim() === "" || password === ""} needs={email.trim() === "" ? (password === "" ? "Enter your email and password to sign in." : "Enter your email to sign in.") : password === "" ? "Enter your password to sign in." : null}>
          Sign in
        </SubmitButton>
        {google ? (
          <>
            <OrDivider />
            <GoogleButton mode="signin" next={next} disabled={busy || entering} onStart={() => setProblem(null)} onProblem={setProblem} />
          </>
        ) : null}
      </form>
    </AuthShell>
  );
}
