"use client";

import { useEffect } from "react";

import { Recovery } from "@/components/app/recovery";
import { useReportFailureIfConnected } from "@/lib/app/report-failure";

/**
 * Below AppGate, so a failing screen leaves the workspace navigation mounted. A screen that failed to render is
 * reported like any failure a screen can only report (kind, area and route only; once per five minutes per tab).
 * It must still render when the providers above it are what failed, so it reports only when a client is there.
 */
export default function WorkspaceError({ error, retry }: { error: unknown; retry: () => void }) {
  const report = useReportFailureIfConnected();
  useEffect(() => report(error, "app.render"), [error, report]);
  return <Recovery error={error} retry={retry} workspace />;
}
