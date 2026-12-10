import { test } from "node:test";
import assert from "node:assert/strict";
import { age, applyFilters, fromQuery, isLate, NO_FILTERS, toQuery } from "../src/lib/lead-filters";
import type { Lead } from "../src/lib/types";

const lead = (o: Partial<Lead> & { url?: string }) => ({ id: "abc-1", name: "FAKE Ana", phone: "(555) 010-0001", state: "FL", language: "es", status: "new", represented: "", createdAt: "2026-12-10T12:00:00Z", source: { practice: "car-accidents", url: o.url ?? "https://x.test/fl/miami?utm=1" }, ...o }) as unknown as Lead;
const all = [lead({}), lead({ id: "def-2", name: "FAKE Bo", phone: "5550100002", state: "GA", language: "en", status: "contacted", represented: "yes", createdAt: "2026-12-01T12:00:00Z" })];
const ids = (f: Partial<typeof NO_FILTERS>, q = "") => applyFilters(all, { ...NO_FILTERS, ...f }, q).map((l) => l.id);

test("inbox filters: each filter and the search box", () => {
  assert.deepEqual(ids({}), ["abc-1", "def-2"]);
  assert.deepEqual(ids({ state: "GA" }), ["def-2"]);
  assert.deepEqual(ids({ status: ["new"] }), ["abc-1"]);
  assert.deepEqual(ids({ lawyer: "unknown" }), ["abc-1"]);
  assert.deepEqual(ids({ lawyer: "yes" }), ["def-2"]);
  assert.deepEqual(ids({ from: "2026-12-05" }), ["abc-1"]);
  assert.deepEqual(ids({ to: "2026-12-05" }), ["def-2"]);
  assert.deepEqual(ids({ source: "/fl/miami" }), ["abc-1", "def-2"]);
  assert.deepEqual(ids({}, "ana"), ["abc-1"]);
  assert.deepEqual(ids({}, "010-0002"), ["def-2"]);
  assert.deepEqual(ids({}, "def"), ["def-2"]);
});

test("filters round-trip through the URL; junk is ignored; the search text never goes there", () => {
  const f = { ...NO_FILTERS, state: "FL", status: ["new", "contacted"] as const, lawyer: "no" as const, from: "2026-12-01" };
  const back = fromQuery(new URLSearchParams(toQuery({ ...f, status: [...f.status] })));
  assert.deepEqual(back, { ...f, status: ["new", "contacted"] });
  assert.deepEqual(fromQuery(new URLSearchParams("status=bogus&language=fr&from=yesterday&q=Ana")), NO_FILTERS);
});

test("age and the 5-minute speed-to-lead flag", () => {
  const t = Date.parse("2026-12-10T12:00:00Z");
  assert.equal(age(all[0].createdAt, t + 30_000), "just now");
  assert.equal(age(all[0].createdAt, t + 7 * 60_000), "7 min ago");
  assert.equal(isLate(all[0], t + 4 * 60_000), false);
  assert.equal(isLate(all[0], t + 6 * 60_000), true);
  assert.equal(isLate(all[1], t + 60 * 60_000), false);
});
