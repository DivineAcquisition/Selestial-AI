import type { Metadata } from "next";

import { KeepFresh } from "@/components/status/refresh";
import { StatusView } from "@/components/status/view";
import { UpdatesFrame } from "@/components/updates/frame";
import { serverBackendUrl } from "@/lib/app/server-backend";
import { STATUS_PATH } from "@/lib/hosts";
import { backendSite, readStatus } from "@/lib/status";
import { updatesLink } from "@/lib/updates";

/** Read when it is asked for: a saved copy could say "working" through an outage. */
export const dynamic = "force-dynamic";
export const maxDuration = 30;

export const metadata: Metadata = { title: { absolute: "Selestial status" }, description: "Whether Selestial is working right now.", robots: { index: false } };

/** status.selestial.io (docs/operations/06-heartbeat.md, "The status page"). Public, no sign-in, no company's data. */
export default async function StatusPage() {
  const status = await readStatus(backendSite(serverBackendUrl()));
  return (
    <UpdatesFrame name="Status" home={updatesLink(STATUS_PATH)}>
      <StatusView status={status} />
      <KeepFresh />
    </UpdatesFrame>
  );
}
