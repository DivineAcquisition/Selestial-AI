"use client";

/** Location and contact, then the property's size: the first two steps of the reference flow. */
import { CheckCircle, House, MapPin } from "@phosphor-icons/react";
import { useRef, useState } from "react";

import { cn } from "@/lib/utils";

import { BATHROOM_CHOICES, bathroomFacts, bathroomsOf, BEDROOM_CHOICES, bookingEmailDisclosure, ROOM_LIMITS, waitlistWords } from "../../../convex/lib/booking/logic";
import { bookingPostalCode } from "../../../convex/lib/booking/area";
import { SIZE_SUBTITLE } from "../../../convex/lib/booking/definition";
import { copyOf, sectionOn, useBooking } from "./context";
import { BottomBar, Editable, Field, focusField, HomeSizePlan, Notice, Pill, SelectedMark, StepHeading } from "./parts";
import { Checkbox, RadioButtonGroup } from "@/components/ui/selection";
import { phoneWords } from "@/lib/app/client-words";

/**
 * A US number as it is typed. A phone's autofill gives "+1 (512) 555-0199": the country code comes off, instead of
 * pushing the last digit out of the box and saving somebody else's number. Another country's number stays as typed.
 */
export function formatPhone(value: string): string {
  if (/^\s*\+(?!1)/.test(value)) return `+${value.replace(/\D/g, "").slice(0, 15)}`;
  const d = value.replace(/\D/g, "").replace(/^1/, "").slice(0, 10);
  if (d.length < 4) return d;
  if (d.length < 7) return `(${d.slice(0, 3)}) ${d.slice(3)}`;
  return `(${d.slice(0, 3)}) ${d.slice(3, 6)}-${d.slice(6)}`;
}

export function TrustRow() {
  const { def } = useBooking();
  const trust = def.content.trust;
  if (!trust.length) return null;
  return (
    <Editable id="section:trust" label="trust statements" className="mt-6 flex flex-wrap justify-center gap-x-5 gap-y-2 text-[13px] text-[color:var(--bk-muted-text)]">
      {trust.map((t) => (
        <span key={t.id} className="inline-flex items-center gap-1.5">
          <CheckCircle className="h-4 w-4 text-[color:var(--bk-brand-text)]" aria-hidden weight="duotone" />
          {t.text}
        </span>
      ))}
    </Editable>
  );
}

/** The words a new form starts with. The line above them already says it, with the ZIP code. */
const STOCK_TITLE = "We don't serve this area yet.";

