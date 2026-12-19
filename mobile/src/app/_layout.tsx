/**
 * The app shell: settings check, sign-in (Clerk, tokens in the device keychain), the live backend (Convex, with the
 * same session token), the company and role in use, push registration for it, and the screens each role may open.
 */
import { ClerkProvider, useAuth } from "@clerk/expo";
import { tokenCache } from "@clerk/expo/token-cache";
import { ConvexReactClient, useConvex, useQuery } from "convex/react";
import { ConvexProviderWithClerk } from "convex/react-clerk";
import * as Notifications from "expo-notifications";
import { router, Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { useEffect, useRef } from "react";
import { GestureHandlerRootView } from "react-native-gesture-handler";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { ConfigProblem } from "../components/ConfigProblem";
import { Splash } from "../components/Splash";
import { api } from "../lib/convex";
import { CONFIG, configProblems, issuerMatches } from "../lib/env";
import { configureNotifications, registerThisDevice } from "../lib/push";
import { resolvePush, type PushData } from "../lib/pushRoutes";
import { contextKey, SessionProvider, useSession } from "../lib/session";
import { log } from "../lib/telemetry";
import { useTheme } from "../lib/theme";

export { RouteError as ErrorBoundary } from "../components/RouteError";

const problems = configProblems(CONFIG);
const convex = problems.length ? null : new ConvexReactClient(CONFIG.convexUrl, { unsavedChangesWarning: false });

export default function Root() {
  const theme = useTheme();
  return (
    <GestureHandlerRootView style={{ flex: 1, backgroundColor: theme.color.background }}>
      <SafeAreaProvider>
        <StatusBar style={theme.dark ? "light" : "dark"} />
        {!convex ? (
          <ConfigProblem problems={problems} />
        ) : (
          <ClerkProvider publishableKey={CONFIG.clerkKey} tokenCache={tokenCache}>
            <ConvexProviderWithClerk client={convex} useAuth={useAuth}>
              <SessionProvider>
                <Gate />
              </SessionProvider>
            </ConvexProviderWithClerk>
          </ClerkProvider>
        )}
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}

function Gate() {
  const { isLoaded, isSignedIn } = useAuth();
  const backend = useQuery(api.mobilePublic.environment, {});
  const session = useSession();
  usePushWiring();
  useLanding();

  if (!isLoaded || backend === undefined) return <Splash />;
  if (backend.issuers.length > 0 && !issuerMatches(CONFIG.clerkKey, backend.issuers)) {
    return <ConfigProblem problems={["The Clerk key in this build belongs to a different Clerk application than the one this backend trusts. Use the publishable key of the backend's own Clerk application."]} />;
  }
  if (isSignedIn && session.loading) return <Splash words="Opening your workspace…" />;
  const office = session.active?.kind === "office";
  const cleaner = session.active?.kind === "cleaner";
  return (
    <Stack screenOptions={{ headerShown: false }}>
      <Stack.Screen name="index" />
      <Stack.Screen name="sso-callback" />
      <Stack.Protected guard={!isSignedIn}>
        <Stack.Screen name="sign-in" />
      </Stack.Protected>
      <Stack.Protected guard={!!isSignedIn}>
        <Stack.Screen name="choose" options={{ presentation: session.active ? "modal" : "card" }} />
        <Stack.Screen name="connect" />
        <Stack.Screen name="notifications" options={{ presentation: "modal" }} />
        <Stack.Protected guard={office}>
          <Stack.Screen name="office" />
        </Stack.Protected>
        <Stack.Protected guard={cleaner}>
          <Stack.Screen name="cleaner" />
        </Stack.Protected>
      </Stack.Protected>
    </Stack>
  );
}

/** Lands on the right place whenever sign-in or the open company and role change. */
function useLanding() {
  const { isLoaded, isSignedIn } = useAuth();
  const { active, loading } = useSession();
  const key = !isLoaded || (isSignedIn && loading) ? "loading" : !isSignedIn ? "signed-out" : active ? contextKey(active) : "choose";
  const last = useRef<string | null>(null);
  useEffect(() => {
    if (key === "loading" || key === last.current) return;
    last.current = key;
    if (key === "signed-out") router.replace("/sign-in");
    else if (key === "choose") router.replace("/choose");
    else router.replace(active?.kind === "office" ? "/office" : "/cleaner");
  }, [key, active]);
}

/**
 * Registers this phone for the open context, and opens the screen a tapped notification points to. A notification
 * is only a pointer: it is checked against this person's contexts, and the screen reads the record again.
 */
function usePushWiring() {
  const client = useConvex();
  const { active, contexts, choose } = useSession();
  const pending = useRef<PushData | null>(null);

  useEffect(() => {
    configureNotifications();
  }, []);

  const activeKey = active ? contextKey(active) : null;
  useEffect(() => {
    if (!active) return;
    registerThisDevice(client, active).catch((error) => log.warn("register device", error));
    // Re-register when the key changes only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeKey, client]);

  useEffect(() => {
    const open = (data: PushData) => {
      const target = resolvePush(data, contexts);
      if (!target) return;
      const go = () => router.push(target.href as never);
      if (!active || contextKey(active) !== contextKey(target.context)) {
        const next = contexts.find((ctx) => contextKey(ctx) === contextKey(target.context));
        if (next) void choose(next).then(() => setTimeout(go, 300));
      } else go();
    };
    if (pending.current && contexts.length) {
      open(pending.current);
      pending.current = null;
    }
    const sub = Notifications.addNotificationResponseReceivedListener((response) => {
      const data = response.notification.request.content.data as PushData;
      if (contexts.length) open(data);
      else pending.current = data;
    });
    return () => sub.remove();
  }, [contexts, active, choose]);

  // A notification that launched the app from closed.
  useEffect(() => {
    const last = Notifications.getLastNotificationResponse();
    if (last) pending.current = last.notification.request.content.data as PushData;
  }, []);
}
