/* eslint-disable @typescript-eslint/no-require-imports */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { parseIntake } = require("../src/lib/validate");
const { CONSENT_VERSIONS } = require("../src/lib/consent");

const base = { name: "FAKE", phone: "5550100000", consent: true, consentVersion: "2026-12-v1", lang: "es", source: { url: "https://x.test/" } };

test("consent text comes from the server version table, never the request body", () => {
  const r = parseIntake({ ...base, consentText: "attacker wording" });
  assert.equal(r.ok, true);
  assert.equal(r.value.consentText, CONSENT_VERSIONS["2026-12-v1"].text.es);
});
test("unknown consent version is rejected", () => {
  assert.deepEqual(parseIntake({ ...base, consentVersion: "nope" }), { ok: false, error: "unknown_consent_version" });
  assert.deepEqual(parseIntake({ ...base, consentVersion: "__proto__" }), { ok: false, error: "unknown_consent_version" });
});
test("consent, lang and contact are required", () => {
  assert.equal(parseIntake({ ...base, consent: false }).error, "consent_required");
  assert.equal(parseIntake({ ...base, lang: "fr" }).error, "invalid_lang");
  assert.equal(parseIntake({ ...base, phone: "" }).error, "missing_contact");
});
