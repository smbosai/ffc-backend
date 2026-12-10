import { test } from "node:test";
import assert from "node:assert/strict";
import { SAMPLE_ATTORNEYS } from "../src/lib/store";

test("demo attorneys are unmistakably fake", () => {
  assert.equal(SAMPLE_ATTORNEYS.length, 5);
  for (const a of SAMPLE_ATTORNEYS) {
    assert.match(a.firm, /\(Sample\)$/);
    assert.match(a.phone, /^\(555\) 010-01\d\d$/);
    assert.match(a.email, /@example\.com$/);
  }
  assert.equal(SAMPLE_ATTORNEYS.filter((a) => !a.active).length, 1);
});
