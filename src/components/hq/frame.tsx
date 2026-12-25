"use client";

import { HqShell } from "@/components/hq/shell";
import { StaffGate } from "@/components/staff/gate";

/** HQ: the same staff gate as the admin console, opening into HQ's own shell. */
export function Hq({ children }: { children: React.ReactNode }) {
  return (
    <StaffGate shell={HqShell} place="HQ">
      {children}
    </StaffGate>
  );
}
