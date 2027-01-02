/**
 * What each agent's public page shows of its work: one preview to try at the top, then a big real screen for each thing it
 * handles (docs/website/06-agent-previews.md). Three kinds of preview: drag through time ("drag"), the customer's phone
 * beside the agent's work ("sides"), and the same evening with and without the agent ("ways").
 *
 * The examples continue the pages' own (agent-pages.ts): 14 Oak Ave for Dispatch, a $185 clean for Sales, 12 Elm St for
 * Quality. Everything an agent does here it does today, and what waits for the owner says so. Every name is made up.
 */
import type { AgentPageId } from "./agent-pages";

/** One line of a card: a message, someone's answer, a thing it found, a thing that's done, or a thing that waits for you. */
export type Block =
  | { kind: "send"; words: string }
  | { kind: "reply"; from: string; words: string }
  | { kind: "fact"; icon: IconId; title: string; note?: string }
  | { kind: "done"; words: string }
  | { kind: "yours"; words: string };
export type IconId = "pin" | "clock" | "file" | "mail" | "phone" | "home" | "building" | "check" | "camera" | "search" | "users" | "globe" | "hand" | "lock" | "car";

export type DragStop = { id: string; name: string; time: string; card: Block[] };
export type DragPreview = { kind: "drag"; title: string; sub: string; slider: string; stops: DragStop[]; note?: string };
export type SidesMessage = { mine?: boolean; words: string; at: number };
export type SidesPreview = { kind: "sides"; title: string; sub: string; phone: string; time: string; moments: { id: string; name: string }[]; thread: SidesMessage[] };
export type WaysRow = { name: string; before: string; ago: string; after: string; result: string; yours?: boolean };
export type WaysPreview = { kind: "ways"; title: string; sub: string; clock: string; day: string; without: { title: string; note: string }; withIt: { title: string; note: string }; rows: WaysRow[]; slider: string };
export type Preview = DragPreview | SidesPreview | WaysPreview;

export const PREVIEW_COMPANY = "Harbor Clean Co.";
export const PREVIEW_EXAMPLE = "An example. Names and numbers are made up.";