export function LocationStep() {
  const { def, view, actions, next, company } = useBooking();
  const copy = copyOf(def, "location").copy;
  // A link can fill the ZIP code in. It is offered for checking, never taken as an answer.
  const [linked] = useState(() => (typeof window === "undefined" ? "" : (new URLSearchParams(window.location.search).get("zip") ?? "").replace(/[^\w -]/g, "").slice(0, 10)));
  const relinked = view?.status === "active" && bookingPostalCode(linked) !== null && bookingPostalCode(linked) !== view.postalCode;
  const [zip, setZip] = useState(relinked ? linked : (view?.postalCode ?? linked));
  const [first, setFirst] = useState(view?.contact?.firstName ?? "");
  const [last, setLast] = useState(view?.contact?.lastName ?? "");
  const [email, setEmail] = useState(view?.contact?.email ?? "");
  const [phone, setPhone] = useState(formatPhone(view?.contact?.phone?.replace(/^\+1/, "") ?? ""));
  // Optional and unchecked: shown only when the company has published its texting wording, which a yes is recorded against.
  const [textOk, setTextOk] = useState(view?.contact?.textOk === true && view?.contact?.textVersion === company.texting?.version);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [editingZip, setEditingZip] = useState(!view?.postalCode || relinked);
  const [requestZip, setRequestZip] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [tried, setTried] = useState(false);

  const submitZip = async (event: React.FormEvent) => {
    event.preventDefault();
    const code = bookingPostalCode(zip);
    if (!code) {
      setError("Enter a 5-digit ZIP code, like 02108.");
      return focusField("bk-zip");
    }
    setRequestZip(null);
    setBusy(true);
    setError(null);
    const result = view ? await actions.setLocation(code) : await actions.start(code);
    setBusy(false);
    if (!result.ok) {
      setError(result.why);
      return focusField("bk-zip");
    }
    setZip(code);
    setEditingZip(false);
    // Answered: reloading the page doesn't ask about the link's ZIP code again.
    const url = new URL(window.location.href);
    if (url.searchParams.has("zip")) {
      url.searchParams.delete("zip");
      window.history.replaceState(null, "", url);
    }
  };

  // A page that arranges a visit first has no price to promise.
  const visitFirst = def.behavior.mode === "walkthrough_request";
  const outOfArea = view?.outOfArea === true;
  const requestOpen = outOfArea && def.behavior.outOfArea === "request" && requestZip === view?.postalCode;
  const digits = phone.replace(/\D/g, "").length;
  const problems = {
    "bk-first": first.trim() ? null : "Enter your first name.",
    "bk-last": last.trim() ? null : "Enter your last name.",
    "bk-email": /^\S+@\S+\.\S+$/.test(email.trim()) ? null : "Enter an email address like name@example.com.",
    "bk-phone": digits === 10 || (phone.startsWith("+") && digits >= 8) ? null : "Enter a 10-digit phone number.",
  };
  const problem = (id: keyof typeof problems) => (tried ? problems[id] : null);

  const submitContact = async (event: React.FormEvent) => {
    event.preventDefault();
    if (busy || (outOfArea && !requestOpen)) return;
    setTried(true);
    const wrong = (Object.keys(problems) as (keyof typeof problems)[]).find((id) => problems[id]);
    if (wrong) return focusField(wrong);
    setBusy(true);
    setError(null);
    const saved = await actions.setContact({ firstName: first, lastName: last, email, phone, textOk: textOk && !!company.texting, ...(textOk && company.texting ? { textVersion: company.texting.version } : {}) });
    if (!saved.ok) {
      setBusy(false);
      return setError(saved.why);
    }
    if (outOfArea) {
      const sentResult = def.behavior.outOfArea === "request" ? await actions.sendRequest() : { ok: true as const };
      setBusy(false);
      if (!sentResult.ok) return setError(sentResult.why);
      return setSent(true);
    }
    setBusy(false);
    next();
  };

  const changeZip = () => {
    setError(null);
    setEditingZip(true);
    focusField("bk-zip");
  };
  const showZipForm = !view || editingZip;
  return (
    <div className="mx-auto max-w-xl px-4 py-8 @3xl:py-14">
      <StepHeading id="copy:location" title={copy.title} subtitle={copy.subtitle} />
      {sectionOn(def, "location", "promo_banner") && def.content.promo.text ? (
        <Editable id="section:promo_banner" label="the offer banner" className="mb-6 rounded-[var(--bk-radius)] border border-[rgb(var(--bk-brand-rgb)/0.3)] bg-[rgb(var(--bk-brand-rgb)/0.08)] p-4 text-center text-sm font-medium text-[color:var(--bk-brand-text)]">
          {def.content.promo.text}
        </Editable>
      ) : null}
      <div className="bk-card space-y-5 p-5 @2xl:p-6">
        {showZipForm ? (
          // Two forms, never one reused: "Change ZIP code" would otherwise become this form's submit button mid-press and
          // send the old ZIP code again.
          <form key="zip" onSubmit={submitZip} className="space-y-4 bk-rise">
            <Field id="bk-zip" label="Your ZIP code" help="We check your ZIP code against our service area." error={error}>
              <input id="bk-zip" className="bk-input h-14 text-center text-lg" inputMode="numeric" autoComplete="postal-code" maxLength={10} placeholder="12345" aria-invalid={Boolean(error)} aria-describedby="bk-zip-error" value={zip} onChange={(e) => setZip(e.target.value.replace(/[^\w -]/g, ""))} />
            </Field>
            <button type="submit" disabled={busy} className="bk-btn h-12 w-full text-base @2xl:h-14 @2xl:text-lg">
              {busy ? "Checking…" : copy.button || "Continue"}
            </button>
          </form>
        ) : sent ? (
          <div className="space-y-3 py-4 text-center bk-rise">
            <div className="mx-auto grid h-16 w-16 place-items-center rounded-full bg-[rgb(var(--bk-brand-rgb)/0.1)]">
              <CheckCircle className="h-8 w-8 text-[color:var(--bk-brand-text)]" aria-hidden weight="duotone" />
            </div>
            <h2 className="text-xl font-semibold">Thanks, {first}.</h2>
            <p className="text-sm text-[color:var(--bk-muted-text)]">{def.behavior.outOfArea === "request" ? `${company.name} has your details and will reach out if they can help.` : `Please contact ${company.name} directly.`}</p>
          </div>
        ) : (
          <form key="contact" onSubmit={submitContact} className="space-y-5 bk-rise">
            {outOfArea ? (
              <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 p-4 text-left">
                <MapPin className="mt-0.5 h-6 w-6 shrink-0 text-amber-700" aria-hidden weight="duotone" />
                <div>
                  <Editable id="content:outOfArea" label="the out-of-area message">
                    <h2 role="alert" className="font-semibold text-amber-900">{view?.outOfAreaPlace === "address" ? "We don't currently serve that address" : `We don't currently serve ${view?.postalCode}`}</h2>
                    {def.content.outOfAreaTitle && def.content.outOfAreaTitle !== STOCK_TITLE ? <p data-editable-text className="text-sm text-amber-900">{def.content.outOfAreaTitle}</p> : null}
                    {def.behavior.outOfArea === "request" ? <p data-editable-text className="text-sm text-amber-800">{def.content.outOfAreaBody}</p> : null}
                  </Editable>
                </div>
              </div>
            ) : (
              <div className="flex items-start gap-3 rounded-lg bg-[var(--bk-muted)] p-4 text-left">
                <CheckCircle className="mt-0.5 h-6 w-6 shrink-0 text-[color:var(--bk-brand-text)]" aria-hidden weight="duotone" />
                <div>
                  <p className="font-semibold">{view?.areaPending ? "We'll check your exact address in a moment" : `Good news: we serve ${view?.postalCode}.`}</p>
                  <p className="text-sm text-[color:var(--bk-muted-text)]">{view?.areaPending ? "You can see prices and times now. Nothing is booked or charged until we know we serve your address." : visitFirst ? "Enter your details, then tell us what you need cleaned." : "Enter your details and we'll show the price for your property."}</p>
                </div>
              </div>
            )}
            {outOfArea ? (
              <button type="button" onClick={changeZip} className="bk-btn h-12 w-full text-base">
                Change ZIP code
              </button>
            ) : null}
            {outOfArea && view?.waitlist && !requestOpen ? <Waitlist key={view.postalCode} /> : null}
            {outOfArea && !requestOpen && def.behavior.outOfArea === "request" ? (
              <button
                type="button"
                onClick={() => {
                  setRequestZip(view?.postalCode ?? null);
                  focusField("bk-first");
                }}
                className="bk-btn-outline h-12 w-full"
              >
                Ask about future service
              </button>
            ) : outOfArea && !requestOpen ? (
              <p className="text-sm text-[color:var(--bk-muted-text)]">{company.phone ? `Call ${phoneWords(company.phone)}` : company.email ? `Email ${company.email}` : `Contact ${company.name}`} to ask about service in your area.</p>
            ) : (
              <>
                {requestOpen ? (
                  <Notice tone="info" title="This is a question, not a booking">
                    Nothing is reserved and nothing is charged. {company.name} contacts you if they can serve {view?.postalCode}.
                  </Notice>
                ) : null}
                <div className="grid grid-cols-2 gap-4">
                  <Field id="bk-first" label="First name" required error={problem("bk-first")}>
                    <input id="bk-first" className="bk-input" autoComplete="given-name" aria-invalid={Boolean(problem("bk-first"))} aria-describedby="bk-first-error" value={first} onChange={(e) => setFirst(e.target.value)} />
                  </Field>
                  <Field id="bk-last" label="Last name" required error={problem("bk-last")}>
                    <input id="bk-last" className="bk-input" autoComplete="family-name" aria-invalid={Boolean(problem("bk-last"))} aria-describedby="bk-last-error" value={last} onChange={(e) => setLast(e.target.value)} />
                  </Field>
                </div>
                <Field id="bk-email" label="Email" required error={problem("bk-email")}>
                  <input id="bk-email" type="email" className="bk-input" autoComplete="email" inputMode="email" aria-invalid={Boolean(problem("bk-email"))} aria-describedby="bk-email-note bk-email-error" value={email} onChange={(e) => setEmail(e.target.value)} />
                  <p id="bk-email-note" className="mt-1.5 text-xs text-[color:var(--bk-muted-text)]">{bookingEmailDisclosure(company.name)}</p>
                </Field>
                <Field id="bk-phone" label="Phone number" required error={problem("bk-phone")}>
                  <input id="bk-phone" type="tel" className="bk-input" autoComplete="tel" aria-invalid={Boolean(problem("bk-phone"))} aria-describedby="bk-phone-error" value={phone} onChange={(e) => setPhone(formatPhone(e.target.value))} />
                </Field>
                {company.texting ? (
                  <label className="flex items-start gap-3 rounded-[var(--bk-radius)] border border-[color:var(--bk-hairline)] p-3 text-left text-xs leading-5 text-[color:var(--bk-muted-text)]">
                    <Checkbox checked={textOk} onCheckedChange={(checked) => setTextOk(checked)} className="mt-0.5 shrink-0" />
                    <span>
                      <span className="block text-sm font-medium text-[color:var(--bk-text,inherit)]">Text messages (optional)</span>
                      {company.texting.consent}{" "}
                      <a href={company.texting.terms} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                        Texting Terms
                      </a>{" "}
                      ·{" "}
                      <a href={company.texting.privacy} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                        Privacy Policy
                      </a>
                    </span>
                  </label>
                ) : null}
                {error ? <Notice tone="bad" title={error} /> : null}
                <button type="submit" disabled={busy} className={cn("h-12 w-full text-base @2xl:h-14 @2xl:text-lg", outOfArea ? "bk-btn-outline" : "bk-btn")}>
                  {busy ? "Saving…" : outOfArea ? "Send my question" : visitFirst ? "Continue" : "See my price"}
                </button>
              </>
            )}
            {outOfArea ? null : (
              <button type="button" onClick={changeZip} className="min-h-11 text-sm font-medium text-[color:var(--bk-brand-text)] underline underline-offset-2">
                ← Change ZIP code ({view?.postalCode})
              </button>
            )}
          </form>
        )}
      </div>
      {sectionOn(def, "location", "trust") ? <TrustRow /> : null}
    </div>
  );
}

