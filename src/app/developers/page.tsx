import type { Metadata } from "next";

import { DeveloperDocs } from "@/components/developers/docs";
import { PublicPage } from "@/components/trust/public-page";
import { loadPublicTrust } from "@/lib/trust/public";

export const metadata: Metadata = {
  title: "Developers: Selestial API",
  description: "The Selestial API for invited cleaning companies and integration partners: send inquiries and job applications, read their status, and receive signed webhooks.",
  alternates: { canonical: "/developers" },
};

export const revalidate = 300;

export default async function Page() {
  const trust = await loadPublicTrust();
  return (
    <PublicPage trust={trust}>
      <DeveloperDocs />
    </PublicPage>
  );
}
