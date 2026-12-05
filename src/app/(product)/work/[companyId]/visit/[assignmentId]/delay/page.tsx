import { MyWorkVisit } from "@/components/cleaner/my-work";

import type { Id } from "../../../../../../../../convex/_generated/dataModel";

export default async function Page({ params }: { params: Promise<{ companyId: string; assignmentId: string }> }) {
  const { companyId, assignmentId } = await params;
  return <MyWorkVisit companyId={companyId as Id<"companies">} assignmentId={assignmentId as Id<"assignments">} view="delay" />;
}
