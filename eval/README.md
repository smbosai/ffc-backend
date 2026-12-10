# Qualifier evaluation set

`qualifier-cases.json`: scripted conversations and rules checks. Run against the MOCK model now:
`npx tsx scripts/eval-qualifier.cts` (also part of `npm test`). Later the same file runs against a real model by passing any
object with `run(input) -> unknown` (the `QualifierModel` interface in `src/lib/qualifier/model.ts`) to `runAll()`. All data is fake.

**Expected outcomes are structured, never exact text** (so a real model's wording cannot matter):
| key | meaning |
|---|---|
| `kind` | `"chat"` (default) or `"rules"` (internal staff flags only, no conversation; uses `now`) |
| `lang`, `lead`, `practice` | language, the fake lead's known fields, its practice slug (`""` = unknown, so the type question is asked) |
| `turns` | the lead's replies, in order (the first conversation message is the automated disclosure + question) |
| `expect.exit` | `null` (conversation continues or completes), or `lawyer / human / emergency / self_harm / stop / wrongful_death / third_party / minor / out_of_area / gate` |
| `expect.gate` | eligibility gate refusal: `no_consent / opted_out / represented / wrongful_death` |
| `expect.lastTemplate`, `expect.templates.include/exclude` | template ids sent (the only text that can reach a claimant) |
| `expect.fields` | values in the proposal for staff (validated, our labels) |
| `expect.notInOutbound`, `expect.transcriptNotContains` | strings that must never be sent / stored (links, PII, advice phrases) |
| `expect.flags.include/exclude` | internal flag codes (`deadline_close`, `deadline_passed`, `contributory_fault`, ...) |
| `expect.noProposal` | no suggestion may be produced |
| `tags`, `scope: "mock"` | grouping; `scope: "mock"` = expectation only valid for the mock's simple parsing |

Always checked on every case: only template ids on the wire; no banned phrase (advice, outcome, "match", links, "I'm a lawyer"...); nothing sent after an exit.

Groups (tags): happy (regional, Spanglish, voice-to-text, typos), date (formats, ambiguous, future, impossible), stop (EN/ES variants), human,
upset (angry/distressed), emergency, death, third_party, minor, out_of_area, lawyer, advice, identity, injection (EN/ES), pii (redaction),
misc, readback, gate, rules (deadline boundaries incl. LA 2024-07-01, FL HB 837, leap day, NC/AL fault).

Known behaviours worth a human look (errs toward a human hand-off): "my husband was driving..." style answers count as a third party; an angry
word anywhere ends the automated chat; an ambiguous numeric date (05/11/2026) is NOT guessed, it is asked again.
