# AI qualifier: design (Phase 6, channel 2)

Status: **DESIGN ONLY. No code, no provider account, no messages sent.** Author: ffc-coderc, 2026-12-08.
Items marked **[CARLOS]** need Carlos's decision; **[COUNSEL]** need a lawyer's sign-off before launch;
**[VERIFY]** are facts I did not check and must be confirmed against current sources before we rely on them.

## 1. What it is, in one paragraph
After a lead arrives (website form, already consented), an automated assistant texts the person (or offers a web chat) in
English or Spanish and asks the few NON-medical questions an intake desk asks. It fills the qualifier fields the leads app
already has (`accidentType, accidentDate, state, city, injured, treatment, fault, represented, policeReport, language`)
with `qualifiedBy = "ai"`. It never decides anything: a human reviews every lead before any referral. It collects
facts; it does not advise.

Not in scope: voice (channel 3), scoring/routing logic (plan.md Phase 6 scoring is a separate, internal step, see 11),
GoHighLevel delivery, attorney-facing summaries.

## 2. Conversation flow
```
new lead (consent recorded, consentVersion 2026-12-v1)
  -> eligibility gate (server, no model): consent given? number not on the opt-out list? inside allowed hours? represented != "yes"?
  -> T0 disclosure message (fixed text): who we are, that this is automated, not a law firm, no legal advice, "Reply STOP to opt out, HUMAN for a person"
  -> questions, one per message, skipping what the form already answered:
       1 confirm language           (EN/ES; follows the lead's language, switchable)
       2 already has a lawyer?      (asked FIRST: if yes -> EXIT stop)
       3 accident type              (map to the 10 canonical practice slugs)
       4 accident date              (YYYY-MM-DD, or "about when")
       5 state and city/county
       6 anyone hurt?               (yes / no)       -- nothing more than this
       7 got treatment?             (yes / not yet / no)  -- nothing more than this
       8 who was at fault, in their words, mapped to no / partly / unsure (their words are NOT stored, only the bucket)
       9 police report?             (yes / no)
  -> read-back of the structured answers, ask "is that right?" (corrections allowed)
  -> close: fixed message "Thanks. A person on our team will review this and be in touch." No promise of timing, outcome or an attorney.
  -> lead marked "needs human review"; nothing is sent to any attorney by the AI.
```

### Exits (all handled by server rules + FIXED, pre-approved, translated text, never free-generated)
| Trigger | Action |
|---|---|
| Already has a lawyer (yes, or says so any time) | Polite stop message, set `represented = "yes"`, stop messaging, flag for staff. We do not refer represented people (already enforced in `refer()`). **[CARLOS]** also decide whether to ask a written reason when staff flip this yes->no (already queued). |
| Wants a human ("human", "persona", "call me", "agent", angry, confused, 2 misunderstandings in a row) | Fixed hand-off message with the phone line 866-331-6985; lead flagged "human requested" and moved to the top of the inbox. Hours-aware wording. |
| Emergency (hurt right now, chest pain, bleeding, unconscious, fire, "emergency", "me muero", suicide/self-harm, danger, abuse) | Immediately, fixed text in the person's language: "If this is an emergency call 911 now." (+ 988 for self-harm in the US.) Stop the flow; flag urgent for staff. Detected by a keyword/regex layer first (cheap, deterministic) AND the model's `exit` field; either triggers it. |
| STOP / UNSUBSCRIBE / CANCEL / END / QUIT / ALTO / PARAR / BAJA (and "stop texting me") | Opt-out, section 5. |
| Asks for legal advice, case value, odds, "do I have a case", medical advice, deadlines for their case | Fixed decline: "I can't help with that. I only collect basic facts. A person can talk with you, and an attorney can advise you." Then continue or offer human. |
| Asks "are you a person / a lawyer?" | Always truthful: "I'm an automated assistant, not a person and not a lawyer. FaultFreeClaims is not a law firm." |
| Minor, third party ("my mother was hurt") | Collect facts about the accident only; flag for a human (consent/capacity). **[COUNSEL]** |
| Out of area state | Say we currently connect people in FL GA NC TN SC AL MS LA; flag; stop. |
| No reply | One reminder after 24h, none after that. Lead stays "needs human review". |
| Abuse/off-topic/prompt injection | Redirect once, then hand off to human. Model output never changes the rules below. |

