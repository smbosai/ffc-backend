/* eslint-disable @typescript-eslint/no-require-imports */
import test from "node:test";
import assert from "node:assert/strict";

// Browser (non-native) path: localStorage, synchronous reads after hydration.
test("web fallback keeps the token in localStorage and getToken is sync after hydrate", async () => {
  const mem = new Map<string, string>();
  const g = globalThis as unknown as Record<string, unknown>;
  g.window = {};
  g.localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v), removeItem: (k: string) => void mem.delete(k) };
  mem.set("ffc-token", "stored-before-launch");
  const ts = require("../src/lib/token-store");
  assert.equal(ts.isNative(), false);
  await ts.hydrateToken();
  assert.equal(ts.getToken(), "stored-before-launch");
  ts.setToken("new");
  assert.equal(ts.getToken(), "new"); assert.equal(mem.get("ffc-token"), "new");
  ts.clearToken();
  assert.equal(ts.getToken(), null); assert.equal(mem.has("ffc-token"), false);
});
