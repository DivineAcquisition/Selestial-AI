/**
 * The free resources at /resources (docs/website/04-resources.md): calculators, checklists and plans a cleaning company
 * owner can use without signing up. Everything a page says lives here or in the tool it shows, so the page, its
 * structured data, llms.txt and the tests read the same words.
 *
 * What never goes in: a market price, an average, a wage, a customer, a result or an expert we made up. A number is the
 * reader's own or is labelled an example. A fact from outside Selestial names its source and the day it was read.
 */
import type { AgentPageId } from "../marketing/agent-pages";
import { RESOURCES_PATH } from "./paths";

export { RESOURCES_PATH };

export const RESOURCE_IDS = ["house-cleaning-price-calculator", "commercial-cleaning-bid-calculator", "cleaning-quote-follow-up", "cleaning-service-agreement", "cleaner-interview-questions", "cleaning-checklists", "cleaner-call-out-plan"] as const;
export type ResourceId = (typeof RESOURCE_IDS)[number];

export type Source = { label: string; publisher: string; url: string; /** What we use it for, in our words. */ says: string; checkedOn: string };

export type Resource = {
  id: ResourceId;
  /** A draft has no link and no sitemap entry, is marked noindex, and doesn't open on the live site (canOpen). */
  status: "published" | "draft";
  job: JobId;
  kind: "Calculator" | "Checklists" | "Plan" | "Questions" | "Schedule" | "Agreement";
  agent: Extract<AgentPageId, "sales" | "quality" | "dispatch" | "recruiter" | "retention">;
  /** The short name used in links, breadcrumbs and the footer of other pages. */
  name: string;
  /** The page's one H1: the question an owner types. */
  title: string;
  /** Search result title and description. */
  metaTitle: string;
  description: string;
  /** The answer, before anything else on the page. */
  answer: string;
  /** The hub's line: what you leave with. */
  gives: string;
  mistakes: { title: string; body: string }[];
  questions: { q: string; a: string }[];
  related: ResourceId[];
  /** How Selestial does this job, in one line. The agent's own page says the rest. */
  selestial: { title: string; body: string };
  sources: Source[];
  /** The day a person last checked every word and link here. Never the build's date. */
  checkedOn: string;
};

export type JobId = "price" | "win" | "hire" | "run";
export const JOBS: Record<JobId, { title: string; lead: string }> = {
  price: { title: "Price your work", lead: "Know what a visit costs you before you name a number." },
  win: { title: "Win the work", lead: "Turn a quote into a booking without chasing." },
  hire: { title: "Hire and train", lead: "Find people you’d send to your best customer." },
  run: { title: "Run your visits", lead: "The same clean every time, even on a bad morning." },
};

const CHECKED = "2026-12-26";

