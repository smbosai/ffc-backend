// Server-side consent texts. The app NEVER trusts consent wording from a request body:
// intake sends a version id, and the exact text stored with the lead comes from here.
// To change wording, ADD a new version; never edit a published one (leads reference it).
import type { Lang } from "./types";

export interface ConsentVersion {
  effective: string; // YYYY-MM-DD
  text: Record<Lang, string>;
}

export const CONSENT_VERSIONS: Record<string, ConsentVersion> = {
  // Copied verbatim from accident-lead-gen/web/src/app/get-started/GetStartedForm.tsx (2026-12-08).
  "2026-12-v1": {
    effective: "2026-12-08",
    text: {
      en: "I agree to be contacted by FaultFreeClaims and its attorney network by phone, text, or email about my inquiry, including by automated means. Consent is not a condition of any service. FaultFreeClaims is not a law firm.",
      es: "Acepto ser contactado por FaultFreeClaims y su red de abogados por teléfono, texto o correo sobre mi consulta, incluso por medios automatizados. El consentimiento no es condición para ningún servicio. FaultFreeClaims no es un bufete de abogados.",
    },
  },
};

export const consentText = (version: string, lang: Lang): string | null =>
  Object.hasOwn(CONSENT_VERSIONS, version) ? CONSENT_VERSIONS[version].text[lang] : null;
