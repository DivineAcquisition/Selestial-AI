import { redirect } from "next/navigation";

/** Activity is a view of Prospector's own page, as it is for every agent. An open account is kept. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { account } = await searchParams;
  redirect(`/app/agents/prospector?view=activity${typeof account === "string" ? `&account=${encodeURIComponent(account)}` : ""}`);
}
