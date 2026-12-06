"use client";

import { DrivePanel } from "@/components/app/knowledge/drive";

/** Google Drive choices with Sync now, above the list of sources. Shown only once Drive is connected. */
export function DriveSources() {
  return <DrivePanel compact />;
}
