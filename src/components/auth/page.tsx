import Link from "next/link";
import { Suspense } from "react";

import { Logo } from "@/components/brand/logo";
import { clerkPublishableKey, convexUrl } from "@/lib/app/config";

/** True when this deployment has what sign-in needs. The screens are not drawn without it. */
export function signInConfigured(): boolean {
  return clerkPublishableKey() !== null && convexUrl() !== null;
}

function NotConfigured() {
  return (
    <main data-site-glass className="glass-canvas flex min-h-dvh items-center justify-center px-5 py-12 text-[#211a35]">
      <div className="w-full max-w-md text-center">
        <Link href="/" aria-label="Selestial home" className="inline-flex">
          <Logo />
        </Link>
        <h1 className="mt-6 font-display text-3xl font-semibold tracking-[-0.03em] text-balance">Sign-in is not set up yet.</h1>
        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">This deployment is not connected to its sign-in service or its live record yet, so nobody can sign in here. Nothing is wrong with your account.</p>
        <Link href="/" className="mt-6 inline-block text-sm font-medium text-[#5126c7] underline-offset-4 hover:underline">
          Back to selestial.io
        </Link>
      </div>
    </main>
  );
}

function Waiting() {
  return (
    <div data-site-glass className="glass-canvas min-h-dvh px-5 pt-5 sm:px-10 sm:pt-8" aria-busy="true" aria-label="Loading">
      <Logo />
    </div>
  );
}

/** Every sign-in page goes through here: set up first, then the screen, which reads the address bar. */
export function AuthPage({ children }: { children: React.ReactNode }) {
  if (!signInConfigured()) return <NotConfigured />;
  return <Suspense fallback={<Waiting />}>{children}</Suspense>;
}
