/* eslint-disable @typescript-eslint/no-require-imports */
// The sign-in screens: the developer note is server-decided, and every pre-inbox screen uses the shared shell.
// Source checks only (the pages are client components); behaviour of the mode switch is in auth-mode.test.cts.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const read = (p: string) => readFileSync(`${__dirname}/../${p}`, "utf8");

test("the sign-in page asks the server whether this is sample mode, per request", () => {
  const page = read("src/app/sign-in/page.tsx");
  assert.match(page, /sampleModeActive\(\)/);
  assert.match(page, /await connection\(\)/);
  assert.doesNotMatch(page, /use client/);
});

test("the sample-data note is only rendered behind the server's flag, and the dev login only runs with it", () => {
  const form = read("src/app/sign-in/SignInForm.tsx");
  const note = form.indexOf("Sample-data mode");
  assert.ok(note > 0);
  assert.match(form.slice(Math.max(0, note - 300), note), /\{sampleMode && \(/);
  assert.equal(form.split("Sample-data mode").length, 2, "the note text appears once");
  assert.match(form, /if \(!sampleMode\) \{ setErr/); // a 503 outside sample mode is an outage, not a dev login
  assert.doesNotMatch(form, /process\.env|NODE_ENV|location\.hostname/); // no client-side guessing
});

test("every pre-inbox screen uses the shared card, and passwords can be shown or hidden", () => {
  for (const f of ["src/app/sign-in/SignInForm.tsx", "src/app/account/password/page.tsx", "src/app/account/two-factor/page.tsx", "src/app/account/reset/page.tsx"])
    assert.match(read(f), /<AuthShell/, f);
  const shell = read("src/components/AuthShell.tsx");
  assert.match(shell, /aria-label=\{shown \? "Hide password" : "Show password"\}/); // the name matches the visible Show/Hide text
  assert.match(shell, /pt-safe pb-safe/);
  assert.match(shell, /focus-visible:/);
  assert.match(shell, /role="alert"/);
});

test("copy makes no claims: staff only, not a law firm", () => {
  const shell = read("src/components/AuthShell.tsx");
  assert.match(shell, /not a law firm/);
  assert.match(shell, /Staff only/);
});

test("text fields keep a visible keyboard focus outline: no outline-none (in Tailwind 4 it cancels focus-visible:outline-2)", () => {
  const shell = read("src/components/AuthShell.tsx");
  const line = shell.split("\n").find((l: string) => l.startsWith("export const authInput")) ?? "";
  assert.ok(line.includes("focus-visible:outline-2") && line.includes("focus-visible:outline-primary"));
  assert.doesNotMatch(line, /outline-none/);
});
