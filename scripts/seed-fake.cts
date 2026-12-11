// Insert OBVIOUSLY FAKE sample leads into the dev database (555 numbers, example.test emails).
// Skips if any lead already exists. The database is named as for scripts/dev.mjs, never taken from a .env by itself:
//   FFC_DEV_DATABASE_URL=… npx tsx scripts/seed-fake.cts      or: npx tsx scripts/seed-fake.cts --db=qa
// (scripts/db-guard.mjs refuses a production host.)
import { join } from "node:path";
import { count } from "drizzle-orm";
import { db } from "../src/db";
import { leads } from "../src/db/schema";

async function main() {
const root = join(__dirname, "..");
const { chooseDatabase } = await import("./db-guard.mjs" as string);
const target = chooseDatabase({ argv: process.argv.slice(2), env: process.env, root, files: [join(root, "../../../.env"), join(root, "../.env")] });
if (target.error || !target.url) { console.error(target.error ?? "no database named: set FFC_DEV_DATABASE_URL or use --db=qa"); process.exit(1); }
process.env.FFC_LEADS_DATABASE_URL = target.url; // db() reads it on first use, below
const [{ n }] = await db().select({ n: count() }).from(leads);
if (n > 0) { console.log(`leads table has ${n} rows; not seeding.`); process.exit(0); }

const consentText = "FAKE SAMPLE: I agree to be contacted by FaultFreeClaims. Not a law firm.";
const base = { consentGiven: true, consentText, consentSourceUrl: "https://example.test/get-started", sourceUrl: "https://example.test/get-started" };
const rows = [
  { name: "FAKE Test One", phone: "(555) 010-0101", email: "one@example.test", accidentType: "Car Accidents", sourcePractice: "car-accidents", state: "FL", city: "miami", language: "en", description: "FAKE: rear-ended at a red light." },
  { name: "FAKE Prueba Dos", phone: "(555) 010-0102", email: "dos@example.test", accidentType: "Truck Accidents", sourcePractice: "truck-accidents", state: "MS", city: "jackson", language: "es", description: "FAKE: choque en la autopista." },
  { name: "FAKE Test Three", phone: "(555) 010-0103", accidentType: "Motorcycle Accidents", sourcePractice: "motorcycle-accidents", state: "GA", city: "atlanta", language: "en", status: "contacted" as const },
  { name: "FAKE Test Four", phone: "(555) 010-0104", accidentType: "Slip & Fall", sourcePractice: "slip-and-fall", state: "FL", city: "tampa", language: "en", status: "qualified" as const },
];
const now = new Date();
await db().insert(leads).values(rows.map((r) => ({ ...base, consentAt: now, ...r })));
console.log(`seeded ${rows.length} fake leads`);
process.exit(0);
}
main().catch((e) => { console.error(e instanceof Error ? e.message : e); process.exit(1); });
