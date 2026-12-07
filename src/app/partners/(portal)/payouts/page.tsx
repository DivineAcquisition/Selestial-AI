import { redirect } from "next/navigation";

/** Payouts share a page with earnings, so the figures are never split across two screens. */
export default function Page() {
  redirect("/partners/earnings");
}
