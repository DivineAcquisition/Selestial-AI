"use client";

import { ClerkProvider, useAuth } from "@clerk/nextjs";
import { ConvexProviderWithAuth, ConvexReactClient } from "convex/react";
import { useCallback, useEffect, useMemo, useRef } from "react";

import { clerkPublishableKey, convexUrl } from "@/lib/app/config";
import { tutorialDemoEnabled } from "@/lib/app/tutorial-demo";
import { recordToken } from "@/lib/auth/record-token";
import { AUTH } from "@/lib/auth/routes";

import { RecentSignInProvider } from "./confirm-sign-in";
import { ConfirmSignInFactors } from "./sign-in-factors";

const clients = new Map<string, ConvexReactClient>();

/** The local token server (tutorials/demo/auth-server.mjs). Loopback only. */
const DEMO_TOKEN_URL = "http://127.0.0.1:8787/token";

/** A signed-in fictional owner for local tutorial recording. There is no sign-in service in that process. */
function useDemoAuth() {
  const fetchAccessToken = useCallback(async () => {
    try {
      const response = await fetch(DEMO_TOKEN_URL, { cache: "no-store" });
      if (!response.ok) return null;
      const body = (await response.json()) as { token?: string };
      return body.token ?? null;
    } catch {
      return null;
    }
  }, []);
  return { isLoading: false, isAuthenticated: true, fetchAccessToken };
}

function clientFor(url: string) {
  const existing = clients.get(url);
  if (existing) return existing;
  const client = new ConvexReactClient(url);
  clients.set(url, client);
  return client;
}

/**
 * How the live record learns who is signed in: the sign-in service's session token once it carries the
 * record's claims (email, confirmed email, and the session id that factor confirmations are recorded
 * against), otherwise the "convex" template token. See src/lib/auth/record-token.ts and
 * ConfirmSignInFactors.
 */
export function useRecordAuth() {
  const { isLoaded, isSignedIn, getToken, sessionId } = useAuth();
  // The service hands back a new function on every render. Keeping the newest one in a ref lets the
  // record's connection stay the same connection instead of signing in again each time.
  const latest = useRef(getToken);
  useEffect(() => {
    latest.current = getToken;
  }, [getToken]);
  const fetchAccessToken = useCallback(
    async ({ forceRefreshToken }: { forceRefreshToken: boolean }) => {
      try {
        return await recordToken(latest.current, forceRefreshToken);
      } catch {
        return null;
      }
    },
    // A new session is a new identity: the record must ask again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [sessionId],
  );
  return useMemo(() => ({ isLoading: !isLoaded, isAuthenticated: isSignedIn ?? false, fetchAccessToken }), [isLoaded, isSignedIn, fetchAccessToken]);
}

/**
 * Sign-in and the live record, for the product only. The public page loads neither. The sign-in service
 * is used headlessly: every screen a person sees is Selestial's own (src/components/auth).
 */
export function AppProviders({ children }: { children: React.ReactNode }) {
  const key = clerkPublishableKey();
  const url = convexUrl();
  if (tutorialDemoEnabled() && url) {
    return (
      <ConvexProviderWithAuth client={clientFor(url)} useAuth={useDemoAuth}>
        {children}
      </ConvexProviderWithAuth>
    );
  }
  if (!key || !url) return children;
  return (
    <ClerkProvider
      publishableKey={key}
      signInUrl={AUTH.login}
      signUpUrl={AUTH.signup}
      signInFallbackRedirectUrl={AUTH.callback}
      signUpFallbackRedirectUrl={AUTH.callback}
      afterSignOutUrl={AUTH.login}
    >
      <ConvexProviderWithAuth client={clientFor(url)} useAuth={useRecordAuth}>
        <ConfirmSignInFactors />
        <RecentSignInProvider>{children}</RecentSignInProvider>
      </ConvexProviderWithAuth>
    </ClerkProvider>
  );
}
