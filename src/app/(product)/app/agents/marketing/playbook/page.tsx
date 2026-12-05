import { redirect } from "next/navigation";

/** The playbook is part of Marketing's Playbook now (Marketing released December 5, 2026). Old links land there. */
export default function Page() {
  redirect("/app/agents/marketing/setup");
}
