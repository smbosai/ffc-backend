import assert from "node:assert/strict";
import { test } from "node:test";
import { POST } from "../src/app/api/v1/leads/[id]/referrals/route";
import { store } from "../src/lib/store";
import { DB_REFERRAL_GUARDS_MISSING, DbStore } from "../src/lib/store-db";

test("with a database, nothing is sent to a firm while a guard is listed as missing", async (t) => {
  DB_REFERRAL_GUARDS_MISSING.push("a guard");
  t.after(() => void DB_REFERRAL_GUARDS_MISSING.pop());
  // No database is configured here: refusing has to happen before the first query.
  const out = await new DbStore().refer("00000000-0000-4000-8000-000000000001", "00000000-0000-4000-8000-000000000002", "t", { fields: null, method: "portal", note: "" });
  assert.equal(out, "referrals_off");
});

test("staff are told why", async () => {
  const refer = store.refer.bind(store);
  store.refer = async () => "referrals_off";
  try {
    const res = await POST(new Request("http://x/", { method: "POST", headers: { authorization: "Bearer dev-token", "content-type": "application/json" }, body: JSON.stringify({ attorneyId: "a", method: "portal" }) }), { params: Promise.resolve({ id: "l", referralId: "" }) } as never);
    assert.deepEqual([res.status, (await res.json()).error], [409, "referrals_off"]);
  } finally { store.refer = refer; }
});
