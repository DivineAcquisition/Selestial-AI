# Pre-GTM systems snapshot — Divine Acquisition HighLevel sub-account

_Redacted copy for the public repository: opportunity names removed; no lead names, emails or phone numbers. The full copy is kept on the agent box._

Read-only export of sub-account `DivineAcquisition` (`pNbNaLXpftikGN2jOFKG`) taken Dec 22, 2026 (ET), before any cleanup. Documents **every object that is not part of the current `DA | Acquisition` build** so no unique pre-GTM system is lost. Raw JSON for every object type is in `raw/`.

> Secrets: custom values that hold tokens/keys (`Bear Token`, `Synthflow AI - API Key`) are redacted here; the raw export keeps them on the box only.

> Workflow limitation: the workflow API is not enabled for this sub-account (403), so only workflow names, status, version and dates are captured — not triggers/actions/messages. Export workflow contents from the UI before deleting.

## Counts

| Object | Total | Keep (DA) | Proposed delete | Needs Malik review |
|---|---|---|---|---|
| Workflows | 106 | 23 | 80 | 3 |
| Calendars | 11 | 2 | 1 | 8 |
| Pipelines | 6 | 1 | 5 | 0 |
| Opportunities | 13 | 0 | 13 | 0 |
| Forms | 15 | 1 | 14 | 0 |
| Surveys | 5 | 0 | 5 | 0 |
| Trigger links | 8 | 6 | 2 | 0 |
| Funnels/websites | 20 | 0 | 0 | 20 |
| Tags | 151 | 10 | 139 | 2 |
| Custom values | 28 | 13 | 15 | 0 |
| Custom fields | 192 | 62 | 117 | 13 |
| Contacts | 410 | 92 | 311 | 7 |

## Workflows outside the DA build (83)

| Name | ID | Status | Version | Created | Updated | Category | Proposed |
|---|---|---|---|---|---|---|---|
| (LB) AD-WF#1 -> Facebook CAPI -> Lead Event | aee124d8-417f-413f-a8bf-c234e90e2683 | published | 11 | 2026-04-03 | 2026-07-15 | Legacy / pre-GTM DA automation | DELETE |
| (LB) AD-WF#2 -> CAPI — Booking Event | e5f1b709-b929-42b8-bf3c-65338f0b303f | published | 8 | 2026-04-03 | 2026-07-15 | Legacy / pre-GTM DA automation | DELETE |
| (LB) AD-WF#3 -> CAPI — Closed Won Event | 95e66c40-50f5-46ca-9aa0-e5d9340e31de | published | 6 | 2026-04-03 | 2026-07-15 | Legacy / pre-GTM DA automation | DELETE |
| (LB) AD-WF#4 -> Audience Builder — Engaged Leads | c3b60612-0bca-4572-ab0e-4fa4298d091b | published | 9 | 2026-04-03 | 2026-07-15 | Legacy / pre-GTM DA automation | DELETE |
| (LB) AD-WF#5 -> Audience Builder — Paying Clients | 163d031c-9f16-42b0-ab3f-739e5918f94e | published | 6 | 2026-04-03 | 2026-07-15 | Legacy / pre-GTM DA automation | DELETE |
| 1. "Lead" Qualified + CAPI | e3d6efae-d34f-421c-af52-534fef038c10 | published | 5 | 2026-09-01 | 2026-09-03 | Legacy / pre-GTM DA automation | DELETE |
| 1. Client Onboarding Sequence | f51264a8-6828-47cf-8401-3e37c54234b7 | draft | 32 | 2025-12-07 | 2026-03-24 | Legacy / pre-GTM DA automation | DELETE |
| 1. Facebook Lead Opt-In -> Tag + Update Status (Medical) | 93ddc514-7169-4b24-ab69-939e1be02d37 | published | 11 | 2026-04-04 | 2026-09-11 | Legacy / pre-GTM DA automation | DELETE |
| 1. Hired & Contractor MB Agreement | 3df14ed8-1cf9-49d7-a707-a670ac55bb2d | draft | 8 | 2024-08-06 | 2025-05-03 | Legacy / pre-GTM DA automation | DELETE |
| 1. Hired & SS Agreement | a7d11d8a-58e6-4982-b6c0-3114afc0d7ec | draft | 26 | 2024-03-29 | 2025-07-16 | Legacy / pre-GTM DA automation | DELETE |
| 1. Lead Intake (R&R) | 4c32358a-e1f8-4379-bdd4-459f63f7a6fa | draft | 2 | 2026-10-30 | 2026-10-30 | Legacy / pre-GTM DA automation | DELETE |
| 1. Sales Form > Agreement | 7d69cf1c-2977-40a4-ba8d-ac43bd022744 | published | 20 | 2024-06-18 | 2026-07-15 | Legacy / pre-GTM DA automation | DELETE |
| 1. Start Rev Share Tracking | 7fae0d20-24bb-4115-97d2-bc5d44c812b1 | published | 12 | 2025-04-17 | 2026-07-15 | Legacy / pre-GTM DA automation | DELETE |
| 10. Testimonial Request Sequence | cfcca9fd-1847-437d-a732-fec8f0ea70c2 | draft | 13 | 2025-12-12 | 2026-03-24 | Legacy / pre-GTM DA automation | DELETE |
| 11. Referral Request Sequence | 6ab1ffb1-1f4e-43ee-b459-253376b2f9ca | draft | 7 | 2025-12-12 | 2026-03-24 | Legacy / pre-GTM DA automation | DELETE |
| 2. "Schedule" Qualified + CAPI | fb39569f-3001-4732-ac60-9e4df4ff38bf | published | 16 | 2026-09-01 | 2026-09-03 | Legacy / pre-GTM DA automation | DELETE |
| 2. Closed Deal > Onboarding | 412317b0-22c2-4dc4-a0dd-eb7f20020cd4 | published | 143 | 2024-01-21 | 2026-07-15 | Legacy / pre-GTM DA automation | DELETE |
| 2. MB Agreement Signed | bb0ed9b9-fc9d-436f-b753-693f111749b0 | draft | 10 | 2024-08-06 | 2025-05-03 | Legacy / pre-GTM DA automation | DELETE |
| 2. Quick Win Achieved | ac29ced2-f720-46f8-9964-a821efc7ac50 | draft | 9 | 2025-12-07 | 2026-03-24 | Legacy / pre-GTM DA automation | DELETE |
| 2. RS Monthly Check-In Reminder | b10c54de-1c62-4c5f-9e2e-58cbdfd61b62 | published | 8 | 2025-04-17 | 2026-07-15 | Legacy / pre-GTM DA automation | DELETE |
| 2. SS Agreement Signed | cab15996-4dc9-49be-881e-2d17f0966754 | draft | 14 | 2024-07-22 | 2025-07-16 | Legacy / pre-GTM DA automation | DELETE |
| 3. "CompleteRegistration" Qualified + CAPI | 031dd82b-e6a6-4595-b69f-143448953a3c | published | 3 | 2026-09-01 | 2026-09-03 | Legacy / pre-GTM DA automation | DELETE |
| 3. Contract Signed > Workflow Trigger | 13d2fb5f-0a8b-40e6-95c9-abdc153f529f | published | 29 | 2024-05-30 | 2026-07-15 | Legacy / pre-GTM DA automation | DELETE |
| 3. Revenue Submitted → Performance Stage | 00feca6a-2509-41f7-b5ab-85bf5c97673f | published | 7 | 2025-04-17 | 2026-07-15 | Legacy / pre-GTM DA automation | DELETE |
| 3. SS Folder Access | abbb0dca-3783-4b56-8636-0927522ddf2d | draft | 7 | 2024-07-23 | 2025-07-16 | Legacy / pre-GTM DA automation | DELETE |
| 3. Weekly Engagement Check-In | 2e7a8870-2bfd-4326-8ea4-b70df6aec17c | draft | 12 | 2025-12-07 | 2026-03-24 | Legacy / pre-GTM DA automation | DELETE |
| 4. At-Risk Client Detection | 2675af01-d9ab-4a52-8f57-888f250496eb | draft | 16 | 2025-12-07 | 2026-03-24 | Legacy / pre-GTM DA automation | DELETE |
| 4. Invoice Sent → Payout Tracking | f60f8d6c-c454-4dc8-8062-120425bfb6ca | published | 11 | 2025-04-17 | 2026-07-15 | Legacy / pre-GTM DA automation | DELETE |
| 4. Onboarded > Client Folder | 6ec8f55c-16c6-4227-9bdd-b7861e629938 | draft | 20 | 2024-06-18 | 2025-09-11 | Legacy / pre-GTM DA automation | DELETE |
| 4. SS User Creation | b8925535-f1e1-46cb-937b-43227f9e76cc | draft | 15 | 2024-07-23 | 2025-07-16 | Legacy / pre-GTM DA automation | DELETE |
| 5. At-Risk Rescue Sequence | fa0c4409-f557-47c9-ae62-9bac13048de3 | draft | 12 | 2025-12-07 | 2026-03-24 | Legacy / pre-GTM DA automation | DELETE |
| 5. Payment Confirmed | 2ec6fffc-3c69-4d1e-8b5d-331cf29f8f78 | published | 7 | 2025-04-17 | 2026-07-15 | Legacy / pre-GTM DA automation | DELETE |
| 5. Sub-Account Onboarding Form | e8025ae3-4fbd-41b8-ac1b-29be5f4fb348 | draft | 14 | 2024-05-31 | 2025-04-17 | Legacy / pre-GTM DA automation | DELETE |
| 6. At-Risk Rescued | b93a07d8-1f8f-460c-8e93-95ed2562aa13 | draft | 14 | 2025-12-09 | 2026-03-24 | Legacy / pre-GTM DA automation | DELETE |
| 6. Renegotiation Initiated | 7fb00d76-aef3-406e-804e-a964e007eaf8 | published | 11 | 2025-04-17 | 2026-07-15 | Legacy / pre-GTM DA automation | DELETE |
| 6. Roadmap \| Call Booked | bfabfd4b-1589-4f6d-ae0a-f8f6df60ab0d | published | 44 | 2024-05-26 | 2026-07-15 | Legacy / pre-GTM DA automation | DELETE |
| 7. End of Agreement Reached | e7a31498-a05d-44a4-8091-cac8902885a4 | published | 6 | 2025-04-17 | 2026-07-15 | Legacy / pre-GTM DA automation | DELETE |
| 7. Renewal Eligibility Trigger | e56290f3-36e6-4cc7-812e-6a0d5e61a8f5 | draft | 8 | 2025-12-12 | 2026-03-24 | Legacy / pre-GTM DA automation | DELETE |
| 8. Contract Suspended or Broken | 59fc7a21-8777-47cd-bcfb-2dc77d81ff30 | published | 11 | 2025-04-17 | 2026-07-15 | Legacy / pre-GTM DA automation | DELETE |
| 8. Renewal Nurture Sequence | 0b0c1d6c-9103-4e0b-9006-1fc859228b8b | published | 28 | 2025-12-12 | 2026-07-15 | Legacy / pre-GTM DA automation | DELETE |
| 9. Renewal Accepted | 8c129e0c-f3f8-4e0c-b4db-6d7a7e2a63f4 | published | 15 | 2025-12-12 | 2026-07-15 | Legacy / pre-GTM DA automation | DELETE |
| [AGP 2.0] Booking Nurture | 7121976f-1dce-4438-b8f7-3655f78d407d | published | 24 | 2025-12-23 | 2026-09-12 | Legacy / pre-GTM DA automation | DELETE |
| [AGP] Booking Confirmation | 75c0bcde-5060-41f9-ad44-ec202cd3f9ca | published | 60 | 2025-07-12 | 2026-09-12 | Legacy / pre-GTM DA automation | DELETE |
| [AGP] Educate Sequence | 053e97cd-00b6-468a-9770-2edde2942210 | published | 45 | 2025-06-27 | 2026-09-12 | Legacy / pre-GTM DA automation | DELETE |
| [AGP] Opt-In + Direct Response | 04c30e5e-b041-495d-b45e-9ed7a18e5531 | published | 87 | 2025-07-19 | 2026-11-25 | Legacy / pre-GTM DA automation | DELETE |
| [AGP] Replied "AGP" In WF | c2522994-ebf0-4cce-a9c8-b2a8a550db78 | published | 5 | 2026-05-04 | 2026-09-12 | Legacy / pre-GTM DA automation | DELETE |
| [Network] Connection Catalyst Sequence | 478c4d11-8ba0-4826-8ded-3af54a30b961 | published | 16 | 2025-05-13 | 2026-08-27 | Legacy / pre-GTM DA automation | DELETE |
| [SGP] Authority Ignition Sequence | 40d44d7f-4c7e-4089-8755-ed751184e5f7 | draft | 28 | 2025-05-11 | 2026-08-27 | Legacy / pre-GTM DA automation | DELETE |
| [SGP] Objection Reversal Sequence | e8f027dc-1bdd-4088-97e6-807c10dff739 | draft | 32 | 2025-05-11 | 2026-08-27 | Legacy / pre-GTM DA automation | DELETE |
| [SGP] Strategic Value Sequence | f960ecf2-514d-47b3-82a3-27cfc60c0e41 | draft | 21 | 2025-05-13 | 2026-08-27 | Legacy / pre-GTM DA automation | DELETE |
| A. Sales Rep Submitted Info | abeed546-0dd8-403d-a171-890dbc8f49cb | published | 9 | 2024-06-06 | 2026-07-15 | Legacy / pre-GTM DA automation | DELETE |
| AD-WF#4 -> Audience Builder — Engaged Leads | e267412d-6669-40a0-b8f6-45482bbfc029 | published | 8 | 2026-03-30 | 2026-08-27 | Legacy / pre-GTM DA automation | DELETE |
| AD-WF#5 -> Audience Builder — Paying Clients | a7f0e3ec-e51d-4b84-bf56-97d97f30f969 | published | 3 | 2026-03-30 | 2026-08-27 | Legacy / pre-GTM DA automation | DELETE |
| Agreement Sending & Payment Links | 6ba93411-da38-46bc-a1f2-a8e8cae429aa | published | 7 | 2025-06-18 | 2026-07-15 | Legacy / pre-GTM DA automation | DELETE |
| Audit Appointment Confirmation | ad03ca73-3edc-4c50-92f5-4aadfa48fcb2 | draft | 3 | 2026-08-30 | 2026-08-30 | Legacy / pre-GTM DA automation | DELETE |
| Exit Interview Form -> Update Churn Reason | 73dba65e-7c48-4285-b248-923594f495d2 | draft | 11 | 2025-12-06 | 2026-03-24 | Legacy / pre-GTM DA automation | DELETE |
| GHL → Airtable Sync (New Client) | a8c2db35-705f-4926-98c8-2f3fb2d47bff | draft | 2 | 2025-12-21 | 2025-12-21 | Legacy / pre-GTM DA automation | DELETE |
| Onboarding Form Submitted -> Tag + Update | 03d68f6b-d395-43b2-9380-6a39daf61132 | draft | 5 | 2025-12-06 | 2026-03-24 | Legacy / pre-GTM DA automation | DELETE |
| Rev Share Renegotiation Session | c786f6e8-5181-4f42-a79d-11fb54cdfa8a | published | 19 | 2025-04-23 | 2026-07-15 | Legacy / pre-GTM DA automation | DELETE |
| Risk Score Alert System | 39c9bed0-a319-43a2-8e40-3c8b681daddf | draft | 3 | 2025-04-15 | 2025-07-19 | Legacy / pre-GTM DA automation | DELETE |
| SGP Inner Circle 1 - 4 | b1c07924-8667-4fcf-b7e6-ad9f868e9f12 | published | 36 | 2024-10-22 | 2026-07-15 | Legacy / pre-GTM DA automation | DELETE |
| Stellar Partner Program Initiated | 75544235-a111-42c5-a06b-1ae900f87533 | published | 3 | 2025-04-19 | 2026-07-15 | Legacy / pre-GTM DA automation | DELETE |
| Testimonial Request -> Tag + Update Status | dc949603-8e7d-4658-a0b6-2c7e6697a7af | draft | 7 | 2025-12-07 | 2026-03-24 | Legacy / pre-GTM DA automation | DELETE |
| Weekly Check-In -> Tag (Assess Confidence) | dc9e15d7-7a6c-44b1-bdd3-1f807176890a | draft | 10 | 2025-12-06 | 2026-03-24 | Legacy / pre-GTM DA automation | DELETE |
| Workflow 10: Post-Call Nurture (Not Ready) | b875ca7c-d2bc-49a3-978f-303e10af5b38 | draft | 5 | 2026-01-01 | 2026-03-24 | Legacy / pre-GTM DA automation | DELETE |
| WORKFLOW 1: New Potential Lead (Form Started) | 60ed4417-2888-460b-b310-a7126460d365 | draft | 13 | 2025-12-31 | 2026-03-24 | Legacy / pre-GTM DA automation | DELETE |
| Workflow 2: New Lead Nurture Sequence | 96279032-64e8-4ad3-8650-3efe0fddd5b6 | draft | 25 | 2025-12-31 | 2026-03-24 | Legacy / pre-GTM DA automation | DELETE |
| Workflow 3: Call Booked Reminder Sequence | ff5875fd-4ad5-4b12-89eb-e406bd66b4a3 | draft | 17 | 2025-12-31 | 2026-03-24 | Legacy / pre-GTM DA automation | DELETE |
| Workflow 4: No-Show Recovery | a68de708-e18b-4b9f-9b76-68625521ec8c | draft | 17 | 2025-12-31 | 2026-03-24 | Legacy / pre-GTM DA automation | DELETE |
| Workflow 5: Call Completed | a462f2ee-5d74-4938-9f18-d476908a04a8 | draft | 7 | 2026-01-01 | 2026-03-24 | Legacy / pre-GTM DA automation | DELETE |
| Workflow 6: Proposal Sent | 736a6ab8-c28e-4a46-8ae2-aaff558034ef | draft | 6 | 2026-01-01 | 2026-03-24 | Legacy / pre-GTM DA automation | DELETE |
| Workflow 7: Closed Won | 32328fb0-53b1-4519-875f-c17b4e3d85aa | draft | 10 | 2026-01-01 | 2026-03-24 | Legacy / pre-GTM DA automation | DELETE |
| Workflow 8: Closed Lost | b13ee0c8-8774-46df-a18e-064e1d16cacb | published | 8 | 2026-01-01 | 2026-07-15 | Legacy / pre-GTM DA automation | DELETE |
| Workflow 9: Disqualified Lead - Low Ticket Offer | 80d5d1d1-2f75-4486-9627-233908c95136 | draft | 10 | 2026-01-01 | 2026-03-24 | Legacy / pre-GTM DA automation | DELETE |
| 1. "Lead" Qualified + CAPI (Selestial) | 6195570c-a1c4-46b9-86e8-f081688abbff | draft | 2 | 2026-12-02 | 2026-12-02 | Selestial | DELETE |
| 2. "Schedule" Qualified + CAPI (Selestial) | ea50137d-7fac-4f9f-b7fc-c88e3502982e | draft | 1 | 2026-12-02 | 2026-12-02 | Selestial | DELETE |
| [SEL™] - Booked Audit / Insight Call | 618c9131-0220-4e83-a38d-8cdecc3c3b96 | draft | 2 | 2026-02-15 | 2026-08-27 | Selestial | DELETE |
| Selestial – SMS Likely | 371bbe43-9620-44ea-8926-14768ed367be | published | 11 | 2026-12-12 | 2026-12-12 | Selestial | DELETE |
| Selestial – SMS Strong | 117908d5-b2a7-4b96-9b4e-e32b322cc774 | published | 8 | 2026-12-12 | 2026-12-12 | Selestial | DELETE |
| Selestial – SMS Unknown | 5f093357-54ba-482d-97c1-2b52229a2b93 | published | 8 | 2026-12-12 | 2026-12-12 | Selestial | DELETE |
| New Workflow : 1788420301523 | 54881429-52d2-49d0-aa3c-4a6e8b767d96 | draft | 1 | 2026-09-03 | 2026-09-03 | Unnamed workflow (check contents in UI) | REVIEW |
| New Workflow : 1796149892916 | 8793fa5c-c52d-407f-b2a2-2efe58100fb7 | published | 5 | 2026-12-01 | 2026-12-02 | Unnamed workflow (check contents in UI) | REVIEW |
| New Workflow : 1796587014049 | 9b8c72b4-4ba6-471c-8629-7c5c8e9de608 | published | 7 | 2026-12-06 | 2026-12-06 | Unnamed workflow (check contents in UI) | REVIEW |

