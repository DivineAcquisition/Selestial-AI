import type { Metadata } from "next";

import { AuthPage } from "@/components/auth/page";
import { FoundingPartnerInviteScreen } from "@/components/auth/founding-partner-invite";

export const metadata: Metadata = { title: "Founding Partner invitation", referrer: "no-referrer", robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return (
    <AuthPage>
      <FoundingPartnerInviteScreen token={decodeURIComponent(token)} />
    </AuthPage>
  );
}