export const PREVIEWS: Record<AgentPageId, Preview> = {
  dispatch: {
    kind: "drag",
    title: "Watch Dispatch cover a job.",
    sub: "Drag the afternoon. See every move it makes.",
    slider: "The afternoon, step by step",
    note: "Some days nobody accepts. Then the visit comes back to you, as shown above.",
    stops: [
      { id: "out", name: "Jo calls out", time: "4:12 PM", card: [{ kind: "reply", from: "Jo", words: "So sorry, I can’t make tomorrow." }, { kind: "fact", icon: "clock", title: "Tomorrow, 9 AM", note: "14 Oak Ave, 3 hours. Nobody on it." }] },
      { id: "ask", name: "It lines up Rosa", time: "4:13 PM", card: [{ kind: "fact", icon: "users", title: "Rosa first, then Luis", note: "Both are free, qualified and work in 78704. Rosa usually cleans there." }, { kind: "yours", words: "Text Rosa the offer? Your yes sends it, or let these go out on their own." }] },
      { id: "yes", name: "Rosa says yes", time: "4:19 PM", card: [{ kind: "send", words: "Hi Rosa! Can you take tomorrow at 9? 3 bed, about 3 hours, Austin 78704. Est. pay $75." }, { kind: "reply", from: "Rosa", words: "Accepted, from the link." }, { kind: "done", words: "Tomorrow’s covered." }] },
      { id: "told", name: "You see it", time: "4:20 PM", card: [{ kind: "fact", icon: "check", title: "On your schedule: Rosa, 9 AM", note: "The customer’s time hasn’t changed." }, { kind: "done", words: "Nothing else to do for this one." }] },
    ],
  },
  prospector: {
    kind: "drag",
    title: "Watch Prospector start a conversation.",
    sub: "Drag the week. From a map to a walkthrough.",
    slider: "The week, step by step",
    note: "Address lookups and sending switch on as Selestial’s provider approvals complete. Until then it checks fit and reads businesses’ own websites.",
    stops: [
      { id: "find", name: "Finds who fits", time: "Monday", card: [{ kind: "fact", icon: "building", title: "3 places worth writing to", note: "Offices and clinics in your area, in sizes you can staff." }, { kind: "fact", icon: "lock", title: "2 left out", note: "One is already your customer. One said no before." }] },
      { id: "who", name: "Learns who buys", time: "Monday", card: [{ kind: "fact", icon: "users", title: "Pat Lee, facilities manager", note: "Cedar Dental" }, { kind: "fact", icon: "globe", title: "From their own website", note: "Every fact says where it came from." }] },
      { id: "write", name: "Writes to them", time: "Tuesday", card: [{ kind: "send", words: "Hi Pat, we clean offices near Cedar Dental and have two evening crews free. Would a quick walkthrough help?" }, { kind: "fact", icon: "mail", title: "From your own mailbox", note: "With your name, address and a way to opt out." }] },
      { id: "reply", name: "Hears back", time: "Thursday", card: [{ kind: "reply", from: "Pat", words: "Can someone come by for a walkthrough?" }, { kind: "done", words: "Handed to Sales, with the whole conversation." }] },
    ],
  },
  quality: {
    kind: "drag",
    title: "Watch Quality check a clean.",
    sub: "Drag time forward. See what it looks at.",
    slider: "After the clean, step by step",
    stops: [
      { id: "done", name: "Priya’s done", time: "12:40 PM", card: [{ kind: "reply", from: "Priya", words: "All finished at 12 Elm St!" }, { kind: "fact", icon: "file", title: "Checklist complete", note: "12 of 12 items ticked." }] },
      { id: "check", name: "It checks", time: "12:41 PM", card: [{ kind: "fact", icon: "camera", title: "Kitchen photo, got it", note: "Your standard asks for two after photos." }, { kind: "fact", icon: "search", title: "Bathroom photo, missing", note: "A full checklist isn’t proof of how it looked." }] },
      { id: "ask", name: "It asks once", time: "12:43 PM", card: [{ kind: "send", words: "Hi Priya! One thing left: a photo of the bathroom, after. Here’s the link." }, { kind: "fact", icon: "lock", title: "One private link", note: "Asked for once, not chased." }] },
      { id: "in", name: "It’s in", time: "12:50 PM", card: [{ kind: "done", words: "Both photos in. Meets your standard." }, { kind: "yours", words: "Ready for you to close the visit." }] },
    ],
  },
  sales: {
    kind: "sides",
    title: "One text in. A booked job out.",
    sub: "What Erin sees, and what Sales does.",
    phone: "Erin’s phone",
    time: "2:16",
    moments: [{ id: "ask", name: "She asks" }, { id: "price", name: "She gets a price" }, { id: "booked", name: "She’s booked" }],
    thread: [
      { mine: true, words: "Hi! How much for a 3 bed, 2 bath in 78701? Friday would be great.", at: 0 },
      { words: "Hi Erin! A standard clean is $185. Friday at 9 or 1. Which works?", at: 1 },
      { mine: true, words: "9 please!", at: 2 },
      { words: "You’re booked for Friday at 9 AM. See you then!", at: 2 },
    ],
  },
  retention: {
    kind: "sides",
    title: "From “it wasn’t cleaned” to “perfect now.”",
    sub: "What Sam sees, and what Retention does.",
    phone: "Sam’s phone",
    time: "5:32",
    moments: [{ id: "told", name: "Sam tells you" }, { id: "back", name: "You OK a visit back" }, { id: "fixed", name: "Sam says it’s fixed" }],
    thread: [
      { mine: true, words: "The shower wasn’t cleaned.", at: 0 },
      { words: "I’m sorry, Sam. Thank you for telling us. I’m looking at the visit now.", at: 0 },
      { words: "We’d like to come back and do the shower on Thursday at 10, at no charge. Does that work?", at: 1 },
      { mine: true, words: "Yes, thanks", at: 1 },
      { words: "Is the shower right now?", at: 2 },
      { mine: true, words: "Perfect now!", at: 2 },
    ],
  },
  marketing: {
    kind: "sides",
    title: "From an empty Tuesday to an ad.",
    sub: "What your neighbors see, and what Marketing does.",
    phone: "A neighbor’s phone",
    time: "7:05",
    moments: [{ id: "gap", name: "It spots room" }, { id: "write", name: "It writes the ad" }, { id: "launch", name: "You launch it" }],
    thread: [],
  },
  "customer-care": {
    kind: "ways",
    title: "Tuesday, 8:47 PM.",
    sub: "Pull it across. Same four texts, both ways.",
    clock: "8:47",
    day: "Tuesday evening",
    slider: "How much of each evening to show",
    without: { title: "On your own", note: "Four people waiting on you." },
    withIt: { title: "With Care", note: "One thing for you. The rest is done." },
    rows: [
      { name: "Maria", before: "What time is my cleaner coming?", ago: "3h", after: "Asked about her cleaner", result: "Told her: tomorrow at 9" },
      { name: "Erin", before: "Can you resend my bill?", ago: "2h", after: "Asked for her bill", result: "Sent the payment link" },
      { name: "Dana", before: "Can we move Friday to Monday?", ago: "1h", after: "Wants Monday, not Friday", result: "Monday at 10 is open. OK?", yours: true },
      { name: "Sam", before: "The shower wasn’t cleaned.", ago: "now", after: "Not happy with the shower", result: "Said sorry. Case opened" },
    ],
  },
  recruiter: {
    kind: "ways",
    title: "Sunday, 9:10 PM.",
    sub: "Pull it across. Same four applicants, both ways.",
    clock: "9:10",
    day: "Sunday evening",
    slider: "How much of each evening to show",
    without: { title: "On your own", note: "Four people you haven’t answered." },
    withIt: { title: "With Recruiter", note: "One decision for you. The rest is moving." },
    rows: [
      { name: "Dana", before: "Hi! Is the cleaner job still open?", ago: "2d", after: "Meets all 4 of your must-haves", result: "Interview set: Thursday at 2" },
      { name: "Ben", before: "How do I finish applying?", ago: "1d", after: "Two questions left", result: "Sent the link back to them" },
      { name: "Rosa", before: "Here’s my ID and references", ago: "5h", after: "Papers are in", result: "Filed. Onboarding, 3 of 4" },
      { name: "Theo", before: "I can only do weekends", ago: "now", after: "Doesn’t fit your weekday jobs", result: "Decline, or keep in mind?", yours: true },
    ],
  },
};

