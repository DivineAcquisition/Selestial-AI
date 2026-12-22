"use client";

import { useAuth, useClerk, useUser } from "@clerk/nextjs";
import { useQuery } from "convex/react";
import { useRouter } from "next/navigation";

import { QuietButton, SubmitButton } from "@/components/auth/fields";
import { AuthShell, useEvents, type TraceStep } from "@/components/auth/shell";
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
  const { events } = useEvents();
  const destination = `${FOUNDING_PARTNER_PATH}?invite=${encodeURIComponent(token)}`;
  const signedIn = isLoaded && isSignedIn;
  const live = preview && (preview.state === "invited" || preview.state === "activating" || preview.state === "active");

  const steps: TraceStep[] = [
    { key: "check", label: "Check the invitation", detail: "The link is checked on the server: who it's for, and whether it still stands.", state: preview === undefined ? "active" : live ? "done" : "failed" },
    { key: "account", label: "Sign in or create your account", detail: "Use the email address the invitation was sent to.", state: !live ? "todo" : signedIn ? "done" : "needs_you" },
    { key: "company", label: "Set up your company", detail: "Name your company and confirm a few details, as every Selestial company does.", state: "todo" },
    { key: "activate", label: "Activate your Founding Partner access", detail: "Operate starts at once, at no charge. A card is required to verify: a temporary $1 hold, released right away.", state: "todo" },
  ];

  if (preview === undefined || !isLoaded) {
    return (
      <AuthShell eyebrow="Founding Partner" title="Checking your invitation" steps={steps} events={events}>
        <p className="text-sm text-[#667085]" role="status">
          One moment.
        </p>
      </AuthShell>
    );
  }

  if (!live) {
    const ended = ENDED[preview.state] ?? ENDED.not_found;
    return (
      <AuthShell eyebrow="Founding Partner" title={ended.title} lead={ended.body} steps={steps} events={events}>
        <QuietButton onClick={() => router.push(signedIn ? AFTER_SIGN_IN : AUTH.login)}>{signedIn ? "Go to my workspace" : "Sign in"}</QuietButton>
      </AuthShell>
    );
  }

  const offer = (
    <div className="overflow-hidden rounded-2xl bg-gradient-to-br from-[#5126c7] to-[#6838ef] p-5 text-white">
      <p className="text-[11px] font-semibold tracking-[0.12em] text-[#d9ccff] uppercase">Your Founding Partner access</p>
      <p className="mt-1.5 text-2xl font-semibold tracking-tight">{preview.months} months of Selestial Operate</p>
      <p className="mt-0.5 text-sm text-[#ede7ff]">Complimentary · Card required to verify</p>
      <ul className="mt-4 grid gap-1.5 text-sm text-white/95">
        <li>✓ The full Operate plan and every Operate agent</li>
        <li>✓ {preview.monthlyCredits.toLocaleString("en-US")} credits included every month</li>
        <li>✓ Your months begin the day you activate</li>
        <li>✓ No automatic charges when your access ends</li>
      </ul>
      <p className="mt-4 border-t border-white/20 pt-3 text-xs text-[#ede7ff]">
        For {preview.companyName} · sent to {preview.emailHint}
      </p>
    </div>
  );

  const title = `Welcome, ${preview.firstName}`;
  const lead = `${preview.companyName} is invited to be a Selestial Founding Partner: help shape the platform with real-world operational feedback, with Operate on us.`;

  if (!signedIn) {
    return (
      <AuthShell eyebrow="Founding Partner" title={title} lead={lead} steps={steps} events={events}>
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
    <AuthShell eyebrow="Founding Partner" title={title} lead={<>You are signed in as <span className="font-semibold text-[#211a35]">{email}</span>.</>} steps={steps} events={events}>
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
        <QuietButton onClick={() => void signOut({ redirectUrl: withNext(AUTH.login, destination) })}>Use a different account</QuietButton>
      </div>
    </AuthShell>
  );
}
