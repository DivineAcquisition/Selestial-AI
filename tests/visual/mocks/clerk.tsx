/**
 * Stands in for "@clerk/nextjs" in the operator visual harness (tests/visual/app.mjs): one made-up signed-in person,
 * no network. `?name=` gives them another first name. Never used outside the harness.
 */
const user = { id: "user_visual", firstName: new URLSearchParams(typeof window === "undefined" ? "" : window.location.search).get("name") ?? "Rae", lastName: "Owner", fullName: "Rae Owner", imageUrl: "", primaryEmailAddress: { emailAddress: "rae@example.com" }, emailAddresses: [{ emailAddress: "rae@example.com" }], twoFactorEnabled: false };
export function useUser() {
  return { isLoaded: true, isSignedIn: true, user };
}
export function useAuth() {
  return { isLoaded: true, isSignedIn: true, userId: user.id, sessionId: "sess_visual", orgId: null, getToken: async () => null, signOut: async () => undefined };
}
export function useSession() {
  return { isLoaded: true, isSignedIn: true, session: { id: "sess_visual", user } };
}
export function useClerk() {
  return { signOut: async () => undefined, openUserProfile: () => undefined, user };
}
export function ClerkProvider({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
export function SignedIn({ children }: { children: React.ReactNode }) {
  return <>{children}</>;
}
export function SignedOut() {
  return null;
}