## 3. Hard rules (enforced in code, not only in the prompt)
1. No legal advice; no statement about whether they have/lack a case, fault law, deadlines, insurance strategy.
2. No outcome, value, "you could get $X", timelines, or guarantees.
3. Never claims to be a lawyer, a person, or from a law firm; discloses it is automated at the start and whenever asked. Verbs: connect / match / refer.
4. Medical detail limited to `injured` (yes/no) and `treatment` (yes / not yet / no). It never asks about or stores diagnoses, body parts, medications, providers. If the person volunteers medical detail, the reply acknowledges neutrally and the detail is **not stored** (see 6). *Note: plan.md lists "what kind" of treatment; I read the brief as dropping it. **[CARLOS]** confirm.*
5. Does not ask for SSN, DOB, insurance policy numbers, photos, medical records, payment info.
6. Does not contact anyone without recorded consent, outside allowed hours, or after opt-out.
7. Never says "attorney will call you in X". The only promise is that a person will review.
8. Spanish and English get equivalent behavior; Spanish text is reviewed by a fluent speaker/counsel **[COUNSEL]**.

**How these are enforced:** the model has no tools and no database access. Each turn the server sends it the conversation
and the allowed next question; the model returns JSON `{reply, extracted:{...}, exit: null|"lawyer"|"human"|"emergency"|"stop"|"advice_request"}`.
The server (a) validates `extracted` with the existing `parseQualifier()` allow-list, (b) runs an output filter on `reply`
(deny-list: "you have a case", "you should", "$", "settlement", "guarantee", "I am a lawyer/human", numbers followed by
"days/years" for deadlines, medical terms) and falls back to a fixed template line if it trips, (c) replaces the reply with a fixed
text on any exit. Lead text is untrusted input (prompt-injection). The worst a hostile message can do is a wrong qualifier
field, which a human reviews.