export const RESOURCES: Record<ResourceId, Resource> = {
  "house-cleaning-price-calculator": {
    id: "house-cleaning-price-calculator",
    status: "published",
    job: "price",
    kind: "Calculator",
    agent: "sales",
    name: "House cleaning price calculator",
    title: "How much should you charge to clean a house?",
    metaTitle: "House cleaning price calculator: how much should you charge?",
    description: "Work out what to charge for a house cleaning from your own pay, drive time, supplies and bills. See every line of the math. Free, no email.",
    answer: "Add up what the visit costs you. Then divide by what’s left after your profit: for a 20% profit, divide by 0.80. A visit that costs $160 should be $200.",
    gives: "A price built from your own costs, and what today’s price really leaves you.",
    mistakes: [
      { title: "Adding 20% instead of keeping 20%", body: "Add 20% to a $160 cost and you charge $192. That leaves $32, which is about 17% of the price. To keep 20%, divide by 0.80 and charge $200." },
      { title: "Counting hours on the clock, not hours you pay for", body: "Two people for two and a half hours is five paid hours, not two and a half." },
      { title: "Leaving out the drive", body: "In the US, time an employee spends going from one job to the next during the workday is generally paid work time. If you pay for it, it belongs in the price." },
      { title: "Working for free", body: "If you clean too, put in pay for yourself. Otherwise the price only works until you hire someone to take your place." },
      { title: "One price for the first visit and every visit", body: "A first clean usually takes longer. Run the calculator twice: once with the first visit’s hours, once with a normal visit’s." },
    ],
    questions: [
      { q: "Why doesn’t it tell me the going rate?", a: "Because an average can’t see your costs. Work out the least you can charge first, then ask a few companies near you for a quote on a home like it. If the going rate is below your number, change the hours, the scope or the area before you change the price." },
      { q: "How do I find my share of the monthly bills?", a: "Add up what you pay every month whether you clean or not: phone, insurance, software, ads, storage. Divide by how many visits you do in a normal month." },
      { q: "What are payroll costs?", a: "What an employee costs you on top of their pay. In the US that includes the employer’s share of Social Security and Medicare (6.2% and 1.45% of pay), federal and state unemployment tax, and often workers’ compensation insurance. Your payroll company or accountant can give you one number." },
      { q: "Is anything I type saved?", a: "No. The math runs on your phone or computer. Nothing you type is sent to us, stored, or put in the page’s address." },
    ],
    related: ["cleaning-checklists", "cleaner-call-out-plan"],
    selestial: { title: "Sales can send the quote", body: "Set your services and prices once. Sales answers new inquiries by text and email, asks what your price needs, and quotes from the prices you set." },
    sources: [
      { publisher: "Internal Revenue Service", label: "Topic no. 751, Social Security and Medicare withholding rates", url: "https://www.irs.gov/taxtopics/tc751", says: "An employer pays 6.2% of wages for Social Security, up to a yearly limit, and 1.45% for Medicare.", checkedOn: CHECKED },
      { publisher: "Internal Revenue Service", label: "Topic no. 759, Form 940 and federal unemployment tax", url: "https://www.irs.gov/taxtopics/tc759", says: "Employers also pay federal unemployment tax, on the first $7,000 of each employee’s wages in a year.", checkedOn: CHECKED },
      { publisher: "US Department of Labor", label: "Fact Sheet #22A: When travel time is hours worked", url: "https://www.dol.gov/agencies/whd/fact-sheets/22a-flsa-travel-time", says: "Travel from job site to job site during the workday counts as hours worked.", checkedOn: CHECKED },
    ],
    checkedOn: CHECKED,
  },
  "cleaning-checklists": {
    id: "cleaning-checklists",
    status: "published",
    job: "run",
    kind: "Checklists",
    agent: "quality",
    name: "Cleaning checklists",
    title: "What should be on a house cleaning checklist?",
    metaTitle: "House cleaning checklists: standard, deep, move-out, rental",
    description: "Four free house cleaning checklists for your crew: standard, deep, move-out and short-term rental. Each task says when it’s done. Tick, copy or print.",
    answer: "Every room, every task in it, and what “done” looks like. A list that says “clean the sink” gets five different sinks. Pick your visit and take one that says when to stop.",
    gives: "Four lists your crew can tick on a phone or take on paper, with a finish line for every task.",
    mistakes: [
      { title: "A list with no finish line", body: "“Clean the bathroom” means something different to everyone. Write what you’d see if it was done." },
      { title: "One list for every visit", body: "A deep clean on a standard clean’s list gets missed. A standard clean on a deep clean’s list runs two hours over." },
      { title: "Not saying what’s left out", body: "Most arguments are about the oven. Show the customer the “not included” list before the first visit." },
      { title: "Wiping disinfectant off straight away", body: "It has to stay wet for the time on its label to work. Clean the surface first, then spray, then leave it." },
      { title: "Ticking everything at the end", body: "Tick each room before you leave it. At the end, nobody remembers the light switches." },
    ],
    questions: [
      { q: "What order should a crew work in?", a: "Top to bottom, dry before wet, and floors last. Dust falls, so anything you mop first you’ll mop twice. Work back towards the door you’ll leave by." },
      { q: "What’s the difference between cleaning and disinfecting?", a: "Cleaning takes dirt and most germs off a surface. Disinfecting kills most germs with a stronger product, and dirt gets in its way, so clean first. In a home, that mostly means the toilet, sinks and handles." },
      { q: "Can I change the lists?", a: "Yes, and you should. Copy one, take out what you don’t offer, and add what your customers ask for." },
    ],
    related: ["house-cleaning-price-calculator", "cleaner-call-out-plan"],
    selestial: { title: "Quality can check every visit", body: "Your checklist goes to the crew’s phone. Quality reviews every finished visit against the standard you set and asks for anything that’s missing." },
    sources: [
      { publisher: "US Environmental Protection Agency", label: "Selected EPA-registered disinfectants: how to read the label", url: "https://www.epa.gov/pesticide-registration/selected-epa-registered-disinfectants", says: "The surface should be visibly wet for the whole contact time on the label.", checkedOn: CHECKED },
      { publisher: "Centers for Disease Control and Prevention", label: "When and how to clean and disinfect your home", url: "https://www.cdc.gov/hygiene/about/when-and-how-to-clean-and-disinfect-your-home.html", says: "Clean a surface before you disinfect it. Cleaning alone removes most harmful germs.", checkedOn: CHECKED },
      { publisher: "Centers for Disease Control and Prevention", label: "Cleaning and disinfecting with bleach", url: "https://www.cdc.gov/hygiene/about/cleaning-and-disinfecting-with-bleach.html", says: "Never mix bleach or any disinfectant with another cleaner. The vapors can be dangerous to breathe.", checkedOn: CHECKED },
    ],
    checkedOn: CHECKED,
  },
  "cleaner-call-out-plan": {
    id: "cleaner-call-out-plan",
    status: "published",
    job: "run",
    kind: "Plan",
    agent: "dispatch",
    name: "Cleaner call-out plan",
    title: "A cleaner called out. What do you do first?",
    metaTitle: "Cleaner called out? What to do first, and what to text",
    description: "A step-by-step plan for when a cleaner calls out or doesn’t show: who to ask, when to tell the customer, and seven messages ready to copy.",
    answer: "Find out who has the keys. Then ask your backups one at a time, with a deadline. If nobody has said yes an hour before the job, tell the customer and offer two new times.",
    gives: "Six steps and seven texts, ready to send while the day is going wrong.",
    mistakes: [
      { title: "Telling the customer too late", body: "People forgive a moved clean. They don’t forgive waiting at home for one." },
      { title: "Telling the customer too soon", body: "If you might cover it in ten minutes, take the ten minutes. “Someone’s sick, I’ll let you know” just hands them the worry." },
      { title: "Asking everyone at once", body: "Two people say yes and one has turned down other work. Ask one at a time and give each a deadline." },
      { title: "Sharing why", body: "A cleaner’s health is private. “Your usual cleaner isn’t able to come today” is enough." },
      { title: "Making a sick cleaner find their own cover", body: "It’s slow and it teaches people not to tell you." },
    ],
    questions: [
      { q: "Do I have to pay a cleaner who calls out sick?", a: "It depends where you are. US federal law doesn’t require paid sick leave, but your state or city may. Check your state labor department’s page before you set a rule. This isn’t legal advice." },
      { q: "Should I charge the customer less when I move them?", a: "That’s your call. Decide it now, write the amount down, and offer the same to everyone. Then nobody is making it up on the phone." },
      { q: "How many backups do I need?", a: "Enough that one “no” doesn’t end the search. Write down two people for each day you work, and check each week that they’re still willing." },
    ],
    related: ["cleaning-checklists", "house-cleaning-price-calculator"],
    selestial: { title: "Dispatch can find the cover", body: "Dispatch ranks who can take the job by your rules, texts them one offer at a time, and moves to the next if there’s no answer." },
    sources: [
      { publisher: "US Department of Labor", label: "Sick leave", url: "https://www.dol.gov/general/topic/workhours/sickleave", says: "There is no federal requirement for paid sick leave.", checkedOn: CHECKED },
    ],
    checkedOn: CHECKED,
  },
  "commercial-cleaning-bid-calculator": {
    id: "commercial-cleaning-bid-calculator",
    status: "published",
    job: "price",
    kind: "Calculator",
    agent: "sales",
    name: "Commercial cleaning bid calculator",
    title: "How do you bid a commercial cleaning job?",
    metaTitle: "Commercial cleaning bid calculator: price it by the month",
    description: "Work out a monthly price for an office cleaning contract from your own hours, pay and costs. Includes a site visit checklist. Free, no email.",
    answer: "Walk the site first. Work out how long one visit takes, then price a whole month: hours, supplies, driving and your bills. Divide by what’s left after your profit.",
    gives: "A monthly price from your own hours, and what to check on the site visit.",
    mistakes: [
      { title: "Counting four weeks in a month", body: "A year has 52 weeks, so a month is about 4.33. On a five-night contract, four weeks a month leaves 20 visits a year unpaid." },
      { title: "Pricing from the size alone", body: "Two 8,000 square foot offices can take very different hours. Restrooms, bins and carpet decide it, so walk the site and time it." },
      { title: "Not asking who buys the paper", body: "Paper, soap and liners can be a big share of a small contract. Write down who pays for them." },
      { title: "Pricing the first night like every night", body: "If it hasn’t been cleaned properly for months, quote a one-time first clean on its own." },
      { title: "No end date on the price", body: "Pay and supplies go up. Say how long the price holds and when you’ll look at it again." },
    ],
    questions: [
      { q: "What should I charge per square foot?", a: "Work out your monthly price first, then divide by the square feet. That gives you your own rate to compare with other bids. A rate from someone else’s site won’t know your hours or your pay." },
      { q: "How do I know how long a visit takes?", a: "Time one. Clean a similar space, or do a trial visit, and write down the hours for everyone. The calculator shows the square feet each person cleans in an hour, so you can see if your guess is realistic." },
      { q: "Do I include sales tax?", a: "That depends on where the site is. Ask your accountant or check your state’s tax department, and show any tax on its own line." },
    ],
    related: ["cleaning-quote-follow-up", "house-cleaning-price-calculator"],
    selestial: { title: "Sales can book the walkthrough", body: "Sales answers new inquiries by text and email, books the site visit, and brings a commercial price to you to decide." },
    sources: [
      { publisher: "Internal Revenue Service", label: "Topic no. 751, Social Security and Medicare withholding rates", url: "https://www.irs.gov/taxtopics/tc751", says: "An employer pays 6.2% of wages for Social Security, up to a yearly limit, and 1.45% for Medicare. Both belong in payroll costs.", checkedOn: CHECKED },
      { publisher: "Internal Revenue Service", label: "Topic no. 759, Form 940 and federal unemployment tax", url: "https://www.irs.gov/taxtopics/tc759", says: "Employers also pay federal unemployment tax, on the first $7,000 of each employee’s wages in a year.", checkedOn: CHECKED },
    ],
    checkedOn: CHECKED,
  },
  "cleaner-interview-questions": {
    id: "cleaner-interview-questions",
    status: "published",
    job: "hire",
    kind: "Questions",
    agent: "recruiter",
    name: "Cleaner interview questions",
    title: "What should you ask a cleaner in an interview?",
    metaTitle: "Cleaner interview questions, and what good answers sound like",
    description: "Eight interview questions for hiring house cleaners, what a good answer sounds like, a scorecard, and the questions to leave out. Free, no email.",
    answer: "Ask about real days: a missed shift, a broken vase, a job running late. Ask everyone the same eight questions, score what they’d do, and leave out anything that isn’t about the job.",
    gives: "Eight questions, a scorecard, and what never to ask.",
    mistakes: [
      { title: "Asking “are you reliable?”", body: "Everyone says yes. Ask about a day it went wrong and listen for what they did." },
      { title: "Asking each person something different", body: "Then you’re comparing chats, not people. Use the same questions in the same order." },
      { title: "Scoring how they talk", body: "You’re hiring someone to clean. Score what they’d do, not how smoothly they say it." },
      { title: "Deciding in the first minute", body: "Fill in every score before you decide. A shy start isn’t a bad cleaner." },
      { title: "Skipping the practical", body: "Have them clean one bathroom with you, and pay them for the time. You’ll learn more than in an hour of talking." },
    ],
    questions: [
      { q: "What score should I hire at?", a: "There isn’t a magic number. Decide which questions matter most to you before the first interview, and don’t hire anyone who scores zero on those." },
      { q: "Can I ask about a criminal record?", a: "The rules depend on your state and city, and so do the rules for background checks. Look them up or ask a lawyer before you ask anyone. This isn’t legal advice." },
      { q: "Do you keep the scores?", a: "No. They stay on this page and clear when you close it. Print the scorecard if you want to keep it." },
    ],
    related: ["cleaner-call-out-plan", "cleaning-checklists"],
    selestial: { title: "Recruiter can fill the interview list", body: "Recruiter checks applications against your requirements and books interviews from your open times. You decide what a role requires and what it offers." },
    sources: [
      { publisher: "US Equal Employment Opportunity Commission", label: "What can’t I ask when hiring?", url: "https://www.eeoc.gov/employers/small-business/4-what-cant-i-ask-when-hiring", says: "Before an offer you can’t ask about disability. You can ask someone to describe or show how they’d do a task.", checkedOn: CHECKED },
      { publisher: "US Equal Employment Opportunity Commission", label: "Prohibited employment policies and practices", url: "https://www.eeoc.gov/prohibited-employment-policiespractices", says: "Keep to what shows someone is qualified. Race, sex, national origin, age and religion aren’t relevant.", checkedOn: CHECKED },
      { publisher: "Centers for Disease Control and Prevention", label: "Cleaning and disinfecting with bleach", url: "https://www.cdc.gov/hygiene/about/cleaning-and-disinfecting-with-bleach.html", says: "Never mix bleach with another cleaner, which is what question four is listening for.", checkedOn: CHECKED },
    ],
    checkedOn: CHECKED,
  },
  "cleaning-quote-follow-up": {
    id: "cleaning-quote-follow-up",
    status: "published",
    job: "win",
    kind: "Schedule",
    agent: "sales",
    name: "Quote follow-up texts",
    title: "They haven’t answered your quote. What now?",
    metaTitle: "How to follow up on a cleaning quote: when, and what to text",
    description: "Four follow-up texts for a cleaning quote, the days to send them, and what to say when they push back on price. Fill in, copy and send. Free.",
    answer: "Text them two days after the quote, then on day five with two real times. Close it kindly on day twelve. Stop the moment they answer, and stop for good if they ask you to.",
    gives: "Four texts, the days to send them, and answers to “it’s too much”.",
    mistakes: [
      { title: "“Just checking in”", body: "It gives them nothing to answer. End every text with one easy question." },
      { title: "Dropping the price first", body: "They haven’t said it’s too much. If they do, take something out of the clean before you take money off." },
      { title: "Sending a quote with no question", body: "“Here’s your quote, let me know” is easy to put off. “Mornings or afternoons?” isn’t." },
      { title: "Following up after they’ve answered", body: "One reminder sent after a “yes” makes you look like you don’t read your messages. Check before each one." },
      { title: "Never stopping", body: "After the fourth text, leave them alone. Silence is an answer too." },
    ],
    questions: [
      { q: "Should I call or text?", a: "Do what they did. If they texted you, text back. If they called, call once, then text so they can answer when it suits them." },
      { q: "What if they ask me to stop?", a: "Stop, straight away, on every channel. For marketing emails, US law gives you no more than 10 business days. Texts have rules of their own, so don’t test the limit." },
      { q: "Why these days?", a: "They’re a starting point, not a rule. Two days gives people time to look, and two weeks is long enough for most to decide. Change them if your customers move faster." },
    ],
    related: ["house-cleaning-price-calculator", "commercial-cleaning-bid-calculator"],
    selestial: { title: "Sales can do the follow-up", body: "Sales sends reminders on the schedule you set, and stops the moment the customer answers or says no." },
    sources: [
      { publisher: "US Government Publishing Office", label: "15 U.S.C. 7704, rules for commercial email", url: "https://www.govinfo.gov/content/pkg/USCODE-2023-title15/html/USCODE-2023-title15-chap103-sec7704.htm", says: "Once someone opts out of your marketing email, you have at most 10 business days to stop.", checkedOn: CHECKED },
    ],
    checkedOn: CHECKED,
  },
  "cleaning-service-agreement": {
    id: "cleaning-service-agreement",
    // Unpublished until a lawyer has reviewed the exact words and the Owner confirms it (agreement-text.ts LEGAL_REVIEW).
    status: "draft",
    job: "win",
    kind: "Agreement",
    agent: "retention",
    name: "Cleaning service agreement",
    title: "What goes in a cleaning service agreement?",
    metaTitle: "Cleaning service agreement: a plain-English one to fill in",
    description: "A plain-English cleaning service agreement for regular or one-time cleans. Fill in the blanks, see why each part matters, then copy or print it.",
    answer: "Who, what, when, how much, how you get in, and what happens when it goes wrong. Write down what’s not included too. Have a lawyer in your state read it before anyone signs.",
    gives: "An agreement you can fill in on your phone, with a plain reason beside each part.",
    mistakes: [
      { title: "Leaving out what’s not included", body: "Nobody argues about the kitchen floor. They argue about the oven, the windows and the garage." },
      { title: "Writing the door code in it", body: "The agreement gets emailed, printed and left on counters. Say there’s a lockbox and send the code another way." },
      { title: "Copying one from another state", body: "Rules on renewals, deposits and late fees change from state to state. That’s why this one leaves them out for your lawyer to add." },
      { title: "Signing at the kitchen table without the notice", body: "In the US, a customer who signs at home often has three business days to cancel, and you have to tell them so in writing. Ask your lawyer if that covers you." },
      { title: "Changing the job and not the paper", body: "They add the basement, you add an hour. Put it in writing the same day, even as a text you both keep." },
    ],
    questions: [
      { q: "Do I need one for every customer?", a: "It helps most with regular customers and big one-time jobs, where there’s more to forget. For a small first clean, a clear quote they’ve said yes to in writing may be enough. Ask your lawyer where to draw the line." },
      { q: "Can they sign it on a phone?", a: "In the US, a contract generally can’t be thrown out only because it was signed electronically. Send them a copy they can keep." },
      { q: "Is this legal advice?", a: "No. It’s a starting point in plain words. State law can change what you’re allowed to say, so have a lawyer where you work read it first." },
    ],
    related: ["cleaning-quote-follow-up", "house-cleaning-price-calculator"],
    selestial: { title: "Selestial can draft and send it", body: "It drafts the agreement from your services, sends it to be signed online and files it with the client. Retention watches the renewal date." },
    sources: [
      { publisher: "US Government Publishing Office", label: "16 CFR Part 429, cooling-off period for sales made at homes", url: "https://www.govinfo.gov/content/pkg/CFR-2024-title16-vol1/xml/CFR-2024-title16-vol1-part429.xml", says: "For many sales of $25 or more made at the buyer’s home, the seller must tell the buyer in writing that they can cancel until midnight of the third business day.", checkedOn: CHECKED },
      { publisher: "US Government Publishing Office", label: "15 U.S.C. 7001, electronic signatures", url: "https://www.govinfo.gov/content/pkg/USCODE-2023-title15/html/USCODE-2023-title15-chap96-subchapI-sec7001.htm", says: "A contract can’t be denied legal effect solely because an electronic signature was used.", checkedOn: CHECKED },
    ],
    checkedOn: CHECKED,
  },
};

