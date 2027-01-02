"use client";

/** One person's month as a ledger: earned, paid, and what they are owed after each line. It ends at what they are owed now. */
import { OpenButton } from "@/components/app/open-button";
import { FOCUS, PAPER } from "@/components/app/white-glass";
import { calendarDate, usd } from "@/lib/app/finance";
import type { BookLine, Books } from "@/lib/app/pay-books";
import { cn } from "@/lib/utils";

/** On a wide page the last column is this one, not the phone's hidden one after it. */
const LAST = "@2xl/main:pr-7!";
const NUM = "text-right font-medium tabular-nums";
/** A total, ruled off twice the way a bookkeeper does. */
const Total = ({ children }: { children: string }) => <span className="inline-block border-b-[3px] border-double border-strong pb-0.5">{children}</span>;
const None = () => <span className="text-muted-foreground"><span aria-hidden>–</span><span className="sr-only">nothing</span></span>;

export function BookTable({ books: b, title, onOpen }: { books: Books; title: string; onOpen: (line: BookLine) => void }) {
  const wide = "hidden @2xl/main:table-cell", narrow = "@2xl/main:hidden";
  return (
    <div className={cn(PAPER, "overflow-hidden")}>
      <table className="w-full border-collapse text-[0.95rem]">
        <caption className="sr-only">{title}, day by day</caption>
        <thead>
          <tr className="text-left text-[13px] text-muted-foreground [&>th]:px-3 [&>th]:py-3 [&>th]:font-medium [&>th:first-child]:pl-4.5 [&>th:last-child]:pr-4.5 @2xl/main:[&>th:first-child]:pl-7 @2xl/main:[&>th:last-child]:pr-7">
            <th scope="col">Date</th><th scope="col">What</th>
            <th scope="col" className={cn(wide, "text-right")}>Earned</th><th scope="col" className={cn(wide, "text-right")}>Paid</th><th scope="col" className={cn(wide, LAST, "text-right")}>Owed</th>
            <th scope="col" className={cn(narrow, "text-right")}>Amount</th>
          </tr>
        </thead>
        <tbody className="[&>tr]:border-t [&>tr]:border-[#ece9f5] dark:[&>tr]:border-white/10 [&>tr>td]:px-3 [&>tr>td]:py-3 [&>tr>td:first-child]:pl-4.5 [&>tr>td:last-child]:pr-4.5 @2xl/main:[&>tr>td:first-child]:pl-7 @2xl/main:[&>tr>td:last-child]:pr-7">
          {b.lines.map((l) => (
            <tr key={l.id} className={l.open ? "bg-brand-500/[.05] dark:bg-brand-500/15" : undefined}>
              <td className="w-px whitespace-nowrap text-muted-foreground">{calendarDate(l.date, false)}</td>
              <td className="min-w-0">
                <OpenButton onClick={() => onOpen(l)} className={cn("rounded text-left font-semibold text-strong underline-offset-4 hover:underline", FOCUS)}>{l.label}</OpenButton>
                <span className="block text-[13px] leading-snug text-muted-foreground @4xl/main:ml-2 @4xl/main:inline">{l.detail}{l.pending ? ", not confirmed yet" : ""}</span>
              </td>
              <td className={cn(wide, NUM, "text-strong")}>{l.earnedCents === null ? <None /> : usd(l.earnedCents)}</td>
              <td className={cn(wide, NUM, "text-strong")}>{l.paidCents === null ? <None /> : usd(l.paidCents)}</td>
              <td className={cn(wide, LAST, NUM, "font-semibold text-strong")}>{usd(l.owedCents)}</td>
              <td className={cn(narrow, NUM, "text-strong")}>{l.earnedCents === null ? `−${usd(l.paidCents!)}` : `+${usd(l.earnedCents)}`}<span className="block text-xs font-normal text-muted-foreground">owed {usd(l.owedCents)}</span></td>
            </tr>
          ))}
          {b.openingCents ? <tr><td /><td className="text-muted-foreground">Owed from before</td><td className={wide} /><td className={wide} /><td className={cn(wide, LAST, NUM, "text-muted-foreground")}>{usd(b.openingCents)}</td><td className={cn(narrow, NUM, "text-muted-foreground")}>{usd(b.openingCents)}</td></tr> : null}
          {b.lines.length || b.openingCents ? null : <tr><td colSpan={6} className="py-8 text-center text-sm text-muted-foreground">Nothing yet this month.</td></tr>}
        </tbody>
        <tfoot>
          <tr className="border-t-[1.5px] border-strong text-base font-semibold text-strong [&>*]:px-3 [&>*]:py-4 [&>*:first-child]:pl-4.5 [&>*:last-child]:pr-4.5 @2xl/main:[&>*:first-child]:pl-7 @2xl/main:[&>*:last-child]:pr-7">
            <td /><th scope="row" className="text-left font-semibold">{title}</th>
            <td className={cn(wide, "text-right tabular-nums")}><Total>{usd(b.earnedCents)}</Total></td>
            <td className={cn(wide, "text-right tabular-nums")}><Total>{usd(b.paidCents)}</Total></td>
            <td className={cn(wide, LAST, "text-right tabular-nums")}><Total>{usd(b.closingCents)}</Total></td>
            <td className={cn(narrow, "text-right tabular-nums")}><Total>{usd(b.closingCents)}</Total><span className="block text-xs font-normal text-muted-foreground">owed now</span></td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}
