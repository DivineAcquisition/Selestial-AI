import { UpdatesFrame } from "@/components/updates/frame";

/** The weekly updates, public and readable without signing in (docs/releases/00-runbook.md, "The updates page"). */
export default function UpdatesLayout({ children }: { children: React.ReactNode }) {
  return <UpdatesFrame>{children}</UpdatesFrame>;
}
