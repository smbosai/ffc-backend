// What a firm may be sent (states, accident types, languages): admin-only, audited old -> new, honoured everywhere.
import { acceptTerms } from "./terms-helper";
import { test } from "node:test";
import assert from "node:assert/strict";
delete process.env.FFC_LEADS_DATABASE_URL;
import { store } from "../src/lib/store";
import { PATCH } from "../src/app/api/v1/attorneys/[id]/route";
import { POST as create } from "../src/app/api/v1/attorneys/route";
import { candidates, processLead, setProfile } from "../src/lib/routing/router";

const ctx = (id: string) => ({ params: Promise.resolve({ id }) }) as never;
const patch = (token: string, body: unknown) => new Request("http://x/", { method: "PATCH", headers: { authorization: `Bearer ${token}` }, body: JSON.stringify(body) });

test("a firm without FL is never picked or offered for an FL lead; only an admin can change that", async () => {
  const a = acceptTerms(await store.createAttorney({ firm: "FAKE Cover", contactName: "", phone: "", email: "", states: ["GA"], cities: [], accidentTypes: [], languages: ["en"], active: true, notes: "" }, "t"));
  setProfile(a.id, { capacity: 20, licenseVerified: true });
  const lead = await store.create({ name: "FAKE FL", phone: "5550100181", email: "", bestTime: "", accidentType: "Car Accidents", date: new Date().toISOString().slice(0, 10), where: "", description: "", policeReport: "", injured: "yes", treatment: "", fault: "no", represented: "no", consentVersion: "2026-12-v1", consentText: "FAKE", source: { url: "", state: "FL", city: "", practice: "car-accidents", lang: "en", utm: {} } }, "website", { ip: "", userAgent: "" });
  const offered = async () => (await store.matches(lead)).some((x) => x.id === a.id);
  assert.equal(await offered(), false);
  assert.equal((await candidates(lead)).some((x) => x.id === a.id), false);
  await processLead(lead.id);
  assert.equal((await store.referrals(lead.id)).some((r) => r.attorneyId === a.id), false);

  assert.equal((await PATCH(patch("dev-agent-token", { states: ["GA", "FL"] }), ctx(a.id))).status, 403);
  assert.equal((await PATCH(patch("prc_anything", { states: ["FL"] }), ctx(a.id))).status, 401);
  assert.equal((await PATCH(patch("dev-token", { states: ["NY"] }), ctx(a.id))).status, 422);
  assert.equal((await PATCH(patch("dev-token", { states: [] }), ctx(a.id))).status, 422);
  assert.equal(await offered(), false);
  assert.equal((await PATCH(patch("dev-token", { states: ["GA", "FL"] }), ctx(a.id))).status, 200);
  assert.equal(await offered(), true);
  const row = (await store.audit(null as never)).find((e) => e.action === "attorney.updated" && e.detail.attorneyId === a.id)!;
  assert.equal(row.detail.changes, "states: GA -> GA,FL");
});

test("an empty list of accident types is refused: All types must be said outright", async () => {
  const a = await store.createAttorney({ firm: "FAKE Types", contactName: "", phone: "", email: "", states: ["GA"], cities: [], accidentTypes: ["car-accidents"], languages: ["en"], active: true, notes: "" }, "t");
  const send = async (body: unknown) => { const r = await PATCH(patch("dev-token", body), ctx(a.id)); return [r.status, (await r.json()).error]; };
  const types = async () => (await store.attorney(a.id))!.accidentTypes;
  for (const body of [{ accidentTypes: [] }, { allAccidentTypes: false }, { accidentTypes: [], allAccidentTypes: false }]) assert.deepEqual(await send(body), [400, "types_required"], JSON.stringify(body));
  assert.deepEqual(await send({ allAccidentTypes: true, accidentTypes: ["car-accidents"] }), [422, "invalid_accident_types"]);
  assert.deepEqual(await send({ states: [] }), [422, "invalid_states"]);
  assert.deepEqual(await send({ languages: [] }), [422, "invalid_languages"]);
  assert.deepEqual(await types(), ["car-accidents"]);
  assert.equal((await send({ allAccidentTypes: true }))[0], 200);
  assert.deepEqual(await types(), []);
  const made = await create(new Request("http://x/", { method: "POST", headers: { authorization: "Bearer dev-token" }, body: JSON.stringify({ firm: "FAKE No Types", states: ["GA"], languages: ["en"] }) }));
  assert.equal(made.status, 400);
});