export const RESOURCES_HUB = {
  title: "Free tools for cleaning company owners",
  metaTitle: "Free tools and guides for cleaning company owners",
  description: "Free calculators, checklists and plans for cleaning company owners. Use them on your phone, copy them or print them. No sign-up and no email.",
  lead: "Use them on your phone, copy them, print them. No sign-up, no email.",
};

export const resourcePath = (id: ResourceId) => `${RESOURCES_PATH}/${id}`;

export const resourceBy = (slug: string): Resource | null => ((RESOURCE_IDS as readonly string[]).includes(slug) ? RESOURCES[slug as ResourceId] : null);

/** A draft can be read on a preview or a developer's machine. On the live site its address is a page that doesn't exist. */
export const canOpen = (resource: Resource, env: Record<string, string | undefined> = process.env): boolean => resource.status === "published" || env.VERCEL_ENV !== "production";

/** What search engines, the hub and other pages may link to. */
export const publishedResources = (all: readonly Resource[] = RESOURCE_IDS.map((id) => RESOURCES[id])): Resource[] => all.filter((resource) => resource.status === "published");

export const resourcesByJob = () =>
  (Object.keys(JOBS) as JobId[]).map((id) => ({ id, ...JOBS[id], items: publishedResources().filter((resource) => resource.job === id) })).filter((job) => job.items.length > 0);

/** The resources an agent's own page points to. */
export const resourcesForAgent = (agent: AgentPageId): Resource[] => publishedResources().filter((resource) => resource.agent === agent);

export const checkedWords = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