const roomChip = (active: boolean) => cn("h-11 rounded-lg border text-sm font-semibold", active ? "border-[var(--bk-brand)] bg-[var(--bk-brand)] text-[color:var(--bk-on-brand)]" : "border-[color:var(--bk-hairline)] bg-white hover:border-[rgb(var(--bk-brand-rgb)/0.5)]");

/**
 * Bedrooms or bathrooms: the usual counts as buttons, and any other as a number the customer types. Nothing is priced as
 * "6 or more": a larger home gives its own count, which the server prices or hands to the team.
 */
function RoomCount({ id, label, choices, words, value, onChange, half, max, columns }: { id: string; label: string; choices: readonly number[]; words?: (n: number) => string; value: number | undefined; onChange: (n: number | undefined) => void; half?: boolean; max: number; columns: string }) {
  const listed = value === undefined || choices.includes(value);
  const [more, setMore] = useState(!listed);
  const [typed, setTyped] = useState(listed ? "" : String(value));
  const open = more || !listed;
  const type = (raw: string) => {
    const text = raw.replace(half ? /[^\d.]/g : /\D/g, "").slice(0, 4);
    setTyped(text);
    const n = Number(text);
    onChange(text && Number.isFinite(n) && n <= max && Number.isInteger(half ? n * 2 : n) ? n : undefined);
  };
  return (
    <fieldset>
      <legend className="mb-2 text-sm font-medium">{label}</legend>
      <RadioButtonGroup aria-label={label} className={cn("grid gap-2", columns)}>
        {choices.map((n) => (
          <button key={n} type="button" role="radio" aria-checked={!open && value === n} onClick={() => { setMore(false); onChange(n); }} className={roomChip(!open && value === n)}>
            {words?.(n) ?? n}
          </button>
        ))}
        <button type="button" role="radio" aria-checked={open} onClick={() => { setMore(true); onChange(undefined); focusField(id); }} className={roomChip(open)}>
          More
        </button>
      </RadioButtonGroup>
      {open ? (
        <div className="mt-3">
          <Field id={id} label={`How many ${label.toLowerCase()}?`} required help={half ? "Count a half bath as 0.5." : undefined}>
            <input id={id} className="bk-input text-center text-lg" inputMode={half ? "decimal" : "numeric"} value={typed} onChange={(e) => type(e.target.value)} />
          </Field>
        </div>
      ) : null}
    </fieldset>
  );
}