### Workflow groupings (inferred from names)

- **Meta CAPI / ads**: `(LB) AD-WF#1..#5`, `AD-WF#4`, `AD-WF#5`, `1./2./3. "Lead"/"Schedule"/"CompleteRegistration" Qualified + CAPI`, `1. Facebook Lead Opt-In -> Tag + Update Status (Medical)`.
- **AGP (Ascendant Growth Protocol) funnel**: `[AGP] Opt-In + Direct Response`, `[AGP] Educate Sequence`, `[AGP] Booking Confirmation`, `[AGP 2.0] Booking Nurture`, `[AGP] Replied "AGP" In WF`, `Audit Appointment Confirmation`.
- **SGP / Network nurture**: `[SGP] Authority Ignition Sequence`, `[SGP] Objection Reversal Sequence`, `[SGP] Strategic Value Sequence`, `[Network] Connection Catalyst Sequence`, `SGP Inner Circle 1 - 4`.
- **Sales pipeline automation (Dec 31, 2025 – Jan 1, 2026)**: `WORKFLOW 1: New Potential Lead (Form Started)` through `Workflow 10: Post-Call Nurture (Not Ready)` (only #8 Closed Lost is published).
- **Client lifecycle / STRAV retention (Dec 2025)**: onboarding, quick win, weekly engagement, at-risk detection/rescue, renewal eligibility/nurture/accepted, testimonial and referral sequences, exit interview, onboarding form tag.
- **Rev-share / partner program (Apr 2025)**: `1. Start Rev Share Tracking` … `8. Contract Suspended or Broken`, `Rev Share Renegotiation Session`, `Stellar Partner Program Initiated`, `Risk Score Alert System`.
- **Agreements / onboarding / talent (2024)**: `1. Sales Form > Agreement`, `2. Closed Deal > Onboarding`, `3. Contract Signed > Workflow Trigger`, `6. Roadmap | Call Booked`, `A. Sales Rep Submitted Info`, `Agreement Sending & Payment Links`, SS/MB hiring agreements, `5. Sub-Account Onboarding Form`, `4. Onboarded > Client Folder`.
- **Integrations**: `GHL → Airtable Sync (New Client)` (draft), `1. Lead Intake (R&R)` (draft, Oct 30, 2026).
- **Selestial**: see `selestial-rebuild-blueprint.md`.

## Calendars (11) and calendar groups (4)

Groups: DivineAcquisition™ (`sJewwAfFLhmwqP9psUxK`, slug `stellagrowth`), DivineAcquisition™ Partners (`LARfBHEohouvnOghSAcH`, slug `daspp`), DivineAcquisition™ Talent (`mpIoc3Ax7emItpGm17dK`, slug `ssteam1`), DivineAcquisition™ Team (`rSAUWuYxDoLuJoeA8cxX`, slug `divineacquisitionteam`)

| Calendar | ID | Type | Group | Slug | Duration | Form | Appts 2024–27 | Category | Proposed |
|---|---|---|---|---|---|---|---|---|---|
| Strategy Session With Malik | 8HRU6QplAvtDfVINjDbk | event | DivineAcquisition™ | divineacquisition | 30 mins | ftQQw5S8sjtru0Wolwta | 2 | Legacy DA calendar (pre-GTM offer) — confirm not linked from live site/ads | REVIEW |
| Selestial Early Access & Assessment | HKdn400WQeg3Kxa7oSfW | personal |  | selestial-early-access | 30 mins |  | 0 | Selestial | DELETE |
| DivineACQ™ Operations Audit | OKuMznUQ5mQ643pUcS3q | event | DivineAcquisition™ | daagpgs | 30 mins | ftQQw5S8sjtru0Wolwta | 6 | Legacy DA calendar (pre-GTM offer) — confirm not linked from live site/ads | REVIEW |
| DivineACQ | PjYeJPvKekFPa3wGEusF | personal |  | divineacq | 30 mins |  | 0 | Legacy DA calendar (pre-GTM offer) — confirm not linked from live site/ads | REVIEW |
| DA \| Solution Demo & Scope Review (30 min) | QAyHwjSKuDxPNpJgqRcN | personal |  | da-solution-demo-scope-review | 30 mins | 0L8SJ4V0PEXSQJLYq1ky | 0 | DA \| Acquisition build | KEEP |
| Walkthrough Call | R5eFO1k09444sln2PXwT | event | DivineAcquisition™ | wcdivineacquisition | 30 mins | ftQQw5S8sjtru0Wolwta | 0 | Legacy DA calendar (pre-GTM offer) — confirm not linked from live site/ads | REVIEW |
| Clarity & Roadmap Session | cqx3glrOQXS0eQg7v0dh | event | DivineAcquisition™ | stellargrowth | 30 mins | 4ExnrsGiIsL9E7Qwq1so | 0 | Legacy DA calendar (pre-GTM offer) — confirm not linked from live site/ads | REVIEW |
| DA \| Acquisition Assessment (30 min) | hfI5zqJTXRxrq3hGnnDg | personal |  | da-acquisition-assessment | 30 mins | 0L8SJ4V0PEXSQJLYq1ky | 0 | DA \| Acquisition build | KEEP |
| AI Solution Discovery Call - DivineACQ™ | jdiJk66Q12YhybWV7Plu | personal | DivineAcquisition™ | divineacq-ai-discovery | 30 mins | ftQQw5S8sjtru0Wolwta | 0 | Legacy DA calendar (pre-GTM offer) — confirm not linked from live site/ads | REVIEW |
| Free Sales Ops Audit \| DivineACQ™ | v0e24e3kxYEGCTUkSP4A | service_booking | DivineAcquisition™ | sso-audit | 45 mins | M3AgAQbkYDhppziBddLC | 0 | Legacy DA calendar (pre-GTM offer) — confirm not linked from live site/ads | REVIEW |
| DivineACQ \| MedSpa Sales Ops Audit | weD0ErEbtUWQB4eakVQv | event | DivineAcquisition™ Team | stellarspecialist2 | 30 mins | IkKUpQUb7L4pzBE80uFz | 1 | Legacy DA calendar (pre-GTM offer) — confirm not linked from live site/ads | REVIEW |

Calendar descriptions (non-DA):

- **Strategy Session With Malik**: Our aim is to lay the groundwork for a fruitful growth strategy that not only highlights the potential benefits of collaboration but also ensures a clear understanding of each other's expectations and objectives. This approach will help guide the conversation toward a positive outcome and set the stage for future interactions. If your unable to attend the meeting please give us a 24hr notice.. We 
- **Selestial Early Access & Assessment**: See how Selestial could support your cleaning business.
- **DivineACQ™ Operations Audit**: his 30-minute strategy session is for Service provides doing $10K–$50K/month who are ready to scale sustainably. ⚠️ Important: Please only book if you’re actively serving clients and ready to invest in real growth infrastructure. You’ll leave with clarity — and if we’re a good fit, a chance to partner directly with Divine Acquisition to implement your growth system.
- **DivineACQ**: 
- **Walkthrough Call**: The purpose of the walkthrough call is to introduce you to some of our processes and provide a bit of information about our firm and assess your business current state. Answer any questions you may have about out "Stellar Model" and more....
- **Clarity & Roadmap Session**: In preparation for our upcoming meeting with you, the focus will be on establishing a strong foundation for collaboration and understanding the key elements of your business. The primary objectives include gaining insights into your business structure, strategic goals, and potential areas of synergy with our company. Our aim is to lay the groundwork for a fruitful discussion that not only highligh
- **AI Solution Discovery Call - DivineACQ™**: A 30-minute call with Malik Sannie, founder of Divine Acquisition. We'll look at the business challenge you want AI to solve, what you're running today, and whether a custom AI app, agent, or integration makes sense. You'll leave with a clear next step. There is no cost and no obligation, and we don't promise a particular solution, timeline, or price on the call. If you need to change your time, p
- **Free Sales Ops Audit | DivineACQ™**: 30 minutes, just me and your pipeline. I'll show you how many leads you've paid for and never actually contacted, and what that's costing you monthly. No slides, no pitch deck. If it makes sense to work together after, we'll talk. If not, you keep the number.
- **DivineACQ | MedSpa Sales Ops Audit**: Our discovery call is designed to delve into your business's objectives and challenges. This session serves as a crucial step in uncovering the underlying goals and bottlenecks that shape your company's trajectory. Our primary objective is to gain a comprehensive understanding of your current landscape and identify opportunities for growth and improvement. &gt; Purpose Explore Business Goals: We a

## Pipelines (6)

- **Acquisition & Sales Pipeline™** (`OlCK35maqZJp6uLaebHZ`) — Legacy / pre-GTM pipeline; opportunities: 10  
  Stages: 1 | Captured → 2 | App Abandoned → 3 | Disqualified → 4 | Manual Review → 5 | Qualified - Not Booked → 6 | Audit Booked → 7 | Audit Held → 8 | Proposal Sent → 9 | Closed Won → 10 | Closed Lost → 11 | Recycled → 12 | Power Base → 13 | Ghosted
- **Backend System Sales** (`EwLUkD4GMfoYcLlleQ8g`) — Legacy / pre-GTM pipeline; opportunities: 0  
  Stages: Potential → New Lead → Call Booked → Call Completed → Proposal Sent → Negotiation → Closed Won → Closed Lost → Nurture → Disqualified
- **Talent Acquisition Pipeline™** (`JcMJkpIYJSIpJnRAGraH`) — Legacy / pre-GTM pipeline; opportunities: 0  
  Stages: Application Received → Application Reviewed → Interview Scheduled → Interview Completed → Offer Extended → Hired / Offer Accepted → Onboarding / Grant Access → Not a Fit / No Hire
- **VISTRIAL™ Client Journey** (`dyePcRwfY5f5bRmZhUe8`) — Legacy / pre-GTM pipeline; opportunities: 0  
  Stages: 1. Onboarding → 2. Active → 3. At-Risk → 4. Pre-Renewal → 5. Renewed → 6. Graduated → 7. Churned → 8. Active (Cycle 2) → 9. Active (Cycle 3)
- **Selestial — User Acquisition** (`Xbhz0YE1nv4IZt90YkcR`) — Selestial; opportunities: 3  
  Stages: 1. New Inquiry → 2. Booking Incomplete → 3. Call Booked → 4. Call Rescheduled → 5. Call Cancelled → 6. No-Show — Rebook → 7. Call Completed — Decision Pending → 8. Follow-Up Scheduled → 9. Checkout Sent → 10. Customer — Paid → 11. Nurture — Later → 12. Closed Lost
- **DA | Acquisition Systems** (`2pZzrTEZfLsITn3hr754`) — DA | Acquisition build; opportunities: 0  
  Stages: Qualified → Assessed → Demo booked → Scope reviewed → Proposal sent → Decision

### Opportunities (13)

| Opportunity | ID | Pipeline | Stage | Status | Source | Created | Contact ID |
|---|---|---|---|---|---|---|---|
| (name redacted) | 7kmYmVxsnPYkoqZG5VbW | Selestial — User Acquisition | 2. Booking Incomplete | open |  | 2026-12-14 | ZEDRW9BEf3llzVlXVJzd |
| (name redacted) | WKHbQjPeW21JLfFGGLWH | Selestial — User Acquisition | 1. New Inquiry | open | meta | 2026-12-06 | N4FucDpqlGXBKslPR7su |
| (name redacted) | MMyKyoIbH6XyJ6PrdYEC | Selestial — User Acquisition | 1. New Inquiry | open | meta | 2026-12-05 | WukCc2jvuesYAjpOCfkI |
| (name redacted) | AGP OFFER | 3Xi8LMOGccdRvD1s1xYD | Acquisition & Sales Pipeline™ | 1 \| Captured | open | Facebook Ads + AGP Funnel | 2026-10-19 | zBtjcsji9dp3xW3kdaVq |
| (name redacted) | AGP OFFER | DQURYY59UwPBalyTgV4Z | Acquisition & Sales Pipeline™ | 1 \| Captured | open | Facebook Ads + AGP Funnel | 2026-10-19 | 4OETSmm3YYZWBUwOw913 |
| (name redacted) | AGP OFFER | 78AQVnHgqQvQ2bJOCVah | Acquisition & Sales Pipeline™ | 1 \| Captured | open | Facebook Ads + AGP Funnel | 2026-05-28 | bFUII9sMWN1Am6kaSdHy |
| (name redacted) | AGP OFFER | 5x48ix62x6py7ZLWkV6a | Acquisition & Sales Pipeline™ | 1 \| Captured | open | Facebook Ads + AGP Funnel | 2026-05-25 | 8UkbHNpYfCuapSlA0Jnj |
| (name redacted) | AGP OFFER | IG012V0vlVHzOESLuvn6 | Acquisition & Sales Pipeline™ | 1 \| Captured | open | Facebook Ads + AGP Funnel | 2026-05-19 | ATevqn80d186j58FfNff |
| (name redacted) | AGP OFFER | fpYH6B2VjEt2LOTePMBa | Acquisition & Sales Pipeline™ | 1 \| Captured | open | Facebook Ads + AGP Funnel | 2026-05-17 | lEMhkJJ03mUhFtRPbeD9 |
| (name redacted) | Monday, May 18, 2026 7:30 AM | 7nx7FSuQlQgbD7B1yfcF | Acquisition & Sales Pipeline™ | 5 \| Qualified - Not Booked | open | AI Operations Audit | 2026-05-16 | AdOxfXZVp530emI4y0KA |
| (name redacted) | AGP OFFER | aPWcXKxebWUjbqQku1Qs | Acquisition & Sales Pipeline™ | 1 \| Captured | open | Facebook Ads + AGP Funnel | 2025-10-01 | Bhi4HyQifYKXIbs3oTv2 |
| (name redacted) | Onboarding | LrVHlg4okzWUn5KYLaIY | Acquisition & Sales Pipeline™ | 10 \| Closed Lost | won | Ascendant Growth Protocol | 2025-09-02 | H9kJubmN6VyxoTx5ttUC |
| (name redacted) | August 7, 2025 | LmONH77TKrUE8FJsWTFb | Acquisition & Sales Pipeline™ | 5 \| Qualified - Not Booked | open | Facebook Ads \| Walkthrough Call | 2025-07-25 | KDvmYTvboBZsga0yxHSf |

## Forms (15) and surveys (5)

| Form | ID | Category | Proposed |
|---|---|---|---|
| DA \| Assessment Form | 0L8SJ4V0PEXSQJLYq1ky | DA \| Acquisition build | KEEP |
| Standard Booking Form | ftQQw5S8sjtru0Wolwta | Legacy / pre-GTM form | DELETE |
| AI Solutions Form | eCgaZd1Pofnc3aw8mse4 | Legacy / pre-GTM form | DELETE |
| Internal \| Sales Rep Form | 6T5omRYBk1SEDaL6vPCP | Legacy / pre-GTM form | DELETE |
| SSO Audit Form | M3AgAQbkYDhppziBddLC | Legacy / pre-GTM form | DELETE |
| STRAV™ - Exit Interview | U1tRviDAU0wrVNlCCRpT | Legacy / pre-GTM form | DELETE |
| STRAV™ - Testimonial Request | EttVGexDGLUM54nUFu4F | Legacy / pre-GTM form | DELETE |
| STRAV™ - Weekly Check-In | i98HYYkG0OOgegbsj24e | Legacy / pre-GTM form | DELETE |
| STRAV™ - Onboarding Form | 17BiQBPQTOnud7d3qZu9 | Legacy / pre-GTM form | DELETE |
| User Creation Form (External SDR) | NZ2w1nSTveY2FYyG1Ky3 | Legacy / pre-GTM form | DELETE |
| User Creation Form (Internal SDR) | 7CbMBJ0R2FNO2hCSW3uK | Legacy / pre-GTM form | DELETE |
| User Creation Form (EVA) | 3eU5IgN60GI0178qdV0a | Legacy / pre-GTM form | DELETE |
| Internal \| Sales Submission | TcnP5jI3mCTyz0KxMjub | Legacy / pre-GTM form | DELETE |
| Internal \| Contact Form | lu0XxlFY4a9OewNUz8mN | Legacy / pre-GTM form | DELETE |
| SGP Opt-In | CdhU9QZQLAoujDX53rIO | Legacy / pre-GTM form | DELETE |

| Survey | ID | Proposed |
|---|---|---|
| Survey 1 | Y9ehl1P791q9yoTiqbWX | DELETE |
| Survey 2 | rHGglzIxP5LM1hzfBRiZ | DELETE |
| Survey 2 | EEPDgpIlC0JnoSN3zuoR | DELETE |
| Survey 1 | lUEgwQXJguMb4EhnmokS | DELETE |
| Survey | oUrr5S4zOiHvxXjMrOxg | DELETE |

## Trigger links (8)

| Name | ID | Redirect | Proposed |
|---|---|---|---|
| DA \| Assessment — Apollo Cold Email | 3QmDx2sKUsFgxnSXGA3W | https://acq.divineacquisition.io/?utm_source=apollo&utm_medium=cold_email&utm_campaign=da_assessment&utm_content=apollo_seq | KEEP |
| DA \| Assessment — YouTube Pinned Comment | 9GHhBqALoDL7QUoqHOpw | https://acq.divineacquisition.io/?utm_source=youtube&utm_medium=organic_video&utm_campaign=da_assessment&utm_content=yt_pinned_comment | KEEP |
| DA \| Assessment — YouTube Description | al7djRp9CrFQSo1ilBie | https://acq.divineacquisition.io/?utm_source=youtube&utm_medium=organic_video&utm_campaign=da_assessment&utm_content=yt_description | KEEP |
| Client User Creation | h4m7NZspXrroa0KrFbrk | https://api.leadconnectorhq.com/widget/form/M0kiptEmWBYHv2EcNEdt | DELETE |
| DA \| Assessment — LinkedIn Outbound DM | tbcpdkXgKCkD1IyyHou9 | https://acq.divineacquisition.io/?utm_source=linkedin&utm_medium=outbound_dm&utm_campaign=da_assessment&utm_content=dm_v1 | KEEP |
| DA \| Assessment — YouTube Channel Profile | wiRQEQUsAtcK2K5OCngV | https://acq.divineacquisition.io/?utm_source=youtube&utm_medium=organic_video&utm_campaign=da_assessment&utm_content=channel_profile | KEEP |
| Agreement Link | ycOrpX0jdup651PrSs7X | https://divineacquisition.io/agreement | DELETE |
| DA \| Assessment — LinkedIn Organic Post | ye2u93F9fbrK6KRFfEKx | https://acq.divineacquisition.io/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=da_assessment&utm_content=organic_post | KEEP |

## Funnels / websites (20)

| Name | ID | Type | URL | Steps | Updated | Proposed |
|---|---|---|---|---|---|---|
| 1. SGP \| "DIRECT" Funnel (YT) | MDK2OqHHirQ0USbIXYEQ | funnel | /agp-dr | 3 | 2025-11-20 | REVIEW |
| 2. SGP \| "VALUE" Funnel | tNZUclNHW1veNjQSEuVt | funnel | /yt-organic--booking | 3 | 2025-09-22 | REVIEW |
| 1. SGP \| "VALUE" Funnel | Be1oevk4dYMTt7igf001 | funnel | /value-funnel | 3 | 2025-09-22 | REVIEW |
| Client Onboarding | gjkSwSN9UqGivzLxfIiw | funnel | /onboarding | 5 | 2025-09-11 | REVIEW |
| User Creation & Access | h4hqvIz4Ov8Y5guzcNqz | funnel | /ss-setter-onboarding | 3 | 2025-08-27 | REVIEW |
| EOD & Ops Forms | TqsZP4gFr2AceIDg13j7 | funnel | /eod-forms- | 7 | 2025-08-13 | REVIEW |
| Sales Submission | GQAcmMV7dQgMZxaT3zIW | funnel | /sales-submission | 3 | 2025-08-13 | REVIEW |
| Talent Ops Funnel | JI8lY9SzvgNeXOgJ5SmP | funnel | /talent | 4 | 2025-07-12 | REVIEW |
| Sales Submission (1) | xuobTGRczxxY6nIfptK8 | funnel | /sales-submission | 1 | 2025-04-23 | REVIEW |
| Renegotiation (SPP) | e0eh19PqI7Qw9RqW1Tm3 | funnel | /renegotiation-spp | 1 | 2025-04-23 | REVIEW |
| Setter 1 (VSL) | iPALPyWsOslxW7uPzwtd | funnel | /setter-1 | 3 | 2025-04-23 | REVIEW |
| Free Community Funnel | oEOGYk6D39u790Abdn3J | funnel | /biv | 2 | 2025-03-10 | REVIEW |
| Divine Acquisition | y02voFrjGwQwTzvdTjw3 | website | /divine-acquisition | 16 | 2024-11-19 | REVIEW |
| Strategy Session Booking | d748IQdEv7mY95CRduHn | funnel | /strategy-call | 2 | 2024-11-12 | REVIEW |
| Consultation Session Booking | B5yWeERsao8VvvqlvRbg | funnel | /strategy-call | 1 | 2024-11-10 | REVIEW |
| Setter 2 (VSL) | cCjMOFSP1ChcwDf2SKJU | funnel | /setter-2 | 3 | 2024-11-05 | REVIEW |
| Discovery Call Booking | AwA9kYE8GoRAohJWAltV | funnel | /discoverycall203917 | 2 | 2024-10-15 | REVIEW |
| Sub-Account Creation | RPohBUMzWhzJzUFGgan9 | funnel | /sub-account-creation | 1 | 2024-10-10 | REVIEW |
| Interview With Divine Acquisition | dmysvk7IYKDodVHiEOmU | funnel | /interview-with-divine-acquisition | 2 | 2024-09-07 | REVIEW |
| Walkthrough Call Booking | 9auRfqeD0qaZUJlUYL0I | funnel | /divine-acquisition224270 | 2 | 2024-07-05 | REVIEW |

## Email / SMS templates

- Folder **Booking Email Templates**: Confirmed Call (24hr), Confirmed Call, Confirmed Call (2hr), Canceled Call (24hr Follow-Up), No-Show Call (24hr Follow-Up), No-Show Call, Canceled Call
- Folder **Newsletter Opt-In**: Talent - Offer Extended! (Setter), Talent - Offer Extended! (EVA), SGP | Stop Thinking Tactics, Think Infrastructure, Value Of Client Retention, The Hidden Cost of Not Having Infrastructure, How to Get One of the 10 Early Access Spots, Newsletter Welcome Email
- Folder **Client Onboarding**: Monthly Revenue Check-In, SGP Strategy Session, Renegotiation Session, Roadmap Call, Client Onboarding (Online Biz)
- Folder **Talent Acquisition**: Hired | Stellar Specialist, Setter Hired, Schedule Interview, Applicant Applied, New Hire Resource Folder, Executive Assistant Hired, Hired | Media Buyer, SS Applicant In Review
- Root templates: Client Onboarding (AGP Onboarding), Roadmap Call-copy, SDR Onboarding, Ascendant SDR Agreement, Confirmed Call (24hr Reminder), Support Email, BIV | Offer Access, BIV Community | Week 1

## Tags (151)

| Tag | ID | Contacts | Category | Proposed |
|---|---|---|---|---|
| active | X6dRbq1aOX7KCOCD9x27 | 2 | Legacy tag | DELETE |
| agp - applied | 1lm02PnVpGAbqXbwsdPe | 0 | Legacy tag (unused) | DELETE |
| agp - booked | Wg27rr0tnSQlvRcWvorS | 1 | Legacy tag | DELETE |
| applicant booked interview | Lqn842sIqJttezQHa9lO | 0 | Legacy tag (unused) | DELETE |
| assessment-booking | xLQMrJQRASgWH3p0qbS0 | 0 | Legacy tag (unused) | DELETE |
| assessment-booking-test | 9hG2EP8IcUuycbBIdmth | 0 | Legacy tag (unused) | DELETE |
| at risk - flagged | S9DuvDJbikntWIfaEE38 | 0 | Legacy tag (unused) | DELETE |
| at risk - rescued | gQjUpkgA9wBneMWokvIt | 0 | Legacy tag (unused) | DELETE |
| churned | IgHW6esgHJNl7kpkpAcx | 0 | Legacy tag (unused) | DELETE |
| client | 4NcLN2RkS3UrmgTQk0wz | 2 | Legacy tag | DELETE |
| client - active | hrqe1zQrG39J9C0JB3rx | 0 | Legacy tag (unused) | DELETE |
| client - active (hs) | IysZz4zOs5VaSABaLNaQ | 0 | Legacy tag (unused) | DELETE |
| client - at risk | ZTw4bGEyk2ALa68bohE7 | 0 | Legacy tag (unused) | DELETE |
| client - churned | F1YssMsXMOdQ8bT5ucSC | 0 | Legacy tag (unused) | DELETE |
| client - fulfillment complete | 2jo1Lz6onnYSkoQZrfGR | 0 | Legacy tag (unused) | DELETE |
| client - graduated | ECC8HmPqsuy41HtyfwLI | 0 | Legacy tag (unused) | DELETE |
| client - needs testimonial | Bjxt8a5g6hoA4UjoUyJH | 0 | Legacy tag (unused) | DELETE |
| client - onboarding | t33sh95bU5yzUb2QaeNg | 0 | Legacy tag (unused) | DELETE |
| client - paused | Fz2W8r77d5pB0qyT5Lpw | 0 | Legacy tag (unused) | DELETE |
| contract - expiring soon | coHmazkTcQ1XTutZ5F2E | 0 | Legacy tag (unused) | DELETE |
| contract - pending signature | 19SuoMMLdOqHi7pP9gxW | 0 | Legacy tag (unused) | DELETE |
| contract - rev share active | bXOHuVlAfcbpIyDrksoh | 0 | Legacy tag (unused) | DELETE |
| contract - signed | L20LiTER5lzLjhy5pzjE | 0 | Legacy tag (unused) | DELETE |
| couldn't find caller name | vEK6zOMHbeds63bmnTRh | 1 | Legacy tag | DELETE |
| da-qualified | xF1yQ1KGrwMxKbkjOBpc | 0 | Legacy DA-named tag, not part of the da:* build; unused | REVIEW |
| da:apollo-research | OgzLYLcI8sD3eSUFOK5h | 67 | DA \| Acquisition build | KEEP |
| da:google-search | vWnc2H7kqNTz3WoAbLrJ | 0 | DA \| Acquisition build | KEEP |
| da:inbound | yN3aDHdlmvqXTMFmNI3s | 0 | DA \| Acquisition build | KEEP |
| da:linkedin-dm | DtI0jaap3zoCepqaaRsh | 25 | DA \| Acquisition build | KEEP |
| da:meta-paid | Ht3EOR35Ewv7yqNqUnVm | 0 | DA \| Acquisition build | KEEP |
| da:outreach-hold | LNZ79FTl3eRFZg8mQRaw | 3 | DA \| Acquisition build | KEEP |
| da:suppressed | sOBgrO5iBDt29hfQGGHz | 2 | DA \| Acquisition build | KEEP |
| da:sync-exception | 4Cs5MeqyRN7YNNmbX5ZC | 0 | DA \| Acquisition build | KEEP |
| da:test-fixture | jFMyEl38Q73KJ0LUmDa9 | 0 | DA \| Acquisition build | KEEP |
| da:youtube-organic | tQrNkPXRDQFojUFtuACn | 0 | DA \| Acquisition build | KEEP |
| engaged - high | 580Ut8SHJWnMECas0DOs | 0 | Legacy tag (unused) | DELETE |
| engaged - low | hU3t6xQUMCXKp5O20Fbs | 0 | Legacy tag (unused) | DELETE |
| engaged - mid | 5DxDi6VgznCtLtyPEFZ0 | 0 | Legacy tag (unused) | DELETE |
| fb lead | Anu4Hk75T7jXn5bvV5c5 | 0 | Legacy tag (unused) | DELETE |
| gone - slient | 2vTYrCOF6Pc9Qp8kifMI | 0 | Legacy tag (unused) | DELETE |
| gp - onboarding | FXv81wQbtByw8NNwdabs | 0 | Legacy tag (unused) | DELETE |
| iclosed | ddn6HJqNDpA3KhUb0KWv | 0 | Legacy tag (unused) | DELETE |
| lead - booked | f7aBMvYG9IhlUnwi01lq | 0 | Legacy tag (unused) | DELETE |
| lead - booked call | dHqU8O6hqkLSNrENqTMb | 0 | Legacy tag (unused) | DELETE |
| lead - canceled call | Z3dwvNRWoW9Qt6zpgM5M | 0 | Legacy tag (unused) | DELETE |
| lead - contacted | 3hwG2vGcVOx0aTEjkaKU | 0 | Legacy tag (unused) | DELETE |
| lead - disqualified | 9fasKyUY7TNAmWXa8cBg | 0 | Legacy tag (unused) | DELETE |
| lead - new | 7Hjwes0UpOBjxBWuv4rQ | 0 | Legacy tag (unused) | DELETE |
| lead - no show recovery | KNl4H3CFbbmIxGEysQdc | 0 | Legacy tag (unused) | DELETE |
| lead - no-show | 785OfM2NOQmpprvvOqgp | 0 | Legacy tag (unused) | DELETE |
| lead - not interested | f88RdEjtGCHt4u5BwSDB | 0 | Legacy tag (unused) | DELETE |
| lead - nurture | OBM2DkTCfiGoJmCqxClh | 0 | Legacy tag (unused) | DELETE |
| lead - nurtured | xh2jgbF6lhlvH1V9TL99 | 0 | Legacy tag (unused) | DELETE |
| lead - old | ug8GH577GzlU5XzA0TxC | 117 | Legacy tag | DELETE |
| lead - potential | AHbL2PkkNGfjagrniFCl | 0 | Legacy tag (unused) | DELETE |
| lead - proposal sent | 6rqOWq3MgTPdC3C7vZM1 | 0 | Legacy tag (unused) | DELETE |
| lead - qualified no book | HNvLGy2FXQi0PcSiawkf | 0 | Legacy tag (unused) | DELETE |
| lead - unqualified | ItWSgY7N3yo5cJdyL67t | 0 | Legacy tag (unused) | DELETE |
| lead - unresponsive | qlZ6sV5jXGYzYbDF7Vsl | 6 | Legacy tag | DELETE |
| milestone 1 - completed | xFHFS42HKNTreGQ4hgxQ | 0 | Legacy tag (unused) | DELETE |
| milestone 2 - completed | 61tpCjAXHxavRZ2CXS2V | 0 | Legacy tag (unused) | DELETE |
| milestone 3 - completed | kldSARniGNxAxaLyyz0D | 0 | Legacy tag (unused) | DELETE |
| name via lookup | qPh3bfvFNXDcUWpqFED4 | 1 | Legacy tag | DELETE |
| network - engaged | LS1eUKtd5W0BCN1Z6zE1 | 0 | Legacy tag (unused) | DELETE |
| network - warm contact | 4oQNkcm5XIdOnppMAwWo | 0 | Legacy tag (unused) | DELETE |
| onboarding - completed | oyaaPuH8JCdWzs16D03z | 0 | Legacy tag (unused) | DELETE |
| onboarding - day1 | AdTjAHu1lK4wax0lQrZ5 | 0 | Legacy tag (unused) | DELETE |
| onboarding - day3 | 7SNhwwinSmrRfGdf99R2 | 0 | Legacy tag (unused) | DELETE |
| onboarding - day7 | LvzwDsMNudQtLh2797JF | 0 | Legacy tag (unused) | DELETE |
| onboarding - started | R43Ojf2EJMAuXnMBfI5N | 0 | Legacy tag (unused) | DELETE |
| onboarding - stuck | MygHMeCasFQyG21iZ4Sc | 0 | Legacy tag (unused) | DELETE |
| pit-verify | 6Lzde1WvqNH5FsQeEzMC | 0 | Legacy tag (unused) | DELETE |
| program - completed | qsI1QcDJ1s2H95Y2dN3h | 0 | Legacy tag (unused) | DELETE |
| referral - given | rl8AZEKMUL0R2HA1zGnI | 0 | Legacy tag (unused) | DELETE |
| referral - requested | 1z5s42FsyB4tikJbatNY | 0 | Legacy tag (unused) | DELETE |
| renewal - accepted | bqESaKSvy8dPhwvfsT9v | 0 | Legacy tag (unused) | DELETE |
| renewal - declined | inw0ORwnPv5GVdcAN8fQ | 0 | Legacy tag (unused) | DELETE |
| renewal - offered | aU2RCSHFSsToXG7nSUqM | 0 | Legacy tag (unused) | DELETE |
| renewal - seq started | LoRB6ax9nlbGB9XP0oSY | 0 | Legacy tag (unused) | DELETE |
| rescheduled | Oi8Dn9Oij9ZvXOvpL7r1 | 0 | Legacy tag (unused) | DELETE |
| rev share (paid) | 3FPDCSzJmtgD1BnBzX8N | 0 | Legacy tag (unused) | DELETE |
| rev share -  terminated | Wd0MnBNTGfRWgWTfEOba | 0 | Legacy tag (unused) | DELETE |
| rev share - active | BMa3c5sMsCCEBJcyxKQk | 0 | Legacy tag (unused) | DELETE |
| rev share - suspended | dEp8TvwJ4De3jeUD5lFt | 0 | Legacy tag (unused) | DELETE |
| rev share - terminated | LOu0NeTGfW9nH2Pz9rmi | 0 | Legacy tag (unused) | DELETE |
| risk - client unresponsive | KxW96ZVyJTkhRKbxE6Qh | 0 | Legacy tag (unused) | DELETE |
| risk - payment issue | dSpFcs9nRHCzW0AOqLNe | 0 | Legacy tag (unused) | DELETE |
| risk - pulse low | THSD5wVpmoRPmk0Q2UMo | 0 | Legacy tag (unused) | DELETE |
| risk - rev share report missing | AxmdKDKLOdaOValk2MdN | 0 | Legacy tag (unused) | DELETE |
| rre - lead | qKWfpVLvpRKaxo7Djbmy | 0 | Legacy tag (unused) | DELETE |
| sales - deal closed | k1tVV0CXw8RT9C4uBsEF | 0 | Legacy tag (unused) | DELETE |
| sales - deal lost | nvgpleTqqM0KvthBV7qR | 0 | Legacy tag (unused) | DELETE |
| sales - lost | YfnYceJko1J3cPncoczq | 0 | Legacy tag (unused) | DELETE |
| sales - paid in full | PPX66cw0SxAN30Hi655U | 0 | Legacy tag (unused) | DELETE |
| sales - payment plan | Hp0oSs137sJsV0LgIH8c | 0 | Legacy tag (unused) | DELETE |
| sales - pending follow-up | nblXTMjrhxxW2e3lVFUQ | 0 | Legacy tag (unused) | DELETE |
| sales - re-engaged | ZT5hbyzBjsX1BV3jlsvo | 0 | Legacy tag (unused) | DELETE |
| sales - rev share client | pF1eVYNYsMjJtH5bBkOn | 0 | Legacy tag (unused) | DELETE |
| sales - strategy no show | z6GDx4iHQVP1HEpbKFLI | 0 | Legacy tag (unused) | DELETE |
| sales - won | U6KR0Sipom27pQRN3C8n | 0 | Legacy tag (unused) | DELETE |
| sel-confirmed-owner | BaUorKfiooomV0xT3G0q | 3 | Selestial | DELETE |
| sel-email-bounced | XNya3sgA0mrIEkx7cuwx | 21 | Selestial | DELETE |
| sel-email-followup | lIAmFnQcArF05WijKUcr | 16 | Selestial | DELETE |
| sel-email-only | UkXomMcRTgBggN9NkrqG | 2 | Selestial | DELETE |
| sel-email1-sent | H3d3P937eWvcgZOc0kTi | 84 | Selestial | DELETE |
| sel-exclude | zDUxqrqJpwI8eZPILz22 | 22 | Selestial | DELETE |
| sel-hi-there | TKulw1aHc5QohpJMBOiA | 6 | Selestial | DELETE |
| sel-import-dec2026 | yVxJOeij0hRt2HYLqLVN | 180 | Selestial | DELETE |
| sel-recruiter-video-sent | 49pjbfSOSEplTK8fUTSz | 290 | Selestial | DELETE |
| sel-released | 5L1RHYiQ2qReLW7hS1av | 90 | Selestial | DELETE |
| sel-sms-likely | 40ltVBXDcs322LqwaQ4A | 45 | Selestial | DELETE |
| sel-sms-pilot | MC1w3x5I5uLHjK02UNTE | 20 | Selestial | DELETE |
| sel-sms-strong | tqbqZuoZ3QjUq8fmqTzq | 10 | Selestial | DELETE |
| sel-sms-unknown | ZU4iAUMkt632k9SLA0jL | 247 | Selestial | DELETE |
| sel-unknown-send | eoiV5oa3uK766Ty3Hn8D | 36 | Selestial | DELETE |
| selestial early access | 4IyuesjaGupXGsbOVyUT | 0 | Selestial | DELETE |
| selestial-acquisition | KIzBjnzG4rvbxO8hrTkd | 3 | Selestial | DELETE |
| sequence - nurture 1 | 2sK2mDwH0tvas1smZ6QR | 0 | Legacy tag (unused) | DELETE |
| source - affiliate referral | 1t1TfMjXCfsltA8JkNcP | 0 | Legacy tag (unused) | DELETE |
| source - da.io site | vUaVRRRsZbgPvPJskopG | 0 | Legacy tag (unused) | DELETE |
| source - event/networking | Ce0Vn1uhXKbm6yZCBD2e | 0 | Legacy tag (unused) | DELETE |
| source - free resource download | e8i0NWnJ1iVH1VGCH4c2 | 0 | Legacy tag (unused) | DELETE |
| source - iclosed | ALnDvyqq8Q1F1CHi3ntX | 0 | Legacy tag (unused) | DELETE |
| source - organic | Kwmkv7GZuC76xHVmseBr | 0 | Legacy tag (unused) | DELETE |
| source - organic facebook | kTat6cVQBzieCa6farb1 | 0 | Legacy tag (unused) | DELETE |
| source - organic instagram | fzzyIYlYCyzGFLMeUgM5 | 0 | Legacy tag (unused) | DELETE |
| source - organic linkedin | CoN4Sx2BuM7lDSXIFWun | 0 | Legacy tag (unused) | DELETE |
| source - organic website | 3gj9S1QFlK58DYkm2MCA | 0 | Legacy tag (unused) | DELETE |
| source - organic youtube | YM3Ze3QcBMzhVEgU3ftj | 0 | Legacy tag (unused) | DELETE |
| source - paid facebook ads | 7THgcMLzNvaTcV3lWE1P | 117 | Legacy tag | DELETE |
| source - paid google ads | 58T7voOlYIY5QSmqWLe4 | 0 | Legacy tag (unused) | DELETE |
| source - paid instagram ads | hBoRWThon6Kp91OMWKZW | 0 | Legacy tag (unused) | DELETE |
| source - paid youtube ads | t3NxteQuLswdx4K4oz8w | 0 | Legacy tag (unused) | DELETE |
| source - partner webinar | uEAQrx2qDYg55uX7L4FB | 0 | Legacy tag (unused) | DELETE |
| source - referral (client) | D8pJq6cFMtVpwa8nnt5q | 0 | Legacy tag (unused) | DELETE |
| source - referral (partner) | tWXaPb8N323giGmp3lED | 0 | Legacy tag (unused) | DELETE |
| source - retargeting | yVTmRx2fCxsUphIS5DjO | 0 | Legacy tag (unused) | DELETE |
| source - support/inquiry | WVhcDvP0JtctF980p4yj | 0 | Legacy tag (unused) | DELETE |
| status - potential | xXFsQY71hK8lcrxiUS5Q | 0 | Legacy tag (unused) | DELETE |
| talent - applicant | UxeBr3eHh8Tepi0REluc | 0 | Legacy tag (unused) | DELETE |
| talent - hired | flHLIyO3YyF5f3loCZ7y | 0 | Legacy tag (unused) | DELETE |
| talent - interview scheduled | 1FxNn9GqU2Bw75Y1YKwv | 0 | Legacy tag (unused) | DELETE |
| talent - interviewed | fkRZVCs5Z68PdjuShBGP | 0 | Legacy tag (unused) | DELETE |
| talent - no hire | DcPxiloWQzdBdANkkLhj | 0 | Legacy tag (unused) | DELETE |
| talent - offer accepted | 0hDvrg3PakWSMETDpv8H | 0 | Legacy tag (unused) | DELETE |
| talent - offer extended | GMNYvZxCabRZx3oidahR | 0 | Legacy tag (unused) | DELETE |
| talent - reviewed | VujTUI3Reupf3m865wEA | 0 | Legacy tag (unused) | DELETE |
| talent-pipeline | mfKbDffcmqaaEIfIDBhN | 0 | Legacy tag (unused) | DELETE |
| testimonial - received | ZQdzu15WSgThBCmfP7D3 | 0 | Legacy tag (unused) | DELETE |
| testimonial - requested | jaSZB0bqszh0mUucKwTO | 0 | Legacy tag (unused) | DELETE |
| trigger-da-step1 | OVAYdUmpx1p1BoKDhEyK | 0 | Legacy DA-named tag, not part of the da:* build; unused | REVIEW |

## Custom values (28)

| Name | ID | Key | Value | Category | Proposed |
|---|---|---|---|---|---|
| Twilio Number In link Form | 6vd1wgle2dgoOGFJGJOw | {{ custom_values.twilio_number_in_link_form }} | (empty) | Legacy custom value (empty) | DELETE |
| Notifications Email For Client | 9rX5258BQKiCc3SyMyML | {{ custom_values.notifications_email_for_client }} | (empty) | Legacy custom value (empty) | DELETE |
| Synthflow AI - Seller Funnel Lead Capture Model ID | COnccpIFwwveETRULKoY | {{ custom_values.synthflow_ai__seller_funnel_lead_capture_model_id }} | (empty) | Legacy custom value (empty) | DELETE |
| Synthflow AI - API Key | 9FhOE1HPBrVnbafmLOWd | {{ custom_values.synthflow_ai__api_key }} | (empty) | Legacy custom value (empty) | DELETE |
| Claim Thank You Page | HN4Owv4mKx4IvKBdRnYq | {{ custom_values.claim_thank_you_page }} | (empty) | Legacy custom value (empty) | DELETE |
| Your App Login URL | FcrYaAOzwsE7HEYyx9CJ | {{ custom_values.your_app_login_url }} | (empty) | Legacy custom value (empty) | DELETE |
| From Email | NiiW0mMocWWutyV0ItCR | {{ custom_values.from_email }} | (empty) | Legacy custom value (empty) | DELETE |
| Booking Thank You Page | PZLImWy55n8eiDLEgcUl | {{ custom_values.booking_thank_you_page }} | (empty) | Legacy custom value (empty) | DELETE |
| Offer Name | TsTRp4sjKpA2RqSuU0ec | {{ custom_values.offer_name }} | (empty) | Legacy custom value (empty) | DELETE |
| Legal Company Name | aBjdDk3kzXujrmwonRnJ | {{ custom_values.legal_company_name }} | Legal Company Name | Legacy custom value | DELETE |
| Synthflow AI - Buying Funnel Lead Capture Model ID | f7in0WnaVlaQTJkRNe4p | {{ custom_values.synthflow_ai__buying_funnel_lead_capture_model_id }} | (empty) | Legacy custom value (empty) | DELETE |
| Logo Image URL | lPvDXLY0kgy8IWxE0oIM | {{ custom_values.logo_image_url }} | (empty) | Legacy custom value (empty) | DELETE |
| Twilio Number | zkahMI9ngRSlTbmA6Lph | {{ custom_values.twilio_number }} | (empty) | Legacy custom value (empty) | DELETE |
| Bear Token | znb9YQUnQKTgUofu5WFI | {{ custom_values.bear_token }} | <redacted secret> | Legacy custom value | DELETE |
| DA Assessment Landing URL | xQBLqBji6VNUBmO07qQz | {{ custom_values.da_assessment_landing_url }} | https://acq.divineacquisition.io | DA \| Acquisition build | KEEP |
| DA Assessment Booking Widget Live | T1zSwkjN2uW7gMRfzUpl | {{ custom_values.da_assessment_booking_widget_live }} | https://api.leadconnectorhq.com/widget/booking/v0e24e3kxYEGCTUkSP4A | DA \| Acquisition build | KEEP |
| DA Assessment Booking Widget Draft | EFjtXJr4RlM3DyNaqVyQ | {{ custom_values.da_assessment_booking_widget_draft }} | https://api.leadconnectorhq.com/widget/booking/hfI5zqJTXRxrq3hGnnDg | DA \| Acquisition build | KEEP |
| DA Scope Booking Widget Draft | sHvfJXWSVGWrjgM35Ow8 | {{ custom_values.da_scope_booking_widget_draft }} | https://api.leadconnectorhq.com/widget/booking/QAyHwjSKuDxPNpJgqRcN | DA \| Acquisition build | KEEP |
| DA Track URL Apollo Cold Email | tn78LzhyZ4kI1MT4lHGF | {{ custom_values.da_track_url_apollo_cold_email }} | https://acq.divineacquisition.io/?utm_source=apollo&utm_medium=cold_email&utm_campaign=da_assessment&utm_content={{seque | DA \| Acquisition build | KEEP |
| DA Track URL LinkedIn Outbound DM | 9V8lKDIZT5UMs2tUr650 | {{ custom_values.da_track_url_linkedin_outbound_dm }} | https://acq.divineacquisition.io/?utm_source=linkedin&utm_medium=outbound_dm&utm_campaign=da_assessment&utm_content=dm_v | DA \| Acquisition build | KEEP |
| DA Track URL YouTube Description | Dz1HeTOd5cQTvMtm2gq7 | {{ custom_values.da_track_url_youtube_description }} | https://acq.divineacquisition.io/?utm_source=youtube&utm_medium=organic_video&utm_campaign=da_assessment&utm_content=vid | DA \| Acquisition build | KEEP |
| DA Track URL LinkedIn Organic | du1KCT8c0TcvYd5SaVpG | {{ custom_values.da_track_url_linkedin_organic }} | https://acq.divineacquisition.io/?utm_source=linkedin&utm_medium=organic_social&utm_campaign=da_assessment&utm_content=p | DA \| Acquisition build | KEEP |
| DA Track URL YouTube Pinned Comment | EW3ycMuI2Y3t7ymBLh3Q | {{ custom_values.da_track_url_youtube_pinned_comment }} | https://acq.divineacquisition.io/?utm_source=youtube&utm_medium=organic_video&utm_campaign=da_assessment&utm_content=vid | DA \| Acquisition build | KEEP |
| DA Track URL YouTube Profile | OqPXeMAG3y2vtBjn0mCO | {{ custom_values.da_track_url_youtube_profile }} | https://acq.divineacquisition.io/?utm_source=youtube&utm_medium=organic_video&utm_campaign=da_assessment&utm_content=cha | DA \| Acquisition build | KEEP |
| DA Track URL Meta Paid FB | 7YhOUwlOFsET1372xSLQ | {{ custom_values.da_track_url_meta_paid_fb }} | https://acq.divineacquisition.io/?utm_source=fb_ad&utm_medium=paid_social&utm_campaign={{campaign.id}}&utm_content={{ad. | DA \| Acquisition build | KEEP |
| DA Track URL Google Search | T75LBFxsfD4kSLuBWvRF | {{ custom_values.da_track_url_google_search }} | https://acq.divineacquisition.io/?utm_source=google&utm_medium=cpc&utm_campaign={campaignid}&utm_content={creative}&utm_ | DA \| Acquisition build | KEEP |
| DA Track URL Meta Paid IG | L6YwKkoY4fvJyqNY6ZTf | {{ custom_values.da_track_url_meta_paid_ig }} | https://acq.divineacquisition.io/?utm_source=fb_ad&utm_medium=paid_social&utm_campaign={{campaign.id}}&utm_content={{ad. | DA \| Acquisition build | KEEP |
| Sign Up Date | MiOIo5KAmh6kb7GyC5bM | {{ custom_values.sign_up_date }} | (empty) | Legacy custom value (empty) | DELETE |

## Custom fields outside the DA build (130 of 192)

### Selestial fields (36)

| Name | ID | Model | Type | Key | Folder | Options | Contacts w/ value | Created |
|---|---|---|---|---|---|---|---|---|
| How are you managing your cleaning business today? | cTsjhXYvz3Bqex1PrAPQ | contact | SINGLE_OPTIONS | contact.how_are_you_managing_your_cleaning_business_today | Additional Info | Jobber, Housecall Pro, BookingKoala, ZenMaid, Another platform, Spreadsheets, texts and calendars | 2 | 2026-12-03 |
| How many cleaners are currently working with you? | ON2qmB44B85obnzXVamz | contact | SINGLE_OPTIONS | contact.how_many_cleaners_are_currently_working_with_you | Additional Info | Just me, 1–5 cleaners, 6–15 cleaners, 16–30 cleaners, 31+ cleaners | 2 | 2026-12-03 |
| I hereby agree with Selestial TOS & Privacy Policy | aIzhdoWN3AdwB7G6PlT9 | contact | RADIO | contact.i_hereby_agree_with_selestial_tos__privacy_policy | Additional Info | Yes, No | 2 | 2026-12-03 |
| Selestial: 31+ cleaners | ROf8k856xHMbXnenNhgJ | contact | TEXT | contact.selestial_31_cleaners | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Account | VYkVeNat53HQpCCIfmEd | contact | TEXT | contact.selestial_account | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Ad | e0boV3ZP6TCTe1NQJolk | contact | TEXT | contact.selestial_ad | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Ad set | l0UeK4xALXFlGo74vk96 | contact | TEXT | contact.selestial_ad_set | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Appointment host | RvPHXvTVKpRfwaXw0cro | contact | TEXT | contact.selestial_appointment_host | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Appointment ID | 9hvPzGfEfP3xQwCb1199 | contact | TEXT | contact.selestial_appointment_id | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Appointment status | EB8qGmuaXumuutyyb6BU | contact | TEXT | contact.selestial_appointment_status | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Appointment time | UU3X0bemMH1M55NYV2ic | contact | TEXT | contact.selestial_appointment_time | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Booking timestamp | MIUcrbqvTZrQGrXi44Yu | contact | TEXT | contact.selestial_booking_timestamp | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Call outcome | 4fPBd1dxGpAj4z3ypYeW | contact | TEXT | contact.selestial_call_outcome | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Campaign | 81cBdXCyWU0FnOAEtrQs | contact | TEXT | contact.selestial_campaign | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Checkout reference | 5Aq7V6CJvaezsDrdFPXi | contact | TEXT | contact.selestial_checkout_reference | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Cleaner count | XYwNsVyBb0EEQkhL7KB4 | contact | TEXT | contact.selestial_cleaner_count | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Current platform | ins7FwNq3rKBpy21e1V5 | contact | TEXT | contact.selestial_current_platform | Additional Info |  | 0 | 2026-12-06 |
| Selestial: First-touch attribution | 4Uydwbi1wrW2AWV8OU5c | contact | TEXT | contact.selestial_firsttouch_attribution | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Hiring focused | ZpIEQRDDKIXKI4J5dqGp | contact | TEXT | contact.selestial_hiring_focused | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Landing page | mqSGaaH19GR14UvJhIJI | contact | TEXT | contact.selestial_landing_page | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Last synchronized | YdxCrQbpzIFbZRdSHWma | contact | TEXT | contact.selestial_last_synchronized | Additional Info |  | 1 | 2026-12-06 |
| Selestial: Last-touch attribution | hl3krFSq2yZ2oj7ZJFMf | contact | TEXT | contact.selestial_lasttouch_attribution | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Next action | P2o6U7yAnj1HnencCQCx | contact | TEXT | contact.selestial_next_action | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Next action due | PRHeuXcMjhMXkv9JDQUp | contact | TEXT | contact.selestial_next_action_due | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Next action owner | Rpv9251L5G9u6gRhGEhJ | contact | TEXT | contact.selestial_next_action_owner | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Objections | WSqmDmaySEMcbZLFGi96 | contact | TEXT | contact.selestial_objections | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Operational constraint | HdV8KtSjrBPDUYIkkAWa | contact | TEXT | contact.selestial_operational_constraint | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Qualification category | YO36LMrS0WwXZlYhWM75 | contact | TEXT | contact.selestial_qualification_category | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Qualification score | o5Q4UcZmlgvjTt3vni9i | contact | TEXT | contact.selestial_qualification_score | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Qualification status | mOikRSPFvEe5XBZxRESO | contact | TEXT | contact.selestial_qualification_status | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Recommended initial agents | 3XdMiyy0VA4MO4asUice | contact | TEXT | contact.selestial_recommended_initial_agents | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Scheduling provider | pbXemlLjboMNzG0NyB0M | contact | TEXT | contact.selestial_scheduling_provider | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Scheduling provider contact ID | IsznlzrsyiCG6P4GLp64 | contact | TEXT | contact.selestial_scheduling_provider_contact_id | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Scoring version | eoxs1jY4B9f1nwlsJEKq | contact | TEXT | contact.selestial_scoring_version | Additional Info |  | 0 | 2026-12-06 |
| Selestial: Subscription status | UxQ3nWn7IBeN6OuNAurv | contact | TEXT | contact.selestial_subscription_status | Additional Info |  | 0 | 2026-12-06 |
| What takes the most time away from running and growing your cleaning business? | 8bteJ3IQlRGB7kaFTWnK | contact | SINGLE_OPTIONS | contact.what_takes_the_most_time_away_from_running_and_growing_your_cleaning_business | Additional Info | Following up with leads and quotes, Recruiting and onboarding cleaners, Scheduling cleaners and finding coverage, Handling customer messages and requests, Getting customers to book again, I’m handling | 2 | 2026-12-03 |

### Ambiguous fields — need Malik review (13)

| Name | ID | Model | Type | Key | Folder | Options | Contacts w/ value | Created |
|---|---|---|---|---|---|---|---|---|
| AI Discovery: Budget | Wiy8ZBYEACx4d0oIidZQ | contact | SINGLE_OPTIONS | contact.ai_discovery_budget | Additional Info | Under $3k, $3k–$5k, $5k–$10k, $10k+, Not sure yet | 0 | 2026-12-09 |
| AI Discovery: Business challenge to solve with AI | Ncq5poc4bWKGCQb2gRt7 | contact | LARGE_TEXT | contact.ai_discovery_business_challenge_to_solve_with_ai | Additional Info |  | 0 | 2026-12-09 |
| AI Discovery: Current software and tools | 0hIQAviGhrOKMbJKutuI | contact | LARGE_TEXT | contact.ai_discovery_current_software_and_tools | Additional Info |  | 0 | 2026-12-09 |
| AI Discovery: Decision involvement | K5BqfFWCyiKcQrAyPZlL | contact | SINGLE_OPTIONS | contact.ai_discovery_decision_involvement | Additional Info | Just me, Me plus a partner or team, Someone else decides | 0 | 2026-12-09 |
| AI Discovery: Outcome that would make this a win | YWyoTBlV02vX4CiIvS2o | contact | LARGE_TEXT | contact.ai_discovery_outcome_that_would_make_this_a_win | Additional Info |  | 0 | 2026-12-09 |
| AI Discovery: Problem awareness | ARn77DDi3jGPr1WHqLzM | contact | SINGLE_OPTIONS | contact.ai_discovery_problem_awareness | Additional Info | Something feels off, Problem, unclear cause, Cause known, no fix, Exploring AI solutions, Clear build idea, Project fully defined | 0 | 2026-12-09 |
| AI Discovery: Problem to solve | oZLsdl0hqGbZM1bCvIp5 | contact | SINGLE_OPTIONS | contact.ai_discovery_problem_to_solve | Additional Info | Leads or customers aren't followed up with fast enough, Repetitive admin or data entry, Tools don't talk to each other, Customer questions and support take too much time, Need a custom app or internal | 0 | 2026-12-09 |
| AI Discovery: Role | HANA5fuvqRcDik3uFZfx | contact | SINGLE_OPTIONS | contact.ai_discovery_role | Additional Info | Owner/Founder, Executive, Manager, Other | 0 | 2026-12-09 |
| AI Discovery: Timeline | TFwDzUatNyTmMa4dMNft | contact | SINGLE_OPTIONS | contact.ai_discovery_timeline | Additional Info | ASAP, 1–3 months, 3+ months, Just researching | 0 | 2026-12-09 |
| fbclid | zsnBdvVo4QO9td61kAai | contact | TEXT | contact.fbclid | Additional Info |  | 2 | 2026-12-05 |
| What problem do you want AI to solve? | uMPqlAxXpcb08qTNjYHy | contact | SINGLE_OPTIONS | contact.what_problem_do_you_want_ai_to_solve | Additional Info | Leads or customers aren't followed up with fast enough, My team spends too much time on repetitive admin or data entry, Our tools don't talk to each other, so we're copying data between systems, Custo | 0 | 2026-12-09 |
| Problem Awareness | ufYk8J6bmnsq5Yg2qnjW | contact | SINGLE_OPTIONS | contact.problem_awareness | DA™ Intake | Something Feels Off, Problem, Unclear Of Cause, Cause Known, No Fix, Exploring AI Solutions, Clear Build Idea, Project Fully Defined | 0 | 2026-12-09 |
| Decision Makers | 6raohFtybGfR1DA8qNAl | contact | SINGLE_OPTIONS | contact.decision_makers | Qualification & Sales | Just Me, Me Plus A Partner | 0 | 2026-12-09 |

### Legacy / pre-GTM fields (81)

| Name | ID | Model | Type | Key | Folder | Options | Contacts w/ value | Created |
|---|---|---|---|---|---|---|---|---|
| Reason | lxH2YkWTD1F88hnJxRDO | contact | RADIO | contact.reason | Additional Info | Technical, Support, Feedback, Other | 0 | 2024-10-10 |
| Churn Risk Score | TFBbyq109NxMiYibcAMA | contact | SINGLE_OPTIONS | contact.churn_risk_score | Client Health & Retention | Low, Medium, High | 1 | 2025-07-15 |
| Client Satisfaction Score | V9vuUwMILqkCbSan98vh | contact | SINGLE_OPTIONS | contact.client_satisfaction_score | Client Health & Retention | 1, 2, 3, 4, 5 | 1 | 2025-07-15 |
| Engagement Level | POscgxF8sZFzfYHWknQ9 | contact | SINGLE_OPTIONS | contact.engagement_level | Client Health & Retention | High, Moderate, Low | 1 | 2025-07-15 |
| Last Check-In Date | 9S1rp5MfMaeHhoFjv9HL | contact | DATE | contact.last_checkin_date | Client Health & Retention |  | 0 | 2025-07-15 |
| Milestone Status | fbMzoHoWL6z324uZ1kGZ | contact | SINGLE_OPTIONS | contact.milestone_status | Client Health & Retention | Not Started, Midway, Completed | 1 | 2025-07-15 |
| Upsell Readiness | lbiwkzkdonIjSR74McxX | contact | SINGLE_OPTIONS | contact.upsell_readiness | Client Health & Retention | Not Qualified, Nurture, Ready | 1 | 2025-07-15 |
| Ad Campaign | ZM2Xotp9yCcSlywHZBDa | contact | TEXT | contact.ad_campaign | DA™ Attributions |  | 7 | 2025-12-31 |
| Ad Creative | e5ZM2ruS78G8RM8TMK8C | contact | TEXT | contact.ad_creative | DA™ Attributions |  | 0 | 2025-12-31 |
| Ad Lead Source | UGetYNBiktyeFiXiNrWm | contact | TEXT | contact.ad_lead_source | DA™ Attributions |  | 117 | 2025-12-31 |
| Business Niche | 3WoWdUbZzgzUikCtclHS | contact | TEXT | contact.business_niche | DA™ Attributions |  | 3 | 2026-09-11 |
| Business Type | 6BxUC7n5Ht9SlK8EeEdC | contact | SINGLE_OPTIONS | contact.business_type_hs | DA™ Attributions | Local Business, Online Business | 10 | 2025-12-31 |
| Call Outcome | gTX7p2ZuksAhAQpxKvtB | contact | SINGLE_OPTIONS | contact.call_outcome | DA™ Attributions | Showed, No-Show, Rescheduled, Cancelled | 0 | 2025-12-31 |
| Deal Value (HS) | TB6AE2W5IdrsdCeRZgCr | contact | MONETORY | contact.deal_value_hs | DA™ Attributions |  | 0 | 2025-12-31 |
| Qualified | CsJtXlQyTdMZEky9dqYd | contact | RADIO | contact.qualified | DA™ Attributions | Yes, No, Pending | 0 | 2025-12-31 |
| Airtable Record ID | EBv3zcAvqSJP8ElvCNgd | contact | TEXT | contact.airtable_record_id | DA™ Intake |  | 0 | 2026-08-27 |
| No-Show Count | ktCQqsm6HT7sgjps3bUC | contact | NUMERICAL | contact.noshow_count | DA™ Intake |  | 3 | 2026-08-27 |
| Objection | 7rNLBji1cpSeiXn9UcqX | contact | SINGLE_OPTIONS | contact.objection | DA™ Intake | Price, Timing, DIY, Trust, Fit, Thinking | 0 | 2026-08-27 |
| Qualification Result | dFMIpcMuNqtekHdAqOsl | contact | SINGLE_OPTIONS | contact.qualification_result | DA™ Intake | Qualified, Manual Review, Disqualified | 3 | 2026-08-27 |
| Readiness Score | VG9qygk2i3kUOixLsTAM | contact | NUMERICAL | contact.readiness_score | DA™ Intake |  | 0 | 2026-08-27 |
| Source Trust Tier | 6bbPXG0j2Vjbc0q1imUw | contact | SINGLE_OPTIONS | contact.source_trust_tier | DA™ Intake | T1 - Warm, T2 - Familiar, T3 - Cold | 3 | 2026-08-27 |
| Stated Pain | czp1khnGwAdSPXf0ZxGn | contact | TEXT | contact.stated_pain | DA™ Intake |  | 3 | 2026-08-27 |
| Churn Reason | EFY7g3ePwxgzcnnvmqFg | contact | SINGLE_OPTIONS | contact.churn_reason | DA™ Retention OS | Time, Money, Results, Fit, Other | 0 | 2025-12-06 |
| Client Health | 9QcIeET0PujiweWFfg9I | contact | SINGLE_OPTIONS | contact.client_health | DA™ Retention OS | Health, Watch, At-Risk, Critical | 0 | 2025-12-06 |
| Days Since Last Engage | 4883qzQb8HscTVqAndVX | contact | NUMERICAL | contact.days_since_last_engage | DA™ Retention OS |  | 0 | 2025-12-06 |
| Engagement Score | 1DzpnD1yJ2ac4xiGeX3s | contact | NUMERICAL | contact.engagement_score | DA™ Retention OS |  | 3 | 2025-12-06 |
| First Win Date | Jf8Bv4MBPSqyTJaekVJe | contact | DATE | contact.first_win_date | DA™ Retention OS |  | 0 | 2025-12-06 |
| Last Engagement Date | 2z25keQcIF9oImJiG16H | contact | DATE | contact.last_engagement_date | DA™ Retention OS |  | 0 | 2025-12-06 |
| Milestone 1 Complete | LGZ4PYRg38xCopZd8jkL | contact | CHECKBOX | contact.milestone_1_complete | DA™ Retention OS | Yes, No | 0 | 2025-12-06 |
| Milestone 2 Complete | xE5tfi5rjkNJSuSJrkz8 | contact | CHECKBOX | contact.milestone_2_complete | DA™ Retention OS | Yes, No | 0 | 2025-12-06 |
| Milestone 3 Complete | hvi3elDDlFaL3WBYpjFs | contact | CHECKBOX | contact.milestone_3_complete | DA™ Retention OS | Yes, No | 0 | 2025-12-06 |
| Onboarding Complete | RSi49lpkCTJcDlDDSq6l | contact | CHECKBOX | contact.onboarding_complete | DA™ Retention OS | Yes, No | 0 | 2025-12-06 |
| Original Deal Value | dM1gZ2nRlS1kR2Yzas9W | contact | MONETORY | contact.original_deal_value | DA™ Retention OS |  | 0 | 2025-12-06 |
| Primary Outcome Hit | Nn02HK302OChETYD7zNk | contact | CHECKBOX | contact.primary_outcome_hit | DA™ Retention OS | Yes, No | 0 | 2025-12-06 |
| Program End Date | kwhhOfgquKnEkGheVkPD | contact | DATE | contact.program_end_date | DA™ Retention OS |  | 0 | 2025-12-06 |
| Program Start Date | 3ueebtMcaR9H2cLGKMol | contact | DATE | contact.program_start_date | DA™ Retention OS |  | 0 | 2025-12-06 |
| Referral Count | kxcwSa4H3QxVpAbwEonH | contact | NUMERICAL | contact.referral_count | DA™ Retention OS |  | 0 | 2025-12-06 |
| Referred By | HvOsVQQbKhJ3WcaQ7feA | contact | TEXT | contact.referred_by | DA™ Retention OS |  | 0 | 2025-12-06 |
| Renewal Amount | s0Hrb3P3c69cSqKXDIAJ | contact | MONETORY | contact.renewal_amount | DA™ Retention OS |  | 0 | 2025-12-12 |
| Renewal Eligible Date | JauyRAhOBF6pmqVpRiqp | contact | DATE | contact.renewal_eligible_date | DA™ Retention OS |  | 0 | 2025-12-06 |
| Renewal Status | udEHBwRM6XmYwR5GQruB | contact | SINGLE_OPTIONS | contact.renewal_status | DA™ Retention OS | Not Yet, Offered, Accepted, Declined | 0 | 2025-12-06 |
| Testimonial Status | RuMvhBesR3DPaBIHejoz | contact | SINGLE_OPTIONS | contact.testimonial_status | DA™ Retention OS | Not Asked, Asked, Received | 0 | 2025-12-06 |
| Total Lifetime Value | bZzreremXt3PgjpVo43Y | contact | MONETORY | contact.total_lifetime_value | DA™ Retention OS |  | 0 | 2025-12-06 |
| Currency | AeYnBkT7EnlZbhitgk7A | contact | MULTIPLE_OPTIONS | contact.currency | Financial & Attribution | USD, EUR, CAD | 3 | 2024-05-25 |
| Deal Size(In $ USD) | WereAYrl3zNasAMZ2Q1h | contact | MONETORY | contact.deal_size | Financial & Attribution |  | 3 | 2024-05-25 |
| Money Upfront | wnqxVTn8ZAd5V65CVtFm | contact | MONETORY | contact.money_upfront | Financial & Attribution |  | 3 | 2024-05-25 |
| Payment Details | EnKWZIDo89LnF5HMfpNM | contact | SINGLE_OPTIONS | contact.payment_details | Financial & Attribution | Paid In Full, 2-Pay Installment, 3-Pay Installment | 3 | 2025-04-29 |
| Payment Method | tDJiBJsojZixG0wAZbVV | contact | MULTIPLE_OPTIONS | contact.payment_method | Financial & Attribution | Strip, Paypal, Wise, Crypto, Wire Transfer | 3 | 2024-05-25 |
| Program / Offer | Nvzf2BJM07VDCo5W7esT | contact | MULTIPLE_OPTIONS | contact.program | Financial & Attribution | Stellar Sales OS, Stellar Sales OS (LB) | 3 | 2024-05-25 |
| Sales Rep | 00p5EOj403NhMDy7y7f9 | contact | TEXT | contact.sales_rep | Financial & Attribution |  | 7 | 2024-05-25 |
| Sign Up Date | vKHLvviE4pgVUkyjme3R | contact | DATE | contact.date_signed | Financial & Attribution |  | 3 | 2024-05-25 |
| Select Your Time Zone? | 6TqLO2YBvMrXmArhD6Kc | contact | SINGLE_OPTIONS | contact.select_your_time_zone | General Info | Eastern Time: (EST/EDT), Central Time: (CST/CDT), Mountain Time: (MST/MDT), Pacific Time: (PST/PDT), Alaska Time: (AKST/AKDT) | 2 | 2024-08-26 |
| Where did here about us from ? | uMkytSJgQRZj0qFIrUxw | contact | SINGLE_OPTIONS | contact.where_did_here_about_us_from_ | General Info | Instagram, Youtube, Facebook, Google, Website, Friend Or Relative, Referral, Other | 5 | 2024-08-26 |
| Account Assets Provided | SDCmzU6nk6NRIn3dnZQ3 | contact | MULTIPLE_OPTIONS | contact.account_assets_provided | Onboarding & Fulfillment | Logo, Website, Zapier Access, Domain Access, Payment Integration | 0 | 2025-07-15 |
| Client CRM System | Cpb7EedGcl1RCj22tlyk | contact | SINGLE_OPTIONS | contact.client_crm_system | Onboarding & Fulfillment | GoHighLevel, ActiveCampaign, HubSpot, Monday, Jobber | 2 | 2025-07-15 |
| Client File | HLc5W6gdb4cvyi7qos6h | contact | TEXT | contact.client_file | Onboarding & Fulfillment |  | 0 | 2024-06-18 |
| Client Start Date | GNxEtEZM6GWSLWOplEvH | contact | DATE | contact.client_start_date | Onboarding & Fulfillment |  | 1 | 2025-07-15 |
| CSM Assigned | OKopenQDO6xSPm3qJmHt | contact | TEXT | contact.csm_assigned | Onboarding & Fulfillment |  | 2 | 2025-07-15 |
| Custom Subdomain URL | Itf0agGaBN8NKTo27hZs | contact | TEXT | contact.custom_subdomain_url | Onboarding & Fulfillment |  | 0 | 2025-07-15 |
| Main Offer | thvJbxpELj1CPmjWL8Hb | contact | SINGLE_OPTIONS | contact.main_offer | Onboarding & Fulfillment | Stellar Growth Protocol, Ascendant Growth Protocol, Stellar Partner Protocol, Ascendant Partner Protocol, Stellar Oversight & Management | 5 | 2025-07-15 |
| Onboarding Status | QWr2TDIdH8C4tKtVrc8N | contact | SINGLE_OPTIONS | contact.onboarding_status | Onboarding & Fulfillment | Not Started, In Progress, Completed | 2 | 2025-07-15 |
| Success Metric | f8yistY3JbrwBGSfXOE7 | contact | TEXT | contact.success_metric | Onboarding & Fulfillment |  | 0 | 2025-07-15 |
| Top 3 Goals (90 - 180 Days) | OH2fNat9pfSkOGLMN0X4 | contact | MULTIPLE_OPTIONS | contact.top_3_goals_90__180_days | Onboarding & Fulfillment | Build a consistent lead generation system, Increase my sales conversion rate, Improve client retention and engagement, Automate my client onboarding process, Optimize my messaging and follow-up, Scale | 2 | 2025-07-15 |
| Budget Range | bo2zHmG6pmIw383M6Azi | contact | SINGLE_OPTIONS | contact.budget_range | Qualification & Sales | Less than $1K, $1K–$3K, $3K–$10K, $10K–$25K, $25K+ | 1 | 2025-07-15 |
| Follow-Up Owner | GQrBu677DaNEmo975agr | contact | SINGLE_OPTIONS | contact.followup_owner | Qualification & Sales | Dedicated Setter, Founder (Me), Nobody, Not Sure, Biz Partner | 0 | 2026-08-21 |
| Lead Source | 4xjLMJ5z1H5o7aCbJpbQ | contact | SINGLE_OPTIONS | contact.lead_source | Qualification & Sales | Facebook Ad, Instagram Ad, YouTube Ad, Google Search, Referral, Cold Outreach, Direct Website Visit, Email List, Other | 13 | 2025-07-15 |
| Lead Temperature | DxOApmNBMQETGP0YPSAz | contact | SINGLE_OPTIONS | contact.lead_temperature | Qualification & Sales | Hot, Warm, Cold | 12 | 2025-07-15 |
| Monthly Ad Spend | JY5W30y6KfS6k8WgtD19 | contact | SINGLE_OPTIONS | contact.monthly_ad_spend | Qualification & Sales | Nothing, Under $2K, $2K - $5K, $5k+ | 0 | 2026-08-21 |
| Monthly Lead Volume | Up26t7vFmkHUayKGsIWa | contact | SINGLE_OPTIONS | contact.monthly_lead_volume | Qualification & Sales | Under 20, 20-50, 50-150, 150+ | 0 | 2026-08-21 |
| Monthly Revenue Range | nMLbX3iDs04xEXTpQ0Pt | contact | SINGLE_OPTIONS | contact.monthly_revenue_range | Qualification & Sales | Below 10K MRR, 10K MRR - 15K MRR, 15K MRR - 25K MRR, 25K MRR - 50K MRR, 50K+ MRR | 13 | 2025-07-15 |
| Primary Growth Goal | bzvHE3QYwr6QB0RzUdYz | contact | SINGLE_OPTIONS | contact.primary_growth_goal | Qualification & Sales | Generate more qualified leads, Increase sales conversion, Improve client retention, Automate operations, Build scalable infrastructure, Launch new offer/program, Other | 1 | 2025-07-15 |
| Program Price | iJj3pvwS7UyKxghZsrB7 | contact | SINGLE_OPTIONS | contact.program_price | Qualification & Sales | Under $2K, $2K-$5K, $5K+ | 0 | 2026-08-21 |
| Timeframe to Start | hYey6A2vcj2asPGXdszH | contact | SINGLE_OPTIONS | contact.timeframe_to_start | Qualification & Sales | Immediately (This week), Within 14 days, Within 30 days, Just exploring | 10 | 2025-07-15 |
| What do you believe is your biggest constraint? | a4WRJrtEabC4WJk5YV71 | contact | SINGLE_OPTIONS | contact.biggest_challenge | Qualification & Sales | Inconsistent lead flow, Low show-up or close rates, Poor retention / client churn, Manual processes & no systems, Offer not converting, Revenue plateau, Overwhelmed / burnout, Other | 3 | 2025-07-15 |
| Link of a PDF of your resume | fSvvasLRaRZ7fwkDwSoP | contact | TEXT | contact.link_of_a_pdf_of_your_resume | Talent Acquisition |  | 0 | 2024-04-05 |
| Please Submit A Professional Face Photo Here! | mO7bHnKWaLupbbjJhbQ2 | contact | FILE_UPLOAD | contact.please_submit_a_professional_face_photo_here | Talent Acquisition |  | 0 | 2024-07-22 |
| Profile URL (Facebook Or LinkedIn) | lwfC5MGvfOKX11Z8ronY | contact | TEXT | contact.profile_url_facebook_or_linkedin | Talent Acquisition |  | 0 | 2024-04-05 |
| Role Applied For | 0wtoPKPTbitQ29N9xtyT | contact | SINGLE_OPTIONS | contact.role_applied_for | Talent Acquisition | Setter, Placement Setter, Closer, Executive Assitant, Client Success, Ops & Backend, Finance | 0 | 2025-05-03 |
| Select 2 Shifts You Would Be Available For ? | AMLRrffFGYDJ1r6cc6jE | contact | MULTIPLE_OPTIONS | contact.select_2_shifts_you_would_be_available_for_ | Talent Acquisition | 7AM - 11AM EST, 8AM - 12PM EST, 9AM - 1PM EST, 10AM - 2PM EST, 11AM - 3PM EST, 12PM - 4PM EST, 1PM - 5PM EST | 0 | 2024-07-21 |
| Select Your Time Availability | 7nxfC21PCUFByPM0Ykvk | contact | CHECKBOX | contact.select_your_time_availability | Talent Acquisition | 7AM - 11AM EST, 8AM - 12PM EST, 9AM - 1PM EST, 10AM -  2PM EST, 11AM - 3PM EST, 12PM - 4PM EST | 0 | 2024-07-21 |
| SS Folder | NWVM4JHynavDzgkFo7V7 | contact | TEXT | contact.ss_folder | Talent Acquisition |  | 0 | 2024-07-23 |

## Contacts

Total contacts: 410. DA: 92; Selestial: 311; Selestial with DA hold/suppression: 5; unclassified: 2. Full per-contact classification: `contacts-classification.csv` (local, contains PII).
