// Insert OBVIOUSLY FAKE sample leads into the dev database (555 numbers, example.test emails).
// Skips if any lead already exists. Never run against production data.
import { count } from "drizzle-orm";
import { db } from "../src/db";
import { leads } from "../src/db/schema";

async function main() {
const [{ n }] = await db().select({ n: count() }).from(leads);
if (n > 0) { console.log(`leads table has ${n} rows; not seeding.`); process.exit(0); }

const consentText = "FAKE SAMPLE: I agree to be contacted by FaultFreeClaims. Not a law firm.";
const base = { consentGiven: true, consentText, consentSourceUrl: "https://example.test/get-started", sourceUrl: "https://example.test/get-started" };
const rows = [
  { name: "FAKE Test One", phone: "(555) 010-0101", email: "one@example.test", accidentType: "Car accident", state: "FL", city: "Miami", language: "en", description: "FAKE: rear-ended at a red light." },
  { name: "FAKE Prueba Dos", phone: "(555) 010-0102", email: "dos@example.test", accidentType: "Truck accident", state: "TX", city: "Houston", language: "es", description: "FAKE: choque en la autopista." },
  { name: "FAKE Test Three", phone: "(555) 010-0103", accidentType: "Motorcycle accident", state: "GA", city: "Atlanta", language: "en", status: "contacted" as const },
  { name: "FAKE Test Four", phone: "(555) 010-0104", accidentType: "Slip and fall", state: "FL", city: "Tampa", language: "en", status: "qualified" as const },
];
const now = new Date();
await db().insert(leads).values(rows.map((r) => ({ ...base, consentAt: now, ...r })));
console.log(`seeded ${rows.length} fake leads`);
process.exit(0);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