/** A home past what is priced online: about how large, a few words if they like, and the team takes it from there. */
function QuoteRequest({ unit, from, area, others }: { unit: "sq_ft" | "sq_m" | null; from: number | null; area: number | undefined; others: (() => void) | null }) {
  const { def, view, actions, company } = useBooking();
  const [size, setSize] = useState(area && area !== from ? String(area) : "");
  const [notes, setNotes] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const word = unit === "sq_m" ? "square meters" : "square feet";
  return (
    <form
      className="bk-card mx-auto mb-6 max-w-xl space-y-4 p-5 text-left bk-rise @3xl:p-6"
      onSubmit={async (event) => {
        event.preventDefault();
        if (busy) return;
        setBusy(true);
        setError(null);
        const result = await actions.askForQuote({ ...(size ? { area: Number(size) } : {}), ...(notes.trim() ? { notes } : {}) });
        setBusy(false);
        if (!result.ok) setError(result.why);
      }}
    >
      <Editable id="content:request" label="the request message">
        <h2 data-editable-text className="text-lg font-semibold">{def.content.requestTitle}</h2>
        <p data-editable-text className="text-sm text-[color:var(--bk-muted-text)]">{def.content.requestBody}</p>
      </Editable>
      {unit ? (
        <Field id="bk-quote-area" label={`About how many ${word}? (optional)`}>
          <input id="bk-quote-area" className="bk-input" inputMode="numeric" value={size} onChange={(e) => setSize(e.target.value.replace(/\D/g, "").slice(0, 7))} />
        </Field>
      ) : null}
      <Field id="bk-quote-notes" label="Anything the team should know? (optional)">
        <textarea id="bk-quote-notes" className="bk-input resize-none" maxLength={300} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </Field>
      <p className="text-sm text-[color:var(--bk-muted-text)]">
        {company.name} replies to {view?.contact?.email ?? "you"}. No time is reserved and nothing is charged.
      </p>
      {error ? <Notice tone="bad" title={error} /> : null}
      <button type="submit" disabled={busy} className="bk-btn h-12 w-full text-base">
        {busy ? "Sending…" : "Ask for a quote"}
      </button>
      {others ? (
        <button type="button" onClick={others} className="mx-auto block min-h-11 text-sm font-medium text-[color:var(--bk-brand-text)] underline underline-offset-2">
          See what can be booked online
        </button>
      ) : null}
    </form>
  );
}

