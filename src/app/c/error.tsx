"use client";

import { ConvexError } from "convex/values";
import { useEffect, useTransition } from "react";

import { Action, Notice, Page } from "@/components/cleaner/shell";
import { reportLinkFailure } from "@/lib/app/report-failure";
import { failureKind } from "@/lib/app/request-error";

import { WATCHED_KINDS } from "../../../convex/lib/failures";

/**
 * A link that names nothing, or a page that broke. A refusal reads the same whatever the reason. A fault of ours or a lost
 * connection says so, so nobody is sent to ask for a new link that would fail the same way.
 */
export default function CleanerError({ error, retry }: { error: unknown; retry: () => void }) {
  const [pending, start] = useTransition();
  useEffect(() => reportLinkFailure(error, "open"), [error]);
  // The business behind the link was deleted at its Owner's request (convex/companyDeletion.ts).
  if (error instanceof ConvexError && (error.data as { code?: string } | undefined)?.code === "gone") {
    return (
      <Page company={null} title="This page is no longer available">
        <Notice tone="warn" title="This page is no longer available" testId="state-gone">
          The business that sent this link no longer uses Selestial. Contact the business directly if you need anything.
        </Notice>
      </Page>
    );
  }
  const kind = failureKind(error);
  if (WATCHED_KINDS.has(kind)) {
    return (
      <Page company={null} title="This page didn’t load">
        <Notice tone="warn" title={kind === "network" ? "We couldn’t connect" : "Something went wrong on our side"} testId="state-failed">
          {kind === "network" ? "Check your internet connection, then try again." : "Your link is fine. Try again in a moment. If it keeps happening, contact the business that sent it."} If you just sent, signed or paid something, see what this page says before doing it again.
        </Notice>
        <Action busy={pending} onPress={() => start(() => retry())}>
          Retry
        </Action>
      </Page>
    );
  }
  return (
    <Page company={null} title="This link can't be opened">
      <Notice tone="warn" title="This link is not valid" testId="state-invalid">
        Check that you opened the full link from your text message. If it still does not work, ask the office to send a new one.
      </Notice>
      <button type="button" onClick={retry} className="min-h-12 w-full rounded-xl border border-border px-4 text-base font-semibold">
        Try again
      </button>
    </Page>
  );
}
