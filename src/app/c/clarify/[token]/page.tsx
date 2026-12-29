import type { Metadata } from "next";

import { ClarifyPage } from "@/components/applicant/clarify-page";

export const metadata: Metadata = { title: "A question about your application" };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <ClarifyPage token={token} />;
}
