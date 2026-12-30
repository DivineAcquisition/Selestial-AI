import type { ErrorBoundaryProps } from "expo-router";

import { messageOf } from "../lib/errors";
import { ErrorState, Screen } from "./ui";

/** Shown in place of a screen whose read failed. The words are the server's, never a stack trace. */
export function RouteError({ error, retry }: ErrorBoundaryProps) {
  return (
    <Screen>
      <ErrorState message={messageOf(error, "This screen couldn't load.")} onRetry={retry} />
    </Screen>
  );
}
