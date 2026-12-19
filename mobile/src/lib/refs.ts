import { router } from "expo-router";

import { openWeb } from "./web";

export type RecordRef = { kind: "job"; id: string } | { kind: "approval"; id: string } | { kind: "task"; id: string } | null;

/** Opens the record a decision or an activity row points to. A handed-over task is decided on the web for now. */
export function openRef(ref: RecordRef) {
  if (!ref) return;
  if (ref.kind === "job") router.push(`/office/job/${ref.id}`);
  else if (ref.kind === "approval") router.push(`/office/approval/${ref.id}`);
  else void openWeb("/app/decisions");
}
