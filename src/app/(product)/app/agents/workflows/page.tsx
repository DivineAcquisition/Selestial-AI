import { redirect } from "next/navigation";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };

/** All workflows became Workflows, under Company (December 21, 2026). Old links keep everything they named: workflow, agent, revision, record. */
export default async function Page({ searchParams }: Props) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    for (const one of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, one);
  }
  const rest = query.toString();
  redirect(`/app/workflows${rest ? `?${rest}` : ""}`);
}
