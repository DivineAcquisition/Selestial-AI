/**
 * Selestial Partners terms, privacy and help. The terms are generated from the program rules
 * (convex/lib/partners/rules.ts) and are a DRAFT for legal review until NEXT_PUBLIC_PARTNERS_TERMS_PUBLISHED=1.
 * They are not legal advice and are not approved terms until Selestial's counsel has reviewed them.
 */
import { Logo } from "@/components/brand/logo";
import { money, partnerHref, percent, RULES, termsPublished } from "@/lib/partners/content";

function Doc({ title, children, draft }: { title: string; children: React.ReactNode; draft?: boolean }) {
  return (
    <div data-site-glass className="glass-canvas min-h-screen text-[#211a35]">
      <div className="mx-auto max-w-3xl px-5 py-12">
        <a href={partnerHref("/")} className="inline-flex items-center gap-2.5" aria-label="Back to Selestial Partners">
          <Logo />
          <span className="rounded-full border border-[#d9cffd] bg-white px-2 py-0.5 text-xs font-semibold text-[#5126c7]">Partners</span>
        </a>
        <h1 className="mt-4 text-3xl font-semibold">{title}</h1>
        {draft ? <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="note">Draft for review. These terms are not yet in effect and nothing here is a promise of payment. Payouts begin only once final terms are published.</p> : null}
        <div className="prose-partners mt-8 grid gap-6 text-[15px] leading-relaxed text-[#3d3654] [&_h2]:text-lg [&_h2]:font-semibold [&_h2]:text-[#211a35] [&_li]:ml-5 [&_li]:list-disc">{children}</div>
      </div>
    </div>
  );
}

export function PartnerTerms() {
  const draft = !termsPublished();
  return (
    <Doc title="Selestial Partners program terms" draft={draft}>
      <p>Version {RULES.version}. These terms apply to Selestial Partners, Selestial&rsquo;s referral program. By joining you agree to them.</p>
      <section>
        <h2>1. Joining</h2>
        <ul>
          <li>Joining is free and does not require a Selestial subscription.</li>
          <li>Paying Selestial customers are activated when they join. Other applicants are reviewed by Selestial, which may approve or decline any application.</li>
          <li>Payouts are available only to partners in the United States, in US dollars, through a Stripe payout account. Before your first payout, Selestial reviews your account.</li>
        </ul>
      </section>
      <section>
        <h2>2. Referrals</h2>
        <ul>
          <li>A referral is a business that opens Selestial through your partner link, or enters your partner code, and then creates its Selestial account.</li>
          <li>If a business used more than one partner&rsquo;s link, the last partner link it opened within {RULES.attributionDays} days before creating its account receives the referral. The referral is fixed when the account is created.</li>
          <li>You cannot refer yourself, a business you own or control, or a business that is already a Selestial customer. Businesses already in conversation with Selestial qualify only if Selestial agrees.</li>
          <li>Selestial may correct a referral that was attributed in error. Corrections are recorded.</li>
        </ul>
      </section>
      <section>
        <h2>3. Commission</h2>
        <ul>
          <li>You earn {percent(RULES.rateBps)} of the amount a referred business actually pays for each of its first {RULES.paidInvoices} paid Selestial plan invoices (Operate or Recruiter), after discounts and credits and excluding taxes.</li>
          <li>Credit top-ups, messaging funds and other one-off purchases do not earn commission.</li>
          <li>Commission is earned only from payments Selestial has received and verified. Clicks, sign-ups, trials and unpaid invoices earn nothing.</li>
          <li>Amounts are calculated in cents and rounded down.</li>
          <li>Referred businesses receive no partner discount.</li>
          <li>You earn nothing for recruiting other partners or for other partners&rsquo; referrals.</li>
        </ul>
      </section>
      <section>
        <h2>4. Holding period, refunds and disputes</h2>
        <ul>
          <li>Each commission is held for {RULES.holdDays} days after the payment it comes from, then becomes available.</li>
          <li>If the payment is refunded, the matching share of the commission is reversed. A fully refunded invoice does not count toward the {RULES.paidInvoices} invoices.</li>
          <li>If a payment is disputed and the dispute is lost, the commission is reversed; if the dispute is won, it is restored.</li>
          <li>If a commission was already paid, the reversal is deducted from your future earnings and your balance may be negative until it is covered. Selestial will never debit your bank account. A balance that stays negative for {RULES.negativeReviewDays} days is reviewed by Selestial.</li>
        </ul>
      </section>
      <section>
        <h2>5. Payouts</h2>
        <ul>
          <li>Selestial pays available balances of {money(RULES.minimumPayoutCents)} or more once a month, around the {RULES.payoutDayOfMonth}th. Smaller balances carry over.</li>
          <li>Each monthly payout batch is approved by Selestial before it is sent. Selestial may hold payouts while it reviews suspected fraud, abuse or a breach of these terms, and will tell you why.</li>
          <li>Payouts are sent to your Stripe account; Stripe then pays your bank on your Stripe payout schedule. Stripe collects your identity, bank and tax information. You are responsible for your own taxes; Selestial may issue tax forms as required.</li>
        </ul>
      </section>
      <section>
        <h2>6. Promoting Selestial</h2>
        <ul>
          <li>Clearly disclose that you may earn a commission whenever you share your link.</li>
          <li>Describe Selestial accurately. Don&rsquo;t promise results, quote prices or offers that aren&rsquo;t published, or suggest you are Selestial.</li>
          <li>Don&rsquo;t send spam, text people who haven&rsquo;t agreed to hear from you, bid on Selestial&rsquo;s brand in paid search, or use misleading ads.</li>
        </ul>
      </section>
      <section>
        <h2>7. Ending or changing the program</h2>
        <ul>
          <li>You may leave at any time. Selestial may suspend or end a partner account for breach of these terms; earned commissions are not erased by suspension and are handled under these terms.</li>
          <li>Selestial may change these terms with notice. Changes do not alter commissions already earned under an earlier version.</li>
        </ul>
      </section>
      <p className="text-sm text-[#5b5472]">Questions: partners@selestial.io</p>
    </Doc>
  );
}

