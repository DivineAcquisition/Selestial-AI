/**
 * The frame every Agreements page sits in. There is no title or row of tabs here: each page opens with its own answer, and the
 * front page (overview.tsx) leads to the rest. A single agreement or template has its own way back.
 */
export function AgreementsLayout({ children }: { children: React.ReactNode }) {
  return <div className="mx-auto grid w-full max-w-6xl grid-cols-[minmax(0,1fr)] gap-5">{children}</div>;
}
