/**
 * "Refer & earn" in Settings › Plan & usage: a compact pointer to /app/referrals, where an existing customer gets
 * their Selestial Partners link without another sign-in (src/components/app/referrals/refer-earn.tsx).
 */
import { Gift } from "@phosphor-icons/react/dist/ssr";
import Link from "next/link";

export const REFER_EARN_HREF = "/app/referrals";

export function ReferEarnCard() {
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-[#e4ddfb] bg-[#f8f9fc] p-4 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-[#eee8ff] text-[#5126c7]">
          <Gift size={18} weight="duotone" />
        </span>
        <div>
          <h3 className="text-sm font-semibold text-[#211a35]">Refer &amp; earn cash</h3>
          <p className="text-sm text-[#5b5472]">Know another cleaning business that could use Selestial? Get your own referral link and earn a cash commission when they subscribe.</p>
        </div>
      </div>
      <Link href={REFER_EARN_HREF} className="inline-flex shrink-0 items-center justify-center rounded-lg bg-[#6838ef] px-3.5 py-2 text-sm font-medium text-white hover:bg-[#5126c7]">
        Get my link
      </Link>
    </section>
  );
}
