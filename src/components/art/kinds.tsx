/** Each kind of cleaning as one line, in the same hand as the agents' lines (threads.tsx): it runs in level and out level. */
import { cn } from "@/lib/utils";

const KIND: Record<string, string> = {
  residential: "M0 120H34V62L90 18L146 62V120H180M74 120V84H106V120",
  commercial: "M0 120H36V22H104V120M104 56H146V120H180M54 42h10M76 42h10M54 64h10M76 64h10M54 86h10M76 86h10M120 76h10M120 96h10",
  short_term_rental: "M0 120H42V52C42 44 48 40 54 40H126C132 40 138 44 138 52V120H180M70 40V26C70 18 74 14 82 14H98C106 14 110 18 110 26V40M42 80H82M98 80H138M82 72H98V90H82Z",
  property_management: "M0 120H22V74L50 52L78 74V120M78 120V40L108 18L138 40V120M138 78H160V120H180M42 92h16M98 56h20M98 80h20",
  post_construction: "M0 120H30C30 120 28 94 34 86C36 50 62 34 90 34C118 34 144 50 146 86C152 94 150 120 150 120H180M22 92H158M90 34V66M66 40V62M114 40V62",
  specialty: "M0 120H40V22H140V120H180M90 22V120M40 70H140M54 54L72 36M104 104L126 82",
};

export function KindDrawing({ kind, className }: { kind: string; className?: string }) {
  const d = KIND[kind];
  if (!d) return null;
  return (
    <svg viewBox="-4 6 188 124" aria-hidden focusable="false" className={cn("block", className)} fill="none" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round">
      <path d={d} strokeWidth="12" opacity=".13" />
      <path d={d} strokeWidth="5" />
    </svg>
  );
}
