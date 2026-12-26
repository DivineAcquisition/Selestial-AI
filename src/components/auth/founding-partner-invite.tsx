"use client";

import { useAuth, useClerk, useUser } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import { useRouter } from "next/navigation";

import { QuietButton, SubmitButton } from "@/components/auth/fields";
import { LooseEnd, YourLine } from "@/components/art/arrive";
import { AuthAction, AuthShell } from "@/components/auth/shell";
import { FOUNDING_PARTNER_PATH } from "@/components/app/founding-partner/activate";
import { AFTER_SIGN_IN, AUTH, withNext } from "@/lib/auth/routes";

import { api } from "../../../convex/_generated/api";

const ENDED: Record<string, { title: string; body: string }> = {
  revoked: { title: "This invitation was withdrawn", body: "If you think that's a mistake, reply to the invitation email and we'll sort it out." },
  ended: { title: "This Founding Partner access has ended", body: "Sign in to choose a plan in Plan & Usage." },
  converted: { title: "You're already on a plan", body: "Sign in to open your workspace." },
  not_found: { title: "This invitation link isn't valid", body: "It may have been copied incompletely. Open the link from the email again, or reply to the invitation and we'll help." },
};

/**
 * The Founding Partner invitation link (/invite/partner/<token>). Shows who it's for and the terms, from the signed link
 * alone, then sends the person through the usual sign-up or sign-in, company setup included, to the activation page in
 * the workspace (FOUNDING_PARTNER_PATH), where the Owner activates. Opening this page changes nothing.
 */
export function FoundingPartnerInviteScreen({ token }: { token: string }) {
  const router = useRouter();
  const { isLoaded, isSignedIn } = useAuth();
  const { user } = useUser();
  const { signOut } = useClerk();
  const preview = useQuery(api.foundingPartners.preview, { token });
  const destination = `${FOUNDING_PARTNER_PATH}?invite=${encodeURIComponent(token)}`;
  const signedIn = isLoaded && isSignedIn;
  const live = preview && (preview.state === "invited" || preview.state === "activating" || preview.state === "active");

  if (preview === undefined || !isLoaded) {
    return (
      <AuthShell eyebrow="Founding Partner" title="Checking your invitation." art={<YourLine stops={3} at={0} />} status="Checking your invitation." />
    );
  }

  if (!live) {
    const ended = ENDED[preview.state] ?? ENDED.not_found;
    return (
      <AuthShell eyebrow="Founding Partner" title={ended.title} lead={ended.body} art={<LooseEnd />}>
        <QuietButton onClick={() => router.push(signedIn ? AFTER_SIGN_IN : AUTH.login)}>{signedIn ? "Go to my workspace" : "Sign in"}</QuietButton>
      </AuthShell>
    );
  }

  const offer = (
    <div className="rounded-2xl border-2 border-[#6838ef]/40 bg-white p-5 text-center">
      <p className="font-display text-2xl font-semibold tracking-tight">{preview.months} months of Operate, on us</p>
      <ul className="mt-3 grid gap-1 text-[15px] text-muted-foreground">
        <li>Every Operate agent, and {preview.monthlyCredits.toLocaleString("en-US")} credits a month</li>
        <li>Your months begin the day you activate</li>
        <li>No automatic charges when they end</li>
        <li>A card is needed to verify: a temporary $1 hold, released right away</li>
      </ul>
      <p className="mt-4 border-t border-border pt-3 text-sm text-muted-foreground">
        For {preview.companyName} · sent to {preview.emailHint}
      </p>
    </div>
  );

  const title = `Welcome, ${preview.firstName}.`;
  const lead = `${preview.companyName} is invited to be a Selestial Founding Partner and help shape the platform.`;

  if (!signedIn) {
    return (
      <AuthShell eyebrow="Founding Partner" title={title} lead={lead} art={<YourLine stops={3} at={0} />}>
        <div className="grid gap-4">
          {offer}
          <form
            onSubmit={(event) => {
              event.preventDefault();
              router.push(withNext(AUTH.signup, destination));
            }}
          >
            <SubmitButton busy={false} busyLabel="Opening">
              Create your account
            </SubmitButton>
          </form>
          <QuietButton onClick={() => router.push(withNext(AUTH.login, destination))}>I already have an account</QuietButton>
        </div>
      </AuthShell>
    );
  }

  const email = user?.primaryEmailAddress?.emailAddress ?? "your account";
  return (
    <AuthShell eyebrow="Founding Partner" title={title} lead={<>You are signed in as <span className="font-semibold text-[#211a35]">{email}</span>.</>} art={<YourLine stops={3} at={1} />} below={<AuthAction onClick={() => void signOut({ redirectUrl: withNext(AUTH.login, destination) })}>Use a different account</AuthAction>}>
      <div className="grid gap-4">
        {offer}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            router.push(destination);
          }}
        >
          <SubmitButton busy={false} busyLabel="Opening">
            Continue to activation
          </SubmitButton>
        </form>
      </div>
    </AuthShell>
  );
}
