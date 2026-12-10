import { test } from "node:test";
import assert from "node:assert/strict";
import { staffRole } from "../src/lib/session";

test("only admin and agent are staff; every other role is refused", () => {
  assert.equal(staffRole("admin"), "admin");
  assert.equal(staffRole("agent"), "agent");
  for (const r of ["practice", "practice_owner", "Admin", "", undefined, null]) assert.equal(staffRole(r), null, String(r));
});
