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
  // DRAFT, read aloud by a phone agent. Replace with a NEW version once counsel approves wording; never edit it after real use.
  "phone-draft-1": {
    effective: "2026-12-10",
    text: {
      en: "Do you agree that FaultFreeClaims and its attorney network may contact you by phone, text, or email about your inquiry, including by automated means? You do not have to agree to get any service. FaultFreeClaims is not a law firm.",
      es: "¿Acepta que FaultFreeClaims y su red de abogados se comuniquen con usted por teléfono, texto o correo sobre su consulta, incluso por medios automatizados? No tiene que aceptar para recibir ningún servicio. FaultFreeClaims no es un bufete de abogados.",
    },
  },
};

/** Spoken consent on a phone call. DRAFT: counsel has not approved it, and phone calls exist in sample mode only. */
export const PHONE_CONSENT_VERSION = "phone-draft-1";

export const consentText = (version: string, lang: Lang): string | null =>
  Object.hasOwn(CONSENT_VERSIONS, version) ? CONSENT_VERSIONS[version].text[lang] : null;