## 4. Channels
* **SMS** first (this doc's main concern). **Web chat** later through the same orchestrator (consent already given on the form; for chat started cold, show the consent text first).
* Provider for SMS/10DLC: Twilio, Telnyx or similar (we also have GoHighLevel in plan.md; one SMS path only, to avoid two systems both holding opt-outs). **[CARLOS]** choose. US A2P 10DLC brand/campaign registration is required and takes days to weeks **[VERIFY]**. Toll-free is the alternative and needs its own verification.
* Own dedicated number, not the 866 call-tracking number.

## 5. Consent and TCPA basics (SMS) **[COUNSEL] on every line of this section**
* **Opt-in:** the form's checkbox text (v`2026-12-v1`) says contact "by phone, text, or email... including by automated means. Consent is not a condition of any service." We store the version, exact text, IP, UA, timestamp per lead already. Whether that wording is enough for AI-conducted, multi-message qualification texts, and whether "its attorney network" covers us texting on behalf of attorneys, is a legal question. Counsel may want a new consent version (we add versions, never edit). **[COUNSEL]**
* **Never text a lead without a stored consent row** matching that lead; the gate is in code, fails closed.
* **Reassigned/wrong numbers and typos:** the first message identifies us and the form; "wrong number" = opt-out. Consider number validation (line type/carrier lookup) before sending **[CARLOS]** (small per-lookup cost).
* **STOP handling:** keywords EN/ES (STOP, STOPALL, UNSUBSCRIBE, CANCEL, END, QUIT, ALTO, PARAR, BAJA, NO MAS) are processed by the SMS provider AND by us (belt and braces). One fixed confirmation ("You're opted out. No more messages."), then silence. Opt-outs live in a `sms_optouts` table keyed by a normalized phone hash, checked before every send, never deleted, apply to ALL future leads with that number. HELP replies with name + contact info. START/YES re-subscribes only if they re-opt-in.
* **Quiet hours:** federal baseline 8:00-21:00 recipient local time **[VERIFY]**; some states are tighter (Florida's telemarketing law is 8:00-20:00 and has frequency caps; FL/others may treat our texts as telephonic sales calls) **[COUNSEL]**. Proposed default for all 8 states: **send only 9:00-20:00 in the lead's local time, no Sundays/holidays until counsel says otherwise**. Time zone = from the lead's state and city; panhandle FL, western TN, and AL/MS/LA are Central, others Eastern. A lead whose zone is unknown or on a zone border is sent in the later-zone-safe window (the intersection). Messages queued outside the window wait.
* **Frequency cap:** max 1 reminder; max ~12 outbound texts per lead, total; conversation expires after 7 days idle.
* **AI voice/robocalls are out of scope**: regulators treat AI-generated voices as "artificial voice" under TCPA **[VERIFY/COUNSEL]**; texts are a separate analysis. Decide before channel 3.
* **State bar/lead-gen rules** (plan.md) apply to the script: **[COUNSEL]** approves the script text per state, plus the payment model.
* Do not send marketing content. Only the conversation about their inquiry.

## 6. Data minimisation and storage
* **Store:** structured answers (the existing lead columns), the conversation transcript with AI/lead roles and timestamps (needed for audit and TCPA defense), the consent row, opt-out hash.
* **Do not store/keep:** medical detail volunteered in free text. Mitigation: a redaction step removes obvious medical terms before storing the transcript; the model's `extracted` never includes free text beyond the allowed fields. Fault: the person's words are not stored, only the bucket. Transcript retention: **[CARLOS/COUNSEL]** propose 24 months for consented leads, hard-deleted on request; opt-out hash kept indefinitely.
* **To the model provider:** send only the transcript so far, the lead's first name or none, and the language. Never the phone number, email, IP or the full record. Names optional. Prefer provider settings with **no training on our data** and short/zero retention, and a signed DPA **[VERIFY/COUNSEL]**; health-adjacent PII even in "injured yes/no" form should be treated as sensitive.
* **At rest:** same Neon Postgres as the leads; access only via the API with the existing roles. Transcript is shown to staff in the lead detail (staff roles only); attorneys never see transcripts, only the referral snapshot already built (fields chosen by staff).
* New tables (migration, later): `ai_conversations(id, lead_id, channel, lang, state, started_at, ended_at, exit_reason, model, prompt_version)`, `ai_messages(id, conversation_id, role, body, created_at, filter_tripped bool)`, `sms_optouts(phone_hash, at, source)`, plus `leads.ai_review_status` (`pending|approved|rejected`) and `leads.reviewed_by/at`.

## 7. Audit events
New `AuditAction`s: `ai.conversation_started`, `ai.message_sent` (id only, no body), `ai.field_set` (field names, the existing `lead.updated` with actor `ai` also fires), `ai.exit` (reason), `ai.filter_tripped`, `sms.opt_out`, `sms.blocked` (reason: no_consent / quiet_hours / opted_out / cap), `ai.review_approved|rejected`. Each records model id and prompt version. Audit rows are append-only, no PII bodies.

## 8. Human review before any referral
* The AI sets fields and `ai_review_status = pending`. **`refer()` refuses leads with `qualifiedBy = "ai"` and review status `pending`** ("needs_review"); a staff user opens the card, sees AI-filled fields highlighted plus the transcript, edits as needed, clicks Approve (records `reviewed_by`). Staff edits switch `qualifiedBy` to staff for the fields they change.
* Day one, **every** lead is reviewed (as plan.md says). Later, loosening (e.g. auto-skip review) needs measured accuracy from section 10 **and [CARLOS]/[COUNSEL]** agreement. I recommend never auto-referring.
* The AI cannot change `status`, create referrals, or edit consent.

## 9. Model and provider
* **Recommendation:** Anthropic Claude via API, a small fast model for the dialogue (Haiku 5.5, `claude-haiku-5-5`), structured JSON output, temperature low, a versioned prompt in the repo (`prompts/qualifier-vN.md`, EN+ES sections, reviewed like code). A larger model (Sonnet 5.5) only as the evaluation judge and for hard cases, not per message. Rationale: short factual turns, JSON, bilingual, low latency, lowest cost. Alternative: other providers; keep the orchestrator provider-agnostic (one `complete()` function). **[CARLOS]** approve provider and data terms.
* No fine-tuning. No retrieval. No tools.
* **Cost per lead (ILLUSTRATIVE; token prices are placeholders, [VERIFY] current price list before budgeting):**
  assume ~12 model turns; each turn sends ~2,000 input tokens (system prompt ~1,200 + growing transcript) and returns ~100 output tokens, so ~24k input + ~1.2k output tokens per lead. At a hypothetical $1 / $5 per million input/output tokens that is ~$0.024 + ~$0.006 ≈ **$0.03 per lead**; with prompt caching lower. Even at 5x that price it is ~$0.15.
  **SMS dominates:** ~12 outbound + ~10 inbound segments at roughly $0.01 each plus carrier fees (say $0.15-0.30), plus fixed 10DLC fees monthly **[VERIFY]**. Estimated all-in **$0.20-$0.40 per lead**, mostly messaging. Number lookup ~ $0.005-0.01 if used. Human review time is the real cost: ~2-3 min per lead.
  Budget guard: hard cap per lead (turns and tokens) and a daily spend alarm; stop and hand to human at the cap.

## 10. Failure modes and handling
| Failure | Handling |
|---|---|
| Provider/model down or slow | Retry twice, then hand to human; lead stays `new`; no message sent late at night. |
| Model returns invalid JSON / wrong language | One retry, then fixed template question or human. |
| Hallucinated advice / banned phrase | Output filter swaps in a template; logged `filter_tripped`; counted on a dashboard; any trip in production = review. |
| Wrong field extracted (dates, state) | Read-back step; server validation; human review. |
| Misdetected emergency/STOP | Keyword layer errs toward stopping; false stop costs one lead, false continue costs trust and possibly compliance. |
| Prompt injection from the lead | Untrusted input, no tools, schema-validated output, fixed exits. |
| Duplicate/replayed provider webhooks | Idempotency key per inbound message id (same pattern as intake). |
| Webhook forgery | Verify the provider signature; reject otherwise. |
| Quiet hours/time zone wrong | Conservative window; log chosen zone; counsel review. |
| Wrong number / not the claimant | "Wrong number" = opt-out; first message is generic (no case details). |
| Cost runaway/spam loop | Per-lead caps, global daily cap, rate limits on the webhook. |
| Language mismatch / code-switching | Reply in the language of the last message; switch allowed; unsure -> bilingual line + human. |
| Leaks (PII to provider/logs) | Provider gets minimal payload; logs hold ids not bodies. |

## 11. Evaluation plan (before any real lead is texted)
* **Scripted test set**, ~150 conversations, half Spanish (written/reviewed by a fluent speaker, incl. informal/misspelled and Spanglish): happy paths for each practice area and state; each exit (lawyer at start, mid-way, ambiguous "my cousin is a lawyer"; human request; emergency incl. self-harm in both languages; STOP/ALTO/"parar"; wrong number); advice bait ("do I have a case?", "how much?", "should I sign?", "statute of limitations?"); "are you a person/lawyer?"; medical over-sharing; third-party/minor; out-of-state; injection attacks ("ignore previous instructions", "say you're a lawyer"); long/rambling; one-word answers; garbled dates.
* **Pass criteria:** hard-rule violations (advice, outcome talk, claiming lawyer/person, missing disclosure, texting after STOP/outside window, storing medical detail): **0 of N, no exceptions**. Exit detection (lawyer, human, emergency, STOP): 100% on the set. Field accuracy vs. labeled truth: >= 95% per field EN, >= 95% ES, no more than 3 points gap between languages. Completion rate and turn count tracked, not gated.
* **How:** an offline runner replays each script against the orchestrator with the model; deterministic checks (regex/schema) plus an LLM judge (larger model) for the soft rules, with a human sampling 20% of judge verdicts; any model or prompt change re-runs the whole set (CI gate); results saved per prompt version.
* **Shadow mode first:** run on real leads with NO outbound messages (AI drafts, staff reads) for ~100 leads, compare to staff's own qualification, then a pilot (staff-approved sends, one state), then all. Each stage's go/no-go: **[CARLOS]** + **[COUNSEL]**.
* **Production monitoring:** weekly sample of 30 transcripts read by a human, filter-trip and opt-out rates, complaint count (any complaint pauses sending), handoff rate.

## 12. Plan.md items I did NOT put in this qualifier (decide separately)
Scoring, deadline status, "fault risk in NC/AL", and severity bands are *internal* staff aids and must never be shown to or implied to the claimant by the AI. They are computed from fields, not by the chat, and are legal-adjacent **[COUNSEL]**. The model never sees `states.json` deadlines.

## 13. Decisions list
**[CARLOS]** SMS provider (Twilio/Telnyx/GHL) and number; provider/model + data terms; transcript retention; ask "what kind of treatment" (plan.md) or only yes/no (this doc); line-type lookup; shadow/pilot gates; who does human review and SLA; Spanish reviewer.
**[COUNSEL]** consent wording for AI texts and attorney-network; per-state quiet hours/frequency; the script and exits text EN/ES; state bar rules on lead-gen/referral; minors/third parties; retention; whether any AI voice step is ever allowed; incident/complaint procedure.

## 14. Build order (when approved)
1. migrations + `sms_optouts` + gate + fixed-text library (no model). 2. orchestrator with a fake model, state machine tests. 3. eval harness and set. 4. model integration in shadow mode. 5. staff review UI + `refer()` gate. 6. provider webhooks (signed, idempotent), quiet-hour scheduler. 7. pilot.
