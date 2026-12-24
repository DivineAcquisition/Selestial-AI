import type { Metadata } from "next";

import { StaffConsole } from "@/components/staff/frame";

export const metadata: Metadata = { title: { default: "Staff", template: "%s · Selestial staff" } };

export default function StaffLayout({ children }: { children: React.ReactNode }) {
  return <StaffConsole>{children}</StaffConsole>;
}
