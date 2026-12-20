/**
 * Sign-in with the same Clerk application as the web app for this backend. Email and password, a one-time email
 * code, or Google. A new device may be asked to confirm with an email code (Clerk's client trust). Accounts are
 * created on the web: this backend's Clerk application only admits people the company invited.
 */
import { useSignIn, useSSO } from "@clerk/expo";
import { useState } from "react";
import { Image, KeyboardAvoidingView, Platform, StyleSheet, View } from "react-native";

import { Button, Field, Notice, PageHeader, Screen, T } from "../components/ui";
import { CONFIG } from "../lib/env";
import { space, useTheme } from "../lib/theme";

type Step = "start" | "password" | "code" | "trust" | "second";

function clerkWords(error: unknown): string {
  const first = (error as { errors?: { longMessage?: string; message?: string }[] } | null)?.errors?.[0];
  const text = first?.longMessage ?? first?.message ?? (error instanceof Error ? error.message : "");
  return text || "That didn't work. Check the details and try again.";
}

/** A hairline with "or" in the middle, between the email ways in and Google. */
function OrLine() {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: space.md }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={{ flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: theme.color.line }} />
      <T variant="meta" faint>
        or
      </T>
      <View style={{ flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: theme.color.line }} />
    </View>
  );
}

export default function SignIn() {
  const { signIn, fetchStatus } = useSignIn();
  const { startSSOFlow } = useSSO();
  const [step, setStep] = useState<Step>("start");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const fetching = busy || fetchStatus === "fetching";
  const theme = useTheme();

  const after = async () => {
    // Clerk's sign-in status decides what comes next; the session is only set once it's complete.
    switch (signIn.status) {
      case "complete": {
        const { error: finalizeError } = await signIn.finalize();
        if (finalizeError) setError(clerkWords(finalizeError));
        return;
      }
      case "needs_client_trust": {
        const { error: sendError } = await signIn.mfa.sendEmailCode();
        if (sendError) setError(clerkWords(sendError));
        else {
          setCode("");
          setStep("trust");
        }
        return;
      }
      case "needs_second_factor":
        setCode("");
        setStep("second");
        await signIn.mfa.sendEmailCode();
        return;
      default:
        setError("This account needs a step the app can't do yet. Finish signing in on the web, then try again.");
    }
  };

  const guard = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (caught) {
      setError(clerkWords(caught));
    } finally {
      setBusy(false);
    }
  };

  const withPassword = () =>
    guard(async () => {
      const { error: passwordError } = await signIn.password({ emailAddress: email.trim(), password });
      if (passwordError) return setError(clerkWords(passwordError));
      await after();
    });

  const sendCode = () =>
    guard(async () => {
      const { error: sendError } = await signIn.emailCode.sendCode({ emailAddress: email.trim() });
      if (sendError) return setError(clerkWords(sendError));
      setCode("");
      setStep("code");
    });

  const verify = () =>
    guard(async () => {
      const result = step === "code" ? await signIn.emailCode.verifyCode({ code: code.trim() }) : await signIn.mfa.verifyEmailCode({ code: code.trim() });
      if (result.error) return setError(clerkWords(result.error));
      await after();
    });

  const google = () =>
    guard(async () => {
      const result = await startSSOFlow({ strategy: "oauth_google" });
      if (result.createdSessionId && result.setActive) await result.setActive({ session: result.createdSessionId });
      else if (result.authSessionResult?.type !== "cancel" && result.authSessionResult?.type !== "dismiss") setError("Google didn't finish signing you in. If you're new, accept your invitation on the web first.");
    });

  const restart = async () => {
    await signIn.reset();
    setStep("start");
    setCode("");
    setPassword("");
    setError(null);
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Screen edges={["top", "bottom"]}>
        <View style={{ alignItems: "flex-start", gap: space.xl, marginTop: space.xxl }}>
          <Image source={theme.dark ? require("../../assets/images/logo-white.png") : require("../../assets/images/logo-violet.png")} style={{ width: 124, height: 30, resizeMode: "contain" }} accessibilityLabel="Selestial" />
          <PageHeader
            title={step === "trust" || step === "second" ? "Confirm it's you" : "Sign in"}
            lead={
              step === "code"
                ? `We sent a 6-digit code to ${email.trim()}.`
                : step === "trust" || step === "second"
                  ? "This phone is new to your account. Enter the code we just emailed you."
                  : "Use the email your company invited, the same sign-in as the Selestial web app."
            }
          />
        </View>
        {error ? <Notice tone="danger" title={error} /> : null}
        {step === "start" || step === "password" ? (
          <>
            <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" autoComplete="email" keyboardType="email-address" textContentType="username" inputMode="email" />
            {step === "password" ? (
              <>
                <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete="current-password" textContentType="password" onSubmitEditing={withPassword} />
                <Button title="Sign in" onPress={withPassword} busy={fetching} disabled={!email.trim() || !password} />
                <Button title="Email me a code instead" variant="ghost" onPress={sendCode} disabled={fetching || !email.trim()} />
              </>
            ) : (
              <>
                <Button title="Email me a code" onPress={sendCode} busy={fetching} disabled={!email.includes("@")} />
                <Button title="Use my password" variant="outline" onPress={() => setStep("password")} disabled={fetching} />
              </>
            )}
            <OrLine />
            <Button title="Continue with Google" variant="outline" icon="logo-google" onPress={google} disabled={fetching} />
          </>
        ) : (
          <>
            <Field label="Code" value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="one-time-code" textContentType="oneTimeCode" maxLength={8} onSubmitEditing={verify} />
            <Button title="Continue" onPress={verify} busy={fetching} disabled={code.trim().length < 6} />
            <Button title="Start over" variant="ghost" onPress={() => void restart()} disabled={fetching} />
          </>
        )}
        <T variant="support" faint>
          New to Selestial? Accept the invitation your company sent{CONFIG.webOrigin ? ` on ${new URL(CONFIG.webOrigin).host}` : " on the web"}, then sign in here. {CONFIG.appEnv === "development" ? "Development build: test accounts only." : "Preview build."}
        </T>
      </Screen>
    </KeyboardAvoidingView>
  );
}
