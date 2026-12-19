import { useMutation, useQuery } from "convex/react";

import { api, type Id } from "../lib/convex";
import { useSession } from "../lib/session";

/** The notification center for whichever context is open: the office person's or the cleaner's own. */
export function useNotices() {
  const { active } = useSession();
  const companyId = active?.companyId as Id<"companies"> | undefined;
  const office = useQuery(api.mobile.notices, active?.kind === "office" && companyId ? { companyId } : "skip");
  const cleaner = useQuery(api.mobile.cleanerNotices, active?.kind === "cleaner" && companyId ? { companyId } : "skip");
  const markOffice = useMutation(api.mobile.markNoticeRead);
  const markCleaner = useMutation(api.mobile.markCleanerNoticeRead);
  const allOffice = useMutation(api.mobile.markAllNoticesRead);
  const allCleaner = useMutation(api.mobile.markAllCleanerNoticesRead);
  const data = active?.kind === "office" ? office : cleaner;
  return {
    data,
    unread: data?.unread ?? 0,
    markRead: (noticeId: Id<"mobileNotices">) => (active?.kind === "office" ? markOffice({ companyId: companyId!, noticeId }) : markCleaner({ companyId: companyId!, noticeId })),
    markAll: () => (active?.kind === "office" ? allOffice({ companyId: companyId! }) : allCleaner({ companyId: companyId! })),
  };
}