/* ---------- The big screens: one for each thing the agent handles, in its page's own order ---------- */

export type Trait = { icon: IconId; ok: boolean; words: string };
export type Tile = { title: string; tint: Tint } & (
  | { kind: "people"; people: { name: string; note: string; traits: Trait[] }[] }
  | { kind: "answers"; rows: { from: string; ask: string; answer: string }[] }
  | { kind: "chat"; blocks: Block[] }
  | { kind: "bill"; lines: { label: string; amount: string }[]; total: string }
  | { kind: "slots"; days: string[]; /** A time, or "*2:00" picked, "-3:00" taken, "?" a gap. */ slots: string[][]; note: string; who: string }
  | { kind: "paper"; over: string; big: string; under: string; buttons: [string, string] }
  | { kind: "checks"; items: { label: string; state: "done" | "yours" | "off" }[] }
  | { kind: "stages"; stages: { name: string; people: string[] }[] }
  | { kind: "live"; jobs: { who: string; place: string; at: number; words: string }[] }
  | { kind: "photos"; photos: { room: "kitchen" | "bath" | "bed" | "living"; label: string; state: "ok" | "missing" }[] }
  | { kind: "fix"; before: string; after: string; words: string }
  | { kind: "plan"; visits: { day: string; date: string; off?: boolean }[]; words: string }
  | { kind: "levels"; rows: { does: string; level: "Act automatically" | "Ask me first" | "Never" }[] }
  | { kind: "ad"; place: string; headline: string; words: string; button: string; facts: { label: string; value: string }[] }
  | { kind: "numbers"; numbers: { value: string; label: string }[]; words: string }
  | { kind: "places"; places: { name: string; note: string; from: string; ok: boolean }[] }
);
export type Tint = "violet" | "mint" | "sky" | "gold" | "rose" | "peach";

