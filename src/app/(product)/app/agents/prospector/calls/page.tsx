import { redirect } from "next/navigation";

/** Calls are a view of Accounts, the one list of businesses (docs/prospector/06-calls-and-visits.md). */
export default function Page() {
  redirect("/app/agents/prospector/accounts?view=call");
}
