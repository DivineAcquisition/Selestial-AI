"use client";

import { useEffect } from "react";

import { Recovery } from "@/components/app/recovery";
import { useReportFailure } from "@/lib/app/report-failure";

/**
 * Below AppGate, so a failing screen leaves the workspace navigation mounted. A screen that failed to render is
 * reported like any failure a screen can only report (kind, area and route only; once per five minutes per tab).
 */
export default function WorkspaceError({ error, retry }: { error: unknown; retry: () => void }) {
  const report = useReportFailure();
  useEffect(() => report(error, "app.render"), [error, report]);
  return <Recovery error={error} retry={retry} workspace />;
}
