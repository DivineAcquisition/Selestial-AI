/**
 * Selestial's guided interfaces, shared by every agent and business feature. See
 * docs/ux-simplification/00-plan.md for the interaction model they serve:
 *
 *   Workflow / WorkflowStep        a readable vertical sequence with focused controls per step
 *   ValueSource / InheritedValue   where a value comes from, with Customize and Restore
 *   ChangeReview                   what a consequential change will do, before it's made
 *   RunStatus / RunStatusBadge     persisted background work: queued, running, waiting, done, failed, partial
 *   SaveState                      saved, unsaved, saving, changed elsewhere
 *   FocusedQuestion                one essential question, with "Decide later" when it's optional
 *   DetailedControls / DetailSection   the secondary layer, named the same way everywhere
 *   AskAbout                       contextual Chat beside a business object
 */
export { AskAbout } from "./ask";
export { DECIDE_LATER, DetailedControls, DetailSection, FocusedQuestion, type DetailKind } from "./controls";
export { ChangeReview, RunStatus, RunStatusBadge, SaveState, type Audience, type ChangeLine, type RunState, type SaveStateValue } from "./review";
export { InheritedValue, originWords, ValueSource, type ValueOrigin } from "./value-source";
export { hoursWords, minutesWords, Workflow, type StepKind, type WorkflowStepSpec } from "./workflow";
