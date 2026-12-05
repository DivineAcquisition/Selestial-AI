import { redirect } from "next/navigation";

/** Lead Sources is a view of Results now (Marketing released December 5, 2026). Old links land there. */
export default function Page() {
  redirect("/app/agents/marketing/results?view=sources");
}