/** Outside the area: an email to hear when that changes. Not a question and not a booking, so nobody has to answer it. */
function Waitlist() {
  const { view, actions, company } = useBooking();
  const [email, setEmail] = useState(view?.contact?.email ?? "");
  const [state, setState] = useState<"idle" | "busy" | "joined">("idle");
  const [error, setError] = useState<string | null>(null);
  if (state === "joined") return <Notice tone="good" title="You're on the list">{waitlistWords(company.name, view?.postalCode ?? "")}</Notice>;
  const join = async () => {
    if (state === "busy") return;
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setError("Enter an email address like name@example.com.");
      return focusField("bk-waitlist");
    }
    setState("busy");
    setError(null);
    const result = await actions.joinWaitlist(email.trim());
    setState(result.ok ? "joined" : "idle");
    if (!result.ok) setError(result.why);
  };
  // Drawn inside the contact form, so it is a group with its own button: a form in a form sends the outer one.
  return (
    <div role="group" aria-label="Waitlist" className="space-y-3 rounded-lg border border-[color:var(--bk-hairline)] p-4 text-left">
      <Field id="bk-waitlist" label={`Hear when ${view?.postalCode} is served`} help={waitlistWords(company.name, view?.postalCode ?? "")} error={error}>
        <input
          id="bk-waitlist"
          type="email"
          className="bk-input"
          autoComplete="email"
          inputMode="email"
          aria-invalid={Boolean(error)}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            e.preventDefault();
            void join();
          }}
        />
      </Field>
      <button type="button" disabled={state === "busy"} onClick={() => void join()} className="bk-btn-outline h-11 w-full">
        {state === "busy" ? "Saving…" : "Join the waitlist"}
      </button>
    </div>
  );
}

