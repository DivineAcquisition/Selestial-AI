import { redirect } from "next/navigation";

/** Performance is Results now (Marketing released December 5, 2026). Old links land there. */
export default function Page() {
  redirect("/app/agents/marketing/results");
}
