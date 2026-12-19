import { Stack } from "expo-router";
import { useCallback, useMemo } from "react";

import { useReplay } from "../../lib/offline/useQueue";
import { useSession } from "../../lib/session";
import { useTheme } from "../../lib/theme";

export { RouteError as ErrorBoundary } from "../../components/RouteError";

/**
 * The cleaner experience (My Work). Keyed by company, so switching starts it fresh. Queued checklist ticks and photos
 * for this person and company are sent from here while it is open; if the server says the visit is no longer theirs,
 * the context is left and its queue cleared.
 */
export default function CleanerLayout() {
  const { active, userId, leave } = useSession();
  const theme = useTheme();
  const companyId = active?.kind === "cleaner" ? active.companyId : null;
  const scope = useMemo(() => (companyId && userId ? { owner: userId, company: companyId } : null), [companyId, userId]);
  const onLost = useCallback(() => void leave("lost"), [leave]);
  useReplay(scope, onLost);
  return (
    <Stack key={companyId ?? "none"} screenOptions={{ headerShown: true, headerTintColor: theme.color.accent, headerStyle: { backgroundColor: theme.color.background }, headerTitleStyle: { color: theme.color.text }, headerShadowVisible: false, headerBackButtonDisplayMode: "minimal" }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="visit/[assignmentId]" options={{ title: "Visit" }} />
    </Stack>
  );
}
