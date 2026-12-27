import { redirect } from "next/navigation";

/** Buildings has its own place in the sidebar and its own address. */
export default function Page() {
  redirect("/app/buildings");
}
