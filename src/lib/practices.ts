// Canonical practice areas, copied from accident-lead-gen/web/src/data/practice-areas.json (2026-12-08).
// One list for filters, intake normalisation, attorney coverage and the UI. If the website list changes, update here.
export const PRACTICES = [
  { slug: "car-accidents", name: "Car Accidents", es: "Accidentes de Auto" },
  { slug: "truck-accidents", name: "Truck Accidents", es: "Accidentes de Camión" },
  { slug: "motorcycle-accidents", name: "Motorcycle Accidents", es: "Accidentes de Motocicleta" },
  { slug: "rideshare-accidents", name: "Rideshare (Uber & Lyft) Accidents", es: "Accidentes de Uber y Lyft" },
  { slug: "pedestrian-accidents", name: "Pedestrian Accidents", es: "Accidentes de Peatones" },
  { slug: "slip-and-fall", name: "Slip & Fall", es: "Resbalones y Caídas" },
  { slug: "workplace-injuries", name: "Workplace Injuries", es: "Lesiones en el Trabajo" },
  { slug: "construction-accidents", name: "Construction Accidents", es: "Accidentes de Construcción" },
  { slug: "dog-bites", name: "Dog Bites & Animal Attacks", es: "Mordeduras de Perro" },
  { slug: "wrongful-death", name: "Wrongful Death", es: "Muerte por Negligencia" },
] as const;
export const PRACTICE_SLUGS: readonly string[] = PRACTICES.map((p) => p.slug);

/** The states we serve. Used by filters, attorney coverage and qualifier validation. */
export const STATES = ["FL", "GA", "NC", "TN", "SC", "AL", "MS", "LA"] as const;

export const slugify = (v: string) =>
  v.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Practice slug for what the website (or staff) sent: matches slug, EN name or ES name; else a slugified fallback. The raw label is kept elsewhere. */
export function practiceSlug(explicit: string, accidentType: string): string {
  for (const raw of [explicit, accidentType]) {
    if (!raw) continue;
    const k = raw.trim().toLowerCase();
    const hit = PRACTICES.find((p) => p.slug === k || p.name.toLowerCase() === k || p.es.toLowerCase() === k);
    if (hit) return hit.slug;
  }
  return slugify(explicit) || slugify(accidentType);
}
