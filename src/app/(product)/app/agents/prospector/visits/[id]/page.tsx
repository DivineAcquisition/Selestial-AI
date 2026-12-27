import { redirect } from "next/navigation";

/** Opens the same visit from Accounts (docs/prospector/06-calls-and-visits.md). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/app/agents/prospector/accounts?view=visit&account=${encodeURIComponent(id)}`);
}
