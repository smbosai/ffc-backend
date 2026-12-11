// The set-up QR code must encode the whole address, with the white border scanners need.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { encode } from "uqr";

test("a set-up address encodes to a square with a clear 4-module border", () => {
  const { data, size } = encode("otpauth://totp/FFC%20Leads:fake@example.com?secret=" + "A".repeat(52) + "&issuer=FFC%20Leads", { border: 4 });
  assert.equal(data.length, size);
  assert.ok(size >= 29 && data.every((row) => row.length === size));
  assert.ok(data.slice(0, 4).every((row) => row.every((dark) => !dark)) && data.every((row) => row.slice(0, 4).every((dark) => !dark)));
  assert.ok(data[4].slice(4, 11).every(Boolean)); // the top-left finder pattern
});

test("the set-up screen never hands the secret to a network call or a log", () => {
  assert.doesNotMatch(readFileSync("src/components/CodeStep.tsx", "utf8"), /fetch\(|console\.|<img|https?:\/\//);
});
