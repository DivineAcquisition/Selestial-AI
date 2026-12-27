import { redirect } from "next/navigation";

/** Opens the same call from Accounts (docs/prospector/06-calls-and-visits.md). */
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  redirect(`/app/agents/prospector/accounts?view=call&account=${encodeURIComponent(id)}`);
}
