"use client";

import { StaffGate } from "@/components/staff/gate";
import { StaffShell } from "@/components/staff/shell";

/** The admin console: the staff gate, opening into the console's own shell. */
export function StaffConsole({ children }: { children: React.ReactNode }) {
  return (
    <StaffGate shell={StaffShell} place="the staff console">
      {children}
    </StaffGate>
  );
}
