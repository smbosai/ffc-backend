// FAKE intake payloads for the "Send test lead" button (sample mode only). Each one shows a different routing result.
const day = (ago: number) => new Date(Date.now() - ago * 86_400_000).toISOString().slice(0, 10);
const SCENARIOS = [
  { state: "FL", type: "Car Accidents", fault: "no", represented: "no" }, // assigned
  { state: "GA", type: "Slip & Fall", fault: "partly", represented: "no" }, // assigned
  { state: "FL", type: "Car Accidents", fault: "no", represented: "yes" }, // has a lawyer
  { state: "NC", type: "Motorcycle Accidents", fault: "partly", represented: "no" }, // contributory fault -> review
  { state: "LA", type: "Car Accidents", fault: "no", represented: "no" }, // the only LA firm is paused
  { state: "TN", type: "Workplace Injuries", fault: "no", represented: "no" }, // assigned
];
export function sampleLead(n: number) {
  const s = SCENARIOS[n % SCENARIOS.length];
  return {
    name: `FAKE Test Lead ${n + 1}`, phone: `(555) 010-01${String(30 + (n % 40))}`, accidentType: s.type, date: day(12), injured: "yes", treatment: "yes",
    fault: s.fault, represented: s.represented, consent: true, consentVersion: "2026-12-v1", lang: "en",
    source: { url: "https://faultfreeclaims.com/get-started", state: s.state, city: "", practice: "", lang: "en" },
  };
}
