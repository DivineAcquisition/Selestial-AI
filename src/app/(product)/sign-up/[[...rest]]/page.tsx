import { redirect } from "next/navigation";

import { AUTH, safeNext, withNext } from "@/lib/auth/routes";

/** The old address. Creating an account lives at /signup; a safe destination (?next=) is kept, anything else dropped. */
export default async function Page({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const next = (await searchParams).next;
  redirect(withNext(AUTH.signup, safeNext(typeof next === "string" ? next : null)));
}