export function SizeStep() {
  const { def, view, actions, next, back } = useBooking();
  const copy = copyOf(def, "size").copy;
  const plan = view?.size;
  const home = view?.home ?? {};
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [area, setArea] = useState(home.area && (!home.sizeKey || home.exact) ? String(home.area) : "");
  const [bedrooms, setBedrooms] = useState<number | undefined>(home.bedrooms);
  const [baths, setBaths] = useState<number | undefined>(bathroomsOf(home));
  const [beds, setBeds] = useState(home.beds !== undefined ? String(home.beds) : "");

  const more = useRef<HTMLDivElement>(null);
  const [units, setUnits] = useState(home.units !== undefined ? String(home.units) : "");

  if (!plan) return null;
  const cards = plan.area?.kind === "cards" ? plan.area : null;
  const exact = cards?.exactFor.length ? cards.exactFor : null;
  const typed = plan.area?.kind === "input" || exact !== null || plan.rooms || plan.beds || plan.units !== null;

  const save = async (facts: Parameters<typeof actions.setHome>[0], advance: boolean) => {
    setBusy(true);
    setError(null);
    const result = await actions.setHome(facts);
    setBusy(false);
    if (!result.ok) return setError(result.why);
    // Past what is priced online: the short request is right here, not a price and a calendar.
    if (advance && !result.oversize) next();
  };
  const oversize = view?.oversize === true;
  // A focused clean, say, can still be booked for a home of any size.
  const bookable = view?.offers.some((o) => o.outcomeFor.kind !== "request" && o.outcomeFor.kind !== "unavailable");

  const roomsReady = !plan.rooms || (bedrooms !== undefined && baths !== undefined);
  // "5,001+" says too little for a price per square foot.
  const open = exact !== null && home.sizeKey?.endsWith("-up") === true;
  const areaReady = !plan.area || (cards && !(open && !area) ? Boolean(home.sizeKey) || Number(area) > 0 : Number(area) > 0);
  const bedsReady = !plan.beds || Number(beds) > 0;
  const unitsReady = !plan.units?.required || Number(units) > 0;
  const ready = roomsReady && areaReady && bedsReady && unitsReady;
  const pickCard = async (key: string) => {
    // A card alone answers everything: go straight on, as the reference does. Otherwise on to what else is asked here.
    setArea("");
    await save({ sizeKey: key }, !typed);
    if (typed) more.current?.scrollIntoView({ block: "center", behavior: "smooth" });
  };
  const finish = async () => {
    const facts: Parameters<typeof actions.setHome>[0] = {};
    if ((plan.area?.kind === "input" || exact) && Number(area) > 0) facts.area = Number(area);
    if (plan.rooms && bedrooms !== undefined && baths !== undefined) Object.assign(facts, { bedrooms }, bathroomFacts(baths));
    if (plan.beds) facts.beds = Number(beds);
    if (plan.units && Number(units) > 0) facts.units = Number(units);
    await save(facts, true);
  };

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 @3xl:px-6 @3xl:py-12">
      {oversize ? <QuoteRequest unit={plan.area?.unit ?? null} from={cards?.customQuoteFrom ?? null} area={home.area} others={bookable ? next : null} /> : null}
      <StepHeading id="copy:size" title={oversize ? "Or change the size." : copy.title} subtitle={cards?.usual && !exact && copy.subtitle === SIZE_SUBTITLE ? "Choose the range that matches. An estimate is fine." : copy.subtitle} icon={<House className="h-7 w-7 @3xl:h-8 @3xl:w-8" aria-hidden weight="duotone" />} />
      {cards ? (
        <Editable id="sizes" label="size labels">
          {/* Many ranges sit two to a row on a phone, so the whole list is one short scroll. */}
          <RadioButtonGroup aria-label="Property size" className={cn("mb-6 grid gap-3 @3xl:grid-cols-3 @3xl:gap-5", cards.cards.length > 5 ? "grid-cols-2" : "grid-cols-1")}>
            {cards.cards.map((card, index) => {
              const selected = home.sizeKey === card.key;
              return (
                <button key={card.key} type="button" role="radio" aria-checked={selected} data-selected={selected} disabled={busy} onClick={() => void pickCard(card.key)} className={cn("bk-select-card text-center @3xl:p-5", cards.cards.length > 5 ? "px-2 py-3" : "p-4")}>
                  {selected ? <SelectedMark /> : null}
                  {def.theme.showIllustrations ? <HomeSizePlan index={index} total={cards.cards.length} selected={selected} small={cards.cards.length > 5} /> : null}
                  <span className={cn("mb-1 block text-center font-bold @3xl:text-xl", cards.cards.length > 5 ? "text-sm @lg:text-lg" : "text-lg")}>{card.label}</span>
                  {card.sublabel ? <span className="block text-center text-sm text-[color:var(--bk-brand-text)]">{card.sublabel}</span> : null}
                </button>
              );
            })}
          </RadioButtonGroup>
          {cards.customQuoteFrom !== null && !oversize ? (
            <div className="bk-card mb-6 bg-[var(--bk-muted)] p-5 text-center @3xl:p-6">
              <p className="mb-3 text-base font-medium text-[color:var(--bk-brand-text)] @3xl:text-lg">{def.sizes.customQuoteTitle}</p>
              <button type="button" disabled={busy} onClick={() => void save({ sizeKey: `area-${cards.customQuoteFrom}-custom` }, true)} className="inline-flex h-10 items-center gap-2 rounded-[calc(var(--bk-radius)*0.75)] bg-[var(--bk-ink)] px-5 text-sm font-semibold text-white hover:opacity-90">
                {def.sizes.customQuoteButton}
              </button>
            </div>
          ) : null}
        </Editable>
      ) : null}
      <div ref={more} />
      {exact ? (
        <div className="bk-card mx-auto mb-6 max-w-xl p-5 @2xl:p-6">
          <Field id="bk-area" label={open ? "How many square feet?" : "Know the exact size? (optional)"} required={open} help={`${exact.join(" and ")} ${exact.length > 1 ? "are" : "is"} priced by the square foot. ${open ? "" : "Without a number, the largest size in your range is used."}`}>
            <input id="bk-area" className="bk-input text-center text-lg" inputMode="numeric" placeholder="Square feet" value={area} onChange={(e) => setArea(e.target.value.replace(/\D/g, "").slice(0, 7))} />
          </Field>
        </div>
      ) : null}
      {plan.area?.kind === "input" ? (
        <div className="bk-card mx-auto mb-6 max-w-md p-5">
          <Field id="bk-area" label={`Size (${plan.area.unit === "sq_ft" ? "square feet" : "square meters"})`} required help="An estimate is fine. The team confirms on the day.">
            <input id="bk-area" className="bk-input text-center text-lg" inputMode="numeric" value={area} onChange={(e) => setArea(e.target.value.replace(/\D/g, "").slice(0, 7))} />
          </Field>
        </div>
      ) : null}
      {plan.rooms ? (
        <div className="bk-card mx-auto mb-6 max-w-xl space-y-5 p-5 @2xl:p-6">
          <RoomCount id="bk-bedrooms" label="Bedrooms" choices={BEDROOM_CHOICES} words={(n) => (n === 0 ? "Studio" : String(n))} value={bedrooms} onChange={setBedrooms} max={ROOM_LIMITS.bedrooms} columns="grid-cols-4 @2xl:grid-cols-7" />
          <RoomCount id="bk-bathrooms" label="Bathrooms" choices={BATHROOM_CHOICES} value={baths} onChange={setBaths} half max={ROOM_LIMITS.bathrooms} columns="grid-cols-4 @2xl:grid-cols-8" />
        </div>
      ) : null}
      {plan.beds ? (
        <div className="bk-card mx-auto mb-6 max-w-md p-5">
          <Field id="bk-beds" label="Beds to make" required>
            <input id="bk-beds" className="bk-input text-center text-lg" inputMode="numeric" value={beds} onChange={(e) => setBeds(e.target.value.replace(/\D/g, "").slice(0, 2))} />
          </Field>
        </div>
      ) : null}
      {plan.units !== null ? (
        <div className="bk-card mx-auto mb-6 max-w-md p-5">
          <Field id="bk-units" label={`How many ${plan.units.word}s?`} required={plan.units.required} help={plan.units.required ? undefined : `Only for ${plan.units.services.join(" or ")}.`}>
            <input id="bk-units" className="bk-input text-center text-lg" inputMode="numeric" value={units} onChange={(e) => setUnits(e.target.value.replace(/\D/g, "").slice(0, 2))} />
          </Field>
        </div>
      ) : null}
      {error ? <Notice tone="bad" title={error} /> : null}
      {typed ? (
        <div className="hidden justify-center @3xl:flex">
          <button type="button" disabled={!ready || busy} onClick={() => void finish()} className="bk-btn h-12 min-w-[220px] px-8 text-base">
            {busy ? "Saving…" : copy.button || "Continue"}
          </button>
        </div>
      ) : null}
      <BottomBar onBack={back ?? undefined} onContinue={typed ? () => void finish() : home.sizeKey ? next : undefined} continueLabel={copy.button || "Continue"} disabled={!ready} busy={busy} />
      {view && view.requestWords && home.area && !oversize ? (
        <div className="mx-auto mt-4 max-w-xl">
          <Pill tone="muted">{view.requestWords}</Pill>
        </div>
      ) : null}
    </div>
  );
}