/** In the same order as the page's capabilities, so each screen stands for one of them (agent-previews.test.tsx). */
export const TILES: Record<AgentPageId, Tile[]> = {
  sales: [
    { title: "Answers every text", tint: "violet", kind: "answers", rows: [{ from: "Erin", ask: "How much for a 3 bed, 2 bath?", answer: "$185. Friday at 9 or 1?" }, { from: "Maria", ask: "Do you do inside the fridge?", answer: "We do. It’s $35 extra." }, { from: "Dan", ask: "Can someone come today?", answer: "Tomorrow at 1 is the first I have." }] },
    { title: "Prices from your list", tint: "gold", kind: "bill", lines: [{ label: "Standard clean", amount: "$120" }, { label: "2 more bedrooms", amount: "$40" }, { label: "1 more bathroom", amount: "$25" }], total: "$185" },
    { title: "Stops when they answer", tint: "sky", kind: "chat", blocks: [{ kind: "send", words: "Hi Dan! Still thinking about Thursday? Your quote is good until Friday." }, { kind: "reply", from: "Dan", words: "Yes, let’s do it" }, { kind: "done", words: "No more reminders." }] },
    { title: "Every job in sight", tint: "mint", kind: "stages", stages: [{ name: "New", people: ["Lee", "Ana"] }, { name: "Quoted", people: ["Dan", "Maria", "Joy"] }, { name: "Booked", people: ["Erin", "Sam"] }] },
  ],
  recruiter: [
    {
      title: "Sorts your inbox by who fits",
      tint: "mint",
      kind: "people",
      people: [
        { name: "Dana Cole", note: "Meets all 4", traits: [{ icon: "check", ok: true, words: "Experience" }, { icon: "car", ok: true, words: "Own car" }, { icon: "clock", ok: true, words: "Weekdays" }, { icon: "pin", ok: true, words: "Your area" }] },
        { name: "Rosa Mendez", note: "Doesn’t cover your area", traits: [{ icon: "check", ok: true, words: "Experience" }, { icon: "car", ok: true, words: "Own car" }, { icon: "clock", ok: true, words: "Weekdays" }, { icon: "pin", ok: false, words: "Your area" }] },
        { name: "Theo James", note: "No car, weekends only", traits: [{ icon: "check", ok: true, words: "Experience" }, { icon: "car", ok: false, words: "Own car" }, { icon: "clock", ok: false, words: "Weekdays" }, { icon: "pin", ok: true, words: "Your area" }] },
      ],
    },
    { title: "Asks the same of everyone", tint: "sky", kind: "chat", blocks: [{ kind: "send", words: "Hi Dana! You’re two questions from done. Pick up where you left off:" }, { kind: "reply", from: "Dana", words: "Just finished it!" }, { kind: "done", words: "Application in." }] },
    { title: "Books the interview", tint: "violet", kind: "slots", days: ["Wed", "Thu", "Fri"], slots: [["10:00", "-10:00", "10:00"], ["-3:00", "*2:00", "3:00"]], note: "Dana picked Thursday at 2", who: "Dana Cole" },
    { title: "Writes the offer. You send it.", tint: "gold", kind: "paper", over: "Offer for Dana Cole", big: "$25 an hour", under: "Weekdays, from Monday", buttons: ["Send it", "Change it"] },
    { title: "Gets them ready", tint: "rose", kind: "checks", items: [{ label: "Agreement signed", state: "done" }, { label: "ID received", state: "done" }, { label: "Training watched", state: "done" }, { label: "Your OK", state: "yours" }] },
  ],
  dispatch: [
    {
      title: "Asks the right cleaner first",
      tint: "gold",
      kind: "people",
      people: [
        { name: "Rosa Mendez", note: "Asked first", traits: [{ icon: "clock", ok: true, words: "Free" }, { icon: "pin", ok: true, words: "Covers 78704" }, { icon: "check", ok: true, words: "Right skills" }, { icon: "home", ok: true, words: "Knows the home" }] },
        { name: "Luis Ortega", note: "Next, if Rosa can’t", traits: [{ icon: "clock", ok: true, words: "Free" }, { icon: "pin", ok: true, words: "Covers 78704" }, { icon: "check", ok: true, words: "Right skills" }, { icon: "home", ok: false, words: "Knows the home" }] },
        { name: "Sam Reed", note: "Finishes too late", traits: [{ icon: "clock", ok: false, words: "Free" }, { icon: "pin", ok: true, words: "Covers 78704" }, { icon: "check", ok: true, words: "Right skills" }, { icon: "home", ok: false, words: "Knows the home" }] },
      ],
    },
    { title: "Yes, from a text", tint: "violet", kind: "paper", over: "Tomorrow at 9:00 AM", big: "$75", under: "3 bed, about 3 hours, Austin 78704", buttons: ["Accept", "Decline"] },
    { title: "Keeps the gap in view", tint: "sky", kind: "slots", days: ["Thu", "Fri", "Sat"], slots: [["Rosa", "Luis", "Rosa"], ["Luis", "?", "Sam"]], note: "Friday at 1 has nobody yet. Luis is next to ask.", who: "Luis Ortega" },
    { title: "Follows every job live", tint: "mint", kind: "live", jobs: [{ who: "Rosa", place: "14 Oak Ave", at: 62, words: "Cleaning. 8 of 13 done" }, { who: "Luis", place: "3 Pine Road", at: 100, words: "Done, with photos" }, { who: "Sam", place: "9 Lake Drive", at: 18, words: "On the way" }] },
  ],
  retention: [
    { title: "Sticks with it until it’s fixed", tint: "rose", kind: "fix", before: "“The shower wasn’t cleaned.”", after: "“Perfect now!”", words: "Closed only when Sam says so." },
    { title: "Lets them skip a week", tint: "violet", kind: "plan", visits: [{ day: "Fri", date: "8" }, { day: "Fri", date: "22", off: true }, { day: "Fri", date: "5" }], words: "Maria’s away on the 22nd. Her plan carries on." },
    { title: "Has the renewal ready", tint: "gold", kind: "paper", over: "Cedar Dental’s agreement ends", big: "March 1", under: "Renewal drafted from its real dates", buttons: ["Review it", "Not yet"] },
    { title: "Reconnects with the quiet ones", tint: "peach", kind: "chat", blocks: [{ kind: "fact", icon: "clock", title: "Joy’s last clean was in March", note: "14 visits, no open concern, fine to text." }, { kind: "send", words: "Hi Joy! We’d love to have you back. Your old Friday spot is open." }, { kind: "yours", words: "Waits for your yes, with the offer you set." }] },
  ],
  quality: [
    { title: "Holds it to your standard", tint: "sky", kind: "checks", items: [{ label: "Photo of the kitchen, after", state: "done" }, { label: "Photo of the bathroom, after", state: "done" }, { label: "Beds made, floors mopped", state: "done" }, { label: "Add your own", state: "off" }] },
    { title: "Checks every visit", tint: "mint", kind: "photos", photos: [{ room: "kitchen", label: "Kitchen", state: "ok" }, { room: "bed", label: "Bedrooms", state: "ok" }, { room: "living", label: "Living room", state: "ok" }, { room: "bath", label: "Asked for it", state: "missing" }] },
    { title: "Hears both sides", tint: "gold", kind: "answers", rows: [{ from: "Sam", ask: "The shower was missed.", answer: "Reported at 5:32 PM" }, { from: "Priya", ask: "I did it at 11:20.", answer: "Ticked, no photo" }] },
    { title: "Checks the fix, too", tint: "violet", kind: "fix", before: "The shower, Monday", after: "The shower, Thursday", words: "Checked against what it asked for." },
  ],
  "customer-care": [
    { title: "Answers from the record", tint: "rose", kind: "answers", rows: [{ from: "Maria", ask: "What time is my cleaner coming?", answer: "Tomorrow at 9. Rosa’s on it." }, { from: "Erin", ask: "Can you resend my bill?", answer: "Here it is: $185, with the link to pay." }, { from: "Lee", ask: "Is inside the oven included?", answer: "Not in yours. It’s an extra." }] },
    { title: "Moves a visit properly", tint: "violet", kind: "slots", days: ["Fri", "Mon", "Tue"], slots: [["-11:00", "10:00", "9:00"], ["-1:00", "*1:00", "-1:00"]], note: "Dana picked Monday at 1. Rosa’s asked again.", who: "Dana" },
    { title: "Says what’s true", tint: "sky", kind: "chat", blocks: [{ kind: "send", words: "Hi Maria, Rosa’s running about 15 minutes behind. She’ll be there around 9:15." }, { kind: "reply", from: "Maria", words: "No problem, thanks for telling me" }, { kind: "fact", icon: "hand", title: "You step in, it stops" }] },
    { title: "You choose how far it goes", tint: "mint", kind: "levels", rows: [{ does: "Answers from the record", level: "Act automatically" }, { does: "Moves a visit", level: "Ask me first" }, { does: "Gives a refund", level: "Never" }] },
  ],
  marketing: [
    { title: "Builds the whole campaign", tint: "peach", kind: "ad", place: "Austin, 78701 to 78704", headline: "Tuesdays are open.", words: "A standard clean from $120, by insured local cleaners.", button: "Get a quote", facts: [{ label: "Who", value: "Homes near your customers" }, { label: "Why now", value: "Two crews free Tuesday" }, { label: "Left out", value: "“Eco products”. You haven’t confirmed it." }] },
    { title: "You press launch", tint: "violet", kind: "checks", items: [{ label: "Words to copy", state: "done" }, { label: "Pictures to upload", state: "done" }, { label: "Step-by-step guide", state: "done" }, { label: "Launch, in your ad account", state: "yours" }] },
    { title: "A month of posts, from your photos", tint: "sky", kind: "photos", photos: [{ room: "kitchen", label: "Mon 4", state: "ok" }, { room: "living", label: "Mon 11", state: "ok" }, { room: "bath", label: "Mon 18", state: "ok" }, { room: "bed", label: "Mon 25", state: "ok" }] },
    { title: "Counts what came in", tint: "mint", kind: "numbers", numbers: [{ value: "6", label: "asked" }, { value: "4", label: "got a quote" }, { value: "3", label: "booked" }], words: "From your own bookings, not the ad platform’s count." },
  ],
  prospector: [
    { title: "Shows where it found it", tint: "violet", kind: "places", places: [{ name: "Cedar Dental", note: "8 rooms, 4 miles away", from: "Their website", ok: true }, { name: "Lakeside Clinic", note: "Two floors, evenings", from: "Their website", ok: true }, { name: "Hill Street Law", note: "Already your customer", from: "Your records", ok: false }] },
    { title: "Stops when they answer", tint: "sky", kind: "chat", blocks: [{ kind: "reply", from: "Pat", words: "Are you insured?" }, { kind: "send", words: "We are. Happy to send the certificate." }, { kind: "fact", icon: "users", title: "Prices and walkthroughs go to Sales" }] },
    { title: "Counts conversations", tint: "gold", kind: "numbers", numbers: [{ value: "4", label: "interested" }, { value: "2", label: "walkthroughs" }], words: "Sales keeps the revenue." },
    { title: "Keeps to your limits", tint: "mint", kind: "checks", items: [{ label: "Only offices and clinics", state: "done" }, { label: "Weekdays, at a careful pace", state: "done" }, { label: "Never past your monthly credits", state: "done" }, { label: "You say when it may write", state: "yours" }] },
  ],
};
