import { redirect } from "next/navigation";

import { AUTH, withNext } from "@/lib/auth/routes";
import { hostMap, hrefFor } from "@/lib/hosts";

/** Partners sign in with their Selestial account and return to the partner dashboard. */
export default function SignIn() {
  redirect(hrefFor(withNext(AUTH.login, "/partners/dashboard"), hostMap(process.env)));
}
