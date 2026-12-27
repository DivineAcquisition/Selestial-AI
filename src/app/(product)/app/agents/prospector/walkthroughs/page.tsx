import { redirect } from "next/navigation";

/** Walkthrough hours are a part of the Playbook. Where to go back to after saving is kept. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const back = (await searchParams).return;
  redirect(`/app/agents/prospector/strategy?part=hours${typeof back === "string" ? `&return=${encodeURIComponent(back)}` : ""}`);
}