export function PartnerPrivacy() {
  return (
    <Doc title="Selestial Partners privacy" draft={!termsPublished()}>
      <section>
        <h2>What we keep about partners</h2>
        <ul>
          <li>Your name, sign-in email, country, whether you join as an individual or business, the public name, website, promotion channels and audience you give us.</li>
          <li>Your referrals, commissions, payouts and the history of changes to them.</li>
          <li>Your Stripe payout account&rsquo;s id and whether Stripe says it is ready. Stripe, not Selestial, holds your identity documents, bank details and tax forms, under Stripe&rsquo;s privacy policy.</li>
        </ul>
      </section>
      <section>
        <h2>Referral links</h2>
        <ul>
          <li>When someone opens a partner link we record the visit with a random id and save that id in a first-party cookie (selestial_ref) for {RULES.attributionDays} days. It contains no personal information and is not used for advertising.</li>
          <li>When the visitor creates a Selestial account, the id decides which partner the referral belongs to.</li>
        </ul>
      </section>
      <section>
        <h2>What partners see about referrals</h2>
        <p>Partners see a shortened business name, when it was referred, its referral status and the commissions it earned. Partners never see contact details, messages, payment methods or how the business uses Selestial.</p>
      </section>
      <p className="text-sm text-[#5b5472]">Selestial&rsquo;s full privacy notice also applies. Questions: privacy@selestial.io</p>
    </Doc>
  );
}

export function PartnerHelp() {
  const items = [
    { q: "I shared my link but don't see a referral.", a: "A referral appears when a business creates its Selestial account after opening your link. Visits alone don't create referrals. If the business used another device, they can enter your partner code when they create their company. If something still looks wrong, email partners@selestial.io and we'll review it." },
    { q: "Why is my commission pending?", a: `Commissions are held for ${RULES.holdDays} days after the payment, in case of a refund, then become available.` },
    { q: "Why haven't I been paid?", a: `Payouts need a verified Stripe payout account, Selestial's first-payout review, and an available balance of at least ${money(RULES.minimumPayoutCents)}. Earnings & payouts shows exactly what's missing.` },
    { q: "Why is my balance negative?", a: "A payment that earned you a commission was refunded after the commission was paid. Future earnings cover it; Selestial never takes money from your bank." },
    { q: "How do I change my bank details?", a: "Open Earnings & payouts and choose Update payout details. Stripe handles the change securely." },
  ];
  return (
    <Doc title="Partner help">
      {items.map((i) => (
        <section key={i.q}>
          <h2>{i.q}</h2>
          <p>{i.a}</p>
        </section>
      ))}
      <p className="text-sm text-[#5b5472]">Still stuck? Email partners@selestial.io.</p>
    </Doc>
  );
}
