"use client";

import { Recovery } from "@/components/app/recovery";

/** Below AppGate, so a failing screen leaves the workspace navigation mounted. */
export default function WorkspaceError({ error, retry }: { error: unknown; retry: () => void }) {
  return <Recovery error={error} retry={retry} workspace />;
}
