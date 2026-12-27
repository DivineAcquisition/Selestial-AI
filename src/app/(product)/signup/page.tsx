import type { Metadata } from "next";

import { AuthPage } from "@/components/auth/page";
import { SignupScreen } from "@/components/auth/signup";
import { googleSignIn, passwordPolicy, phoneAtSignUp } from "@/lib/auth/policy.server";

export const metadata: Metadata = { title: "Create account" };

export default async function Page() {
  const [policy, google, phone] = await Promise.all([passwordPolicy(), googleSignIn(), phoneAtSignUp()]);
  return (
    <AuthPage>
      <SignupScreen policy={policy} google={google} phone={phone} />
    </AuthPage>
  );
}
