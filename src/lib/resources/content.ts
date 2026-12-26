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

export const RESOURCE_IDS = ["house-cleaning-price-calculator", "cleaning-checklists", "cleaner-call-out-plan"] as const;
export type ResourceId = (typeof RESOURCE_IDS)[number];

export type Source = { label: string; publisher: string; url: string; /** What we use it for, in our words. */ says: string; checkedOn: string };

export type Resource = {
  id: ResourceId;
  /** A draft has no link, no sitemap entry and is marked noindex; its address opens only for whoever has it. */
  status: "published" | "draft";
  job: JobId;
  kind: "Calculator" | "Checklists" | "Plan";
  agent: Extract<AgentPageId, "sales" | "quality" | "dispatch">;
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
  win: { title: "Win the work", lead: "Quotes, bids and follow-up." },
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
};

export const RESOURCES_HUB = {
  title: "Free tools for cleaning company owners",
  metaTitle: "Free tools and guides for cleaning company owners",
  description: "Free calculators, checklists and plans for cleaning company owners. Use them on your phone, copy them or print them. No sign-up and no email.",
  lead: "Use them on your phone, copy them, print them. No sign-up, no email.",
};

export const resourcePath = (id: ResourceId) => `${RESOURCES_PATH}/${id}`;

export const resourceBy = (slug: string): Resource | null => ((RESOURCE_IDS as readonly string[]).includes(slug) ? RESOURCES[slug as ResourceId] : null);

/** What search engines, the hub and other pages may link to. */
export const publishedResources = (all: readonly Resource[] = RESOURCE_IDS.map((id) => RESOURCES[id])): Resource[] => all.filter((resource) => resource.status === "published");

export const resourcesByJob = () =>
  (Object.keys(JOBS) as JobId[]).map((id) => ({ id, ...JOBS[id], items: publishedResources().filter((resource) => resource.job === id) })).filter((job) => job.items.length > 0);

/** The one resource an agent's own page points to. */
export const resourceForAgent = (agent: AgentPageId): Resource | null => publishedResources().find((resource) => resource.agent === agent) ?? null;

export const checkedWords = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
