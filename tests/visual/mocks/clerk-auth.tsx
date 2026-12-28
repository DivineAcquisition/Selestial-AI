/**
 * Stands in for "@clerk/nextjs" on the sign-in screens (tests/visual/auth.mjs). It answers from `window.__auth`, which
 * ../auth-entry.tsx sets for the screen being drawn. No network, no session, nobody signs in.
 */
import { useReducer } from "react";

type Auth = { signedIn?: boolean; signIn?: Record<string, unknown>; signUp?: Record<string, unknown>; session?: unknown };
const auth = () => (window as Window & { __auth?: Auth }).__auth ?? {};
const never = () => new Promise<never>(() => undefined);
const ok = async () => ({ error: null });
export const refused = (code: string, message: string) => async () => ({ error: { errors: [{ code, message, longMessage: message }] } });

export function useSignIn() {
  const [, again] = useReducer((n: number) => n + 1, 0);
  const signIn = { status: "needs_identifier", id: undefined, supportedSecondFactors: [], create: ok, password: ok, sso: never, finalize: never, mfa: { sendEmailCode: ok, verifyEmailCode: ok }, resetPasswordEmailCode: { sendCode: ok, verifyCode: ok, submitPassword: never }, ...auth().signIn };
  void again;
  return { signIn, fetchStatus: "idle" };
}
export function useSignUp() {
  const signUp = { status: "missing_requirements", missingFields: [], unverifiedFields: [], password: ok, sso: never, update: never, reset: ok, finalize: never, verifications: { sendEmailCode: ok, verifyEmailCode: never }, ...auth().signUp };
  // The screen's own copy, so a stand-in can finish it the way the service does.
  (window as Window & { __signUp?: object }).__signUp = signUp;
  return { signUp };
}
export function useAuth() {
  return { isLoaded: true, isSignedIn: auth().signedIn === true, getToken: async () => null };
}
export function useUser() {
  return { isLoaded: true, isSignedIn: auth().signedIn === true, user: auth().signedIn ? { firstName: "Rae", primaryEmailAddress: { emailAddress: "rae@harborclean.example" }, emailAddresses: [] } : null };
}
export function useClerk() {
  return { session: null, signOut: async () => undefined };
}
export function useSession() {
  return { session: null };
}
export function OAuthConsent() {
  return <div className="rounded-xl border border-border p-4 text-sm">The sign-in service’s own approval form.</div>;
}
export function HandleSSOCallback() {
  return null;
}
export function ClerkProvider({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
