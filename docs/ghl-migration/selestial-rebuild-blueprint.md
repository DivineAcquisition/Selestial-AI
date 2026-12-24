# Selestial — HighLevel rebuild blueprint

Source: Divine Acquisition HighLevel sub-account `DivineAcquisition` (`pNbNaLXpftikGN2jOFKG`), read-only export taken Dec 22, 2026 (ET).  
Purpose: give the rebuilding agent everything needed to reconstruct the Selestial setup in a **new** HighLevel sub-account before the Selestial objects are removed from the Divine Acquisition sub-account.

> **Privacy:** this blueprint contains system configuration only — no lead names, emails or phone numbers. The lead database export (`selestial-leads.csv` / `selestial-leads.json`, includes PII) is stored only on the agent box at `/workspace/divine-acquisition/ghl-pre-cleanup-snapshot/` because the `DivineAcquisition/Selestial-AI` repository is **public**.

> **Limitation:** HighLevel's workflow API is not enabled for this sub-account (403 `WORKFLOW_API_NOT_ENABLED_FOR_LOCATION`), and folder membership is not returned by the workflow list. Workflow **triggers, actions, filters and message copy could not be exported**. Before deletion, open each workflow below in the GHL UI and export/screenshot it (or use *Save as template / share workflow*), or enable the Workflow API in Labs and re-run a definition export.

## 1. Inventory summary (Selestial)

| Item | Count |
|---|---|
| Workflows | 6 |
| Calendars | 1 |
| Pipelines | 1 |
| Opportunities | 3 |
| Tags | 17 |
| Custom fields | 36 |
| Custom values | 0 |
| Contacts (Selestial) | 311 |
| Contacts (Selestial + DA hold/suppression tag) | 5 |

## 2. Selestial workflows

| Name | ID | Status | Version | Created | Updated | Category |
|---|---|---|---|---|---|---|
| 1. "Lead" Qualified + CAPI (Selestial) | 6195570c-a1c4-46b9-86e8-f081688abbff | draft | 2 | 2026-12-02 | 2026-12-02 | Selestial |
| 2. "Schedule" Qualified + CAPI (Selestial) | ea50137d-7fac-4f9f-b7fc-c88e3502982e | draft | 1 | 2026-12-02 | 2026-12-02 | Selestial |
| Selestial – SMS Likely | 371bbe43-9620-44ea-8926-14768ed367be | published | 11 | 2026-12-12 | 2026-12-12 | Selestial |
| Selestial – SMS Strong | 117908d5-b2a7-4b96-9b4e-e32b322cc774 | published | 8 | 2026-12-12 | 2026-12-12 | Selestial |
| Selestial – SMS Unknown | 5f093357-54ba-482d-97c1-2b52229a2b93 | published | 8 | 2026-12-12 | 2026-12-12 | Selestial |
| [SEL™] - Booked Audit / Insight Call | 618c9131-0220-4e83-a38d-8cdecc3c3b96 | draft | 2 | 2026-02-15 | 2026-08-27 | Selestial |

Inferred purpose from names/tags (definitions not readable):

- `Selestial – SMS Likely` / `Selestial – SMS Strong` / `Selestial – SMS Unknown` (published Dec 12, 2026): SMS outreach split by SMS-eligibility score; correspond to tags `sel-sms-likely` (45 contacts), `sel-sms-strong` (10), `sel-sms-unknown` (247), plus `sel-sms-pilot` (20).
- `1. "Lead" Qualified + CAPI (Selestial)` / `2. "Schedule" Qualified + CAPI (Selestial)` (drafts, Dec 2, 2026): Meta Conversions API copies of the legacy `1. "Lead" Qualified + CAPI` / `2. "Schedule" Qualified + CAPI` workflows.
- `[SEL™] - Booked Audit / Insight Call` (draft, Feb 15, 2026): booking follow-up for Selestial audit/insight calls.
- Unnamed workflows that may be Selestial (created Dec 1 and Dec 6, 2026, both published): `New Workflow : 1796149892916`, `New Workflow : 1796587014049`; plus draft `New Workflow : 1788420301523` (Sep 3, 2026). Open these in the UI to classify.

## 3. Selestial calendar

- **Selestial Early Access & Assessment** (`HKdn400WQeg3Kxa7oSfW`), type `personal`, 30 mins, widget slug `selestial-early-access`, active=True, appointments 2024–2027: 0.
  - Description: See how Selestial could support your cleaning business.
  - Booking URL: `https://api.leadconnectorhq.com/widget/booking/selestial-early-access`

## 4. Selestial pipeline

**Selestial — User Acquisition** (`Xbhz0YE1nv4IZt90YkcR`) — 3 opportunities

Stages in order: 1. New Inquiry → 2. Booking Incomplete → 3. Call Booked → 4. Call Rescheduled → 5. Call Cancelled → 6. No-Show — Rebook → 7. Call Completed — Decision Pending → 8. Follow-Up Scheduled → 9. Checkout Sent → 10. Customer — Paid → 11. Nurture — Later → 12. Closed Lost

Opportunities (contact names kept out; see local leads file for mapping):

| Opportunity ID | Stage | Status | Source | Value | Created | Contact ID |
|---|---|---|---|---|---|---|
| 7kmYmVxsnPYkoqZG5VbW | 2. Booking Incomplete | open |  | 0 | 2026-12-14 | ZEDRW9BEf3llzVlXVJzd |
| WKHbQjPeW21JLfFGGLWH | 1. New Inquiry | open | meta | 0 | 2026-12-06 | N4FucDpqlGXBKslPR7su |
| MMyKyoIbH6XyJ6PrdYEC | 1. New Inquiry | open | meta | 0 | 2026-12-05 | WukCc2jvuesYAjpOCfkI |

