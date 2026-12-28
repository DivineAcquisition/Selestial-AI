/**
 * The two starting applications a launch publishes. Pure. Both share who the person is, their eligibility and when they
 * can work; the rest asks what that kind of work needs. The words follow what the Owner chose: an employee is never asked
 * to agree to contractor terms or to bring their own supplies, and a list for later never reads like a job opening.
 */
import { BUILTINS, FORM_VERSION, type FieldKind, type FormDefinition, type FormField } from "../recruiter/formDefinition";
import { availabilityWords, needFieldsFor, type Engagement, type RoleShift } from "../recruiter/roleDefinition";
import type { Line } from "./creative/concepts";

function builtin(id: keyof typeof BUILTINS & string, extra: Partial<Pick<FormField, "required" | "help">> = {}): FormField {
  const base = BUILTINS[id];
  return { id, builtin: true, kind: base.kind, label: base.label, help: extra.help ?? base.help ?? "", placeholder: "", required: extra.required ?? false, options: [] };
}
const own = (id: string, kind: FieldKind, label: string, extra: Partial<Pick<FormField, "required" | "help" | "options">> = {}): FormField => ({ id, builtin: false, kind, label, help: extra.help ?? "", placeholder: "", required: extra.required ?? false, options: extra.options ?? [] });

export function applicationForm(input: { line: Line; engagement: Engagement; talentPool: boolean }): FormDefinition {
  const home = input.line === "residential";
  const work = home
    ? {
        id: "home_work", title: "Cleaning homes", description: "",
        fields: [
          own("home_experience", "choice", "Have you cleaned homes for pay?", { required: true, options: ["Yes, regularly", "Yes, a few times", "Not yet"] }),
          own("home_kinds", "multi", "Which of these have you done?", { options: ["Regular cleans", "Deep cleans", "Move-in or move-out cleans", "Vacation rentals", "None yet"] }),
          own("home_entry", "yes_no", "Are you comfortable following steps for keys, codes and alarms at a customer's home?", { required: true }),
          own("home_routes", "choice", "Would you like the same homes each week, or different ones?", { required: true, options: ["The same homes", "Different homes", "Either is fine"] }),
          own("pets", "choice", "Are you comfortable in homes with pets?", { options: ["Yes", "Some pets", "No"] }),
        ],
      }
    : {
        id: "site_work", title: "Cleaning workplaces", description: "",
        fields: [
          own("site_experience", "choice", "Have you cleaned offices or other workplaces for pay?", { required: true, options: ["Yes, regularly", "Yes, a few times", "Not yet"] }),
          own("site_kinds", "multi", "Which places have you cleaned?", { options: ["Offices", "Shops", "Lobbies and shared areas", "Schools", "Clinics", "Warehouses", "None yet"] }),
          own("evening_work", "multi", "When could you work?", { required: true, options: ["Daytime", "Evenings", "Overnight", "Weekends"] }),
          own("team_work", "choice", "How do you like to work?", { required: true, options: ["With a team", "On my own", "Either is fine"] }),
          own("machines", "multi", "Which equipment have you used?", { options: ["Backpack vacuum", "Floor buffer or burnisher", "Auto scrubber", "Carpet extractor", "None yet"] }),
        ],
      };
  return {
    version: FORM_VERSION, display: "sections", theme: { useCompanyBrand: true, accentColor: "#6838ef", showLogo: true },
    copy: {
      title: input.talentPool ? "Join {company}'s list for {role}" : "Apply for {role} at {company}",
      intro: input.talentPool ? "We don't have an opening to fill today. Tell us about yourself, and we'll write if one comes up. It takes about five minutes." : "It takes about five minutes. Your answers are saved as you go.",
      submitLabel: input.talentPool ? "Add me to the list" : "Submit application",
      thankYouTitle: input.talentPool ? "You're on the list" : "Your application is in",
      thankYouBody: input.talentPool ? "Thank you. We'll write to you if a job opens that fits." : "Thank you for applying. We read every application and will email you about the next step.",
    },
    invitation: { subject: "", body: "" },
    sections: [
      { id: "you", title: "About you", description: "How we reach you.", fields: [builtin("fullName", { required: true }), builtin("email", { required: true }), builtin("phone", { required: true }), builtin("smsConsent"), builtin("city")] },
      { id: "eligibility", title: "Eligibility", description: "", fields: [builtin("over18", { required: true }), builtin("workAuthorized", { required: true })] },
      { id: "availability", title: "When you can work", description: "", fields: [builtin("availableDays", { required: true }), builtin("hoursPerWeek", { required: true }), builtin("earliestStart")] },
      { id: "experience", title: "Experience", description: "", fields: [builtin("experienceYears", { required: true }), builtin("experienceSummary")] },
      work,
      { id: "getting_there", title: "Getting to work", description: "", fields: [own("getting_there", "choice", "How would you get to each job?", { required: true, options: ["My own car", "Public transport", "Another way"] }), ...(input.engagement === "contractor" ? [own("own_supplies", "choice", "Do you have your own cleaning supplies and equipment?", { required: true, options: ["Yes", "Some", "No"] })] : [])] },
      { id: "more", title: "Anything else", description: "", fields: [own("anything_else", "long_text", "Is there anything you'd like us to know?"), builtin("resume", { help: "Optional." })] },
    ],
  };
}

export function roleFor(input: { line: Line; mode: "opening" | "talent_pool"; engagement: Engagement; openings: number; location: string; days?: number[]; shift?: RoleShift; company: string }) {
  const home = input.line === "residential";
  const days = input.days?.length ? input.days : [0, 1, 2, 3, 4];
  const shift = input.shift ?? "flexible";
  const talentPool = input.mode === "talent_pool";
  const base = needFieldsFor({ key: `launch-${input.line}`, title: home ? "Home cleaner" : "Commercial cleaner", engagement: input.engagement, openings: input.openings, serviceTypes: [input.line], location: input.location, requirements: [], days, shift, payBasis: "unknown" } as never, input.company);
  return {
    talentPool,
    schedule: { days, shift },
    fields: {
      ...base,
      title: talentPool ? `${base.title} (future openings)` : base.title,
      responsibilities: talentPool ? `${input.company} isn't filling a set opening today. This list is for people who'd like to ${home ? "clean homes" : "clean workplaces"} with us when one comes up. Joining it isn't an offer of work.` : base.responsibilities,
      requiredAvailability: talentPool ? "Tell us when you can work." : availabilityWords({ days, shift }),
      // Transport and hours are asked on the form itself, in words that fit the work, so they aren't asked twice.
      questions: [],
      criteria: base.criteria.filter((row) => row.field === "availableDays" || row.field === "experienceYears"),
    },
  };
}
