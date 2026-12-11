// The first line of a firm alert: only the accident type from our own list and the state, nothing the person typed.
// One place, so the sample path (ladder) and the database path (sweep) say the same thing. A hero-form lead may have no
// accident type yet (step 2 can still add it), and then the line says so instead of a made-up type.
import { PRACTICES } from "../practices";

export function alertHead(practice: string, state: string): string {
  const where = /^[A-Z]{2}$/.test(state) ? state : "your area";
  const type = PRACTICES.find((p) => p.slug === practice)?.name;
  return type ? `New ${type} lead in ${where}` : `New lead in ${where} (accident type not given yet)`;
}