## 5. Selestial tags

| Tag | ID | Contacts |
|---|---|---|
| sel-confirmed-owner | BaUorKfiooomV0xT3G0q | 3 |
| sel-email-bounced | XNya3sgA0mrIEkx7cuwx | 21 |
| sel-email-followup | lIAmFnQcArF05WijKUcr | 16 |
| sel-email-only | UkXomMcRTgBggN9NkrqG | 2 |
| sel-email1-sent | H3d3P937eWvcgZOc0kTi | 84 |
| sel-exclude | zDUxqrqJpwI8eZPILz22 | 22 |
| sel-hi-there | TKulw1aHc5QohpJMBOiA | 6 |
| sel-import-dec2026 | yVxJOeij0hRt2HYLqLVN | 180 |
| sel-recruiter-video-sent | 49pjbfSOSEplTK8fUTSz | 290 |
| sel-released | 5L1RHYiQ2qReLW7hS1av | 90 |
| sel-sms-likely | 40ltVBXDcs322LqwaQ4A | 45 |
| sel-sms-pilot | MC1w3x5I5uLHjK02UNTE | 20 |
| sel-sms-strong | tqbqZuoZ3QjUq8fmqTzq | 10 |
| sel-sms-unknown | ZU4iAUMkt632k9SLA0jL | 247 |
| sel-unknown-send | eoiV5oa3uK766Ty3Hn8D | 36 |
| selestial early access | 4IyuesjaGupXGsbOVyUT | 0 |
| selestial-acquisition | KIzBjnzG4rvbxO8hrTkd | 3 |

Legacy/DA tags also present on Selestial contacts (carry over if the history matters): `source - paid facebook ads` (117), `lead - old` (117), `lead - unresponsive` (6), `da:outreach-hold` (3), `da:suppressed` (2), `active` (2), `client` (2), `agp - booked` (1)

## 6. Selestial custom fields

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

## 7. Selestial lead database summary

- Selestial contacts: **311**, plus **5** Selestial contacts that also carry DA hold/suppression tags (`da:outreach-hold` / `da:suppressed`) = **316** total to migrate.
- Missing email: 4; missing phone: 2; DND enabled: 0.
- By source: Selestial import Dec 2026 (180), (none) (126), Facebook Ads (4), Selestial acquisition (3), Facebook Ad (2), AI Operations Audit (1)
- By created date: 2024-12-19 (1), 2025-07-24 (1), 2025-09-02 (1), 2025-10-01 (1), 2025-10-10 (1), 2026-05-16 (1), 2026-05-17 (1), 2026-05-19 (1), 2026-05-25 (1), 2026-05-28 (1), 2026-10-19 (2), 2026-11-25 (2), 2026-11-26 (1), 2026-12-05 (2), 2026-12-06 (1), 2026-12-08 (117), 2026-12-12 (180), 2026-12-14 (1)
- Tag counts on Selestial contacts: `sel-recruiter-video-sent` 290, `sel-sms-unknown` 247, `sel-import-dec2026` 180, `source - paid facebook ads` 117, `lead - old` 117, `sel-released` 90, `sel-email1-sent` 84, `sel-sms-likely` 45, `sel-unknown-send` 36, `sel-exclude` 22, `sel-email-bounced` 21, `sel-sms-pilot` 20, `sel-email-followup` 16, `sel-sms-strong` 10, `sel-hi-there` 6, `lead - unresponsive` 6, `selestial-acquisition` 3, `sel-confirmed-owner` 3, `da:outreach-hold` 3, `da:suppressed` 2, `sel-email-only` 2, `active` 2, `client` 2, `agp - booked` 1
- Custom fields populated on Selestial contacts: Ad Lead Source (117), Lead Source (13), Monthly Revenue Range	 (13), Lead Temperature (12), Business Type (10), Timeframe to Start (10), UTM Campaign (7), Sales Rep (7), Ad Campaign (7), DA Outreach Hold (5), DA Lifecycle Stage (5), Main Offer (5), Where did here about us from ? (5), Engagement Score (3), Business Niche (3), Source Trust Tier (3), Stated Pain (3), Qualification Result (3), No-Show Count (3), What do you believe is your biggest constraint? (3), Currency (3), Payment Details (3), Program / Offer (3), Deal Size(In $ USD) (3), Payment Method (3), Money Upfront (3), Sign Up Date (3), UTM Content (2), UTM Source (2), UTM Medium (2), UTM Term (2), fbclid (2), What takes the most time away from running and growing your cleaning business? (2), How many cleaners are currently working with you? (2), I hereby agree with Selestial TOS & Privacy Policy (2), How are you managing your cleaning business today? (2), Onboarding Status	 (2), Client CRM System (2), CSM Assigned (2), Top 3 Goals (90 - 180 Days) (2), Select Your Time Zone? (2), Selestial: Last synchronized (1), Client Start Date (1), Primary Growth Goal (1), Budget Range (1), Client Satisfaction Score (1), Churn Risk Score (1), Engagement Level (1), Milestone Status (1), Upsell Readiness (1)
- Notes, tasks and conversation history per contact were **not** exported (per-contact endpoints); export them from the GHL UI or via API before deletion if needed.

## 8. Suggested rebuild order

1. Create custom fields (section 6) → 2. tags (section 5) → 3. pipeline + stages (section 4) → 4. calendar (section 3) → 5. import leads with tags/custom fields from the local `selestial-leads.csv` → 6. recreate opportunities → 7. rebuild workflows from UI exports (section 2) → 8. verify counts against section 7.

## 9. Related legacy (pre-GTM Divine Acquisition) systems

Legacy DA systems (AGP/SGP funnels, rev-share, retention, talent) are documented separately in `pre-gtm-systems-snapshot.md` in this folder.
