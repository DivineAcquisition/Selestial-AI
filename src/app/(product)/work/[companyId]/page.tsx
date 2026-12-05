import { MyWorkHome } from "@/components/cleaner/my-work";

import type { Id } from "../../../../../convex/_generated/dataModel";

export default async function Page({ params }: { params: Promise<{ companyId: string }> }) {
  const { companyId } = await params;
  return <MyWorkHome companyId={companyId as Id<"companies">} />;
}
