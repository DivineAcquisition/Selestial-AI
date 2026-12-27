import { redirect } from "next/navigation";

/** The example is the first part of "How a campaign works". */
export default function Page() {
  redirect("/app/agents/prospector/guide");
}
