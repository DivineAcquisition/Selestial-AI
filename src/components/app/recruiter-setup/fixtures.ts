/** A realistic setup for component tests and visual checks. Not imported by the app. */
import type { Setup, Workspace } from "./shared";

const T = Date.UTC(2026, 10, 29, 15);

export const setupFixture = (overrides: Partial<Setup> = {}): Setup =>
  ({
    setupId: "s1",
    conversationId: null,
    sourceNote: null,
    revision: 7,
    updatedAt: T,
    role: {
      needId: "n1",
      rev: 3,
      title: "Residential Cleaner",
      status: "draft",
      payApproved: false,
      payWords: null,
      fromSetup: true,
      suggestions: [{ field: "requiredSkills", text: "residential cleaning", note: "Recruiter's suggestion" }],
      openings: 2,
      savedAt: T,
      applicants: 0,
      parts: [
        { key: "title", label: "Role", value: "Residential Cleaner", state: "supplied", note: "From your choice: Residential cleaner" },
        { key: "openings", label: "Openings", value: "2", state: "supplied", note: null },
        { key: "location", label: "Location or service area", value: "Austin, TX", state: "company", note: "Company profile" },
        { key: "engagement", label: "Engagement", value: null, state: "missing", note: "Needs your input. Recruiter won't choose contractor or employee for you." },
        { key: "compensation", label: "Compensation", value: null, state: "missing", note: "Needs your input. It doesn't block sharing the application, but no offer can go out without it." },
        { key: "requiredAvailability", label: "Availability", value: "Weekends only", state: "imported", note: "Uploaded job description" },
        { key: "responsibilities", label: "Responsibilities", value: "Clean customers' homes to the company's checklist.", state: "suggested", note: "Recruiter's suggestion for a residential cleaner. Accept it to use it." },
        { key: "requirements", label: "Requirements", value: "Preferred: 1+ year of cleaning experience", state: "supplied", note: null },
      ],
    },
    application: {
      formId: "f1",
      name: "Residential Cleaner application",
      draftRevision: 4,
      savedAt: T,
      savedBy: "Alex Owner",
      publishedVersion: null,
      hasUnpublished: true,
      display: "sections",
      title: "Apply for {role} at {company}",
      conflicts: [],
      sections: [
        { id: "you", title: "About you", description: "", fields: [
          { key: "fullName", label: "Full name", kind: "text", required: true, section: "you" },
          { key: "email", label: "Email address", kind: "email", required: true, section: "you" },
          { key: "phone", label: "Phone number", kind: "phone", required: false, section: "you" },
        ] },
        { id: "availability", title: "Availability", description: "", fields: [
          { key: "availableDays", label: "Days you can usually work", kind: "multi", required: true, options: ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"], section: "availability" },
          { key: "f.saturdays", label: "Can you work Saturdays?", kind: "yes_no", required: true, section: "role_questions" },
        ] },
      ],
    },
    messages: {
      variables: [
        { token: "{first_name}", label: "Applicant first name" },
        { token: "{role}", label: "Role" },
        { token: "{company}", label: "Company name" },
        { token: "{link}", label: "Application link" },
      ],
      settings: { followUpHours: [48, 120], maxFollowUps: 2, sendFromMinute: 540, sendUntilMinute: 1080, sendDays: [1, 2, 3, 4, 5], fromName: "Alpha Cleaning Hiring Team", replyTo: null },
      previews: [
        { key: "invitation", title: "Application invitation", subject: "Next step for your Residential Cleaner application at Alpha Cleaning", body: "Hi Jordan,\n\nThank you for applying. Please complete our application:\n[Application link]", template: { subject: "Next step for your [Role] application at [Company name]", body: "Hi [Applicant first name],\n\nPlease complete our application:\n[Application link]" }, own: false, sender: "Alpha Cleaning Hiring Team (Alpha Cleaning)", replyTo: "your hiring inbox once Gmail is connected", trigger: "An applicant is found who hasn't filled in the application", timing: "Within sending hours (9:00 am–6:00 pm, Mon, Tue, Wed, Thu, Fri)", stops: "The applicant finishes the application, replies to stop, or the link expires", permissionAction: "recruiter.send_invitation" },
        { key: "followUp", title: "Unfinished-application reminder", subject: "Reminder: your application", body: "Hi Jordan,\n\nYour application isn't finished yet: [Application link]", template: { subject: "Reminder: your application", body: "Hi [Applicant first name],\n\nYour application isn't finished yet: [Application link]" }, own: false, sender: "Alpha Cleaning Hiring Team (Alpha Cleaning)", replyTo: "your hiring inbox once Gmail is connected", trigger: "The invitation was sent and the application isn't finished", timing: "Up to 2 reminders, 2 days and 5 days after the invitation", stops: "The applicant finishes, replies to stop, or the reminders run out", permissionAction: "recruiter.follow_up" },
        { key: "interviewInvite", title: "Interview invitation", subject: "Choose a time to talk", body: "Hi Jordan,\n\nPlease choose a time: [Application link]", template: { subject: "Choose a time to talk", body: "Hi [Applicant first name],\n\nPlease choose a time: [Application link]" }, own: false, sender: "Alpha Cleaning Hiring Team (Alpha Cleaning)", replyTo: "your hiring inbox once Gmail is connected", trigger: "You move an applicant to an interview", timing: "When you approve it, within sending hours", stops: "The applicant books a time or replies to stop", permissionAction: "recruiter.run_interview" },
      ],
    },
    controls: [
      { action: "recruiter.send_invitation", words: "Send the application invitation", level: "propose", paused: false, modes: [{ level: "off", label: "Off" }, { level: "propose", label: "Ask me first" }, { level: "execute_and_report", label: "Act and notify me" }, { level: "execute", label: "Act automatically" }], implemented: true, unavailable: null, note: null, fixedRequirementDecline: false },
      { action: "recruiter.follow_up", words: "Send unfinished-application reminders", level: "propose", paused: false, modes: [{ level: "off", label: "Off" }, { level: "propose", label: "Ask me first" }, { level: "execute_and_report", label: "Act and notify me" }, { level: "execute", label: "Act automatically" }], implemented: true, unavailable: null, note: null, fixedRequirementDecline: false },
      { action: "recruiter.send_offer", words: "Send a hiring offer", level: "propose", paused: false, modes: [{ level: "off", label: "Off" }, { level: "propose", label: "Ask me first" }], implemented: true, unavailable: null, note: null, fixedRequirementDecline: false },
      { action: "recruiter.decline_fixed_requirement", words: "Decline an applicant who doesn't meet a fixed requirement you published", level: "propose", paused: false, modes: [{ level: "off", label: "Off" }, { level: "propose", label: "Ask me first" }, { level: "execute_and_report", label: "Act and notify me" }, { level: "execute", label: "Act automatically" }], implemented: true, unavailable: null, note: "Only on a yes/no or minimum you marked fixed and published.", fixedRequirementDecline: true },
    ],
    readiness: {
      items: [
        { key: "role", label: "Hiring role", status: "needs_info", words: "Needs information", blockers: ["Choose contractor or employee."], href: "/app/agents/recruiter/hiring-setup" },
        { key: "application", label: "Application", status: "ready", words: "Ready to review", blockers: [], href: "/app/agents/recruiter/forms/f1" },
        { key: "messages", label: "Recruiting messages", status: "ready", words: "Using Recruiter's standard wording", blockers: [], href: null },
        { key: "inbox", label: "Inbox connection", status: "optional", words: "Not connected. Optional: the application link works without it", blockers: [], href: null },
        { key: "permissions", label: "Automation permissions", status: "ready", words: "Recruiter asks you first for every message", blockers: [], href: null },
      ],
      canPublish: false,
      blockers: ["Choose contractor or employee."],
      open: ["Pay isn't set. Applicants can still apply, but no offer can go out until you approve pay.", "Gmail isn't connected. Recruiter can't read applications that arrive by email, but you can still share the application link."],
    },
    link: { url: null, why: "The link works once you publish." },
    changes: [{ changeId: "c1", kind: "application", via: "chat", summary: ['Added "Can you work Saturdays?"'], impact: [], at: T, undone: false, canUndo: false }],
    ...overrides,
  }) as unknown as Setup;

export const workspaceFixture = (setup: Setup | null, extra: Partial<Workspace> = {}): Workspace =>
  ({ access: { ok: true }, role: "owner", owner: true, known: { companyName: "Alpha Cleaning", serviceArea: "Austin, TX and surrounding suburbs", postalCodes: ["78701"] }, existing: [], setup, ...extra }) as unknown as Workspace;
