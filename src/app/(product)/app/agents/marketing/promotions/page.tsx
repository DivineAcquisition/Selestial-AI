import { redirect } from "next/navigation";

/** A promotion is a campaign's offer now (Marketing released December 5, 2026). Old links land on the offers view. */
export default function Page() {
  redirect("/app/agents/marketing/campaigns?view=offers");
}
