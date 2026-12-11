// The one email sender: off without settings, never throws, never logs an address or a body.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mailOn, sendMail } from "../src/lib/mail";
// The HTML half goes with the text when there is one (tests/mail-layout.test.cts covers what is in it).

test("off, sent, refused and unreachable; nothing private in the logs", async () => {
  const real = globalThis.fetch, realError = console.error, logs: string[] = [], calls: { url: string; body: URLSearchParams; auth: string }[] = [];
  console.error = (...a: unknown[]) => void logs.push(a.join(" "));
  let answer: () => Promise<Response> = async () => Response.json({ id: "m" });
  globalThis.fetch = (async (url: string, init: RequestInit) => { calls.push({ url, body: init.body as URLSearchParams, auth: (init.headers as Record<string, string>).authorization }); return answer(); }) as typeof fetch;
  const m = { from: "ffc@example.com", to: "person@example.com", subject: "s", text: "link https://x.test/#token=SECRET-LINK" };
  try {
    delete process.env.MAILGUN_API_KEY;
    assert.equal(await sendMail(m), "off");
    process.env.MAILGUN_API_KEY = "mg_fake_key";
    assert.equal(await sendMail({ ...m, from: undefined }), "off");
    assert.equal(calls.length, 0);
    assert.equal(await sendMail(m), "sent");
    assert.deepEqual([calls[0].url, calls[0].auth], ["https://api.mailgun.net/v3/send.faultfreeclaims.com/messages", `Basic ${Buffer.from("api:mg_fake_key").toString("base64")}`]);
    assert.deepEqual(Object.fromEntries(calls[0].body), { from: m.from, to: m.to, subject: "s", text: m.text, "o:tracking": "no" });
    assert.equal(calls[0].body.has("html"), false);
    assert.equal(await sendMail({ ...m, html: "<p>hello</p>" }), "sent");
    assert.equal(calls.at(-1)!.body.get("html"), "<p>hello</p>");
    answer = async () => new Response("no", { status: 422 });
    assert.equal(await sendMail(m), "failed");
    answer = async () => Response.json({}); // a 200 that took nothing
    assert.equal(await sendMail(m), "failed");
    answer = async () => { throw new Error("down: person@example.com SECRET-LINK"); };
    assert.equal(await sendMail(m), "failed");
    assert.equal(logs.length, 3);
    assert.match(logs[1], /without a message id/);
    assert.doesNotMatch(logs.join("\n"), /SECRET-LINK|person@|mg_fake_key|bW|Basic/);
  } finally { globalThis.fetch = real; console.error = realError; delete process.env.MAILGUN_API_KEY; }
});

test("the EU address and another domain can be set; a wrong one turns email off, so the key goes nowhere else", async () => {
  const real = globalThis.fetch, urls: string[] = [];
  globalThis.fetch = (async (url: string) => { urls.push(url); return Response.json({ id: "m" }); }) as typeof fetch;
  const m = { from: "ffc@example.com", to: "person@example.com", subject: "s", text: "t" };
  try {
    Object.assign(process.env, { MAILGUN_API_KEY: "mg_fake_key", MAILGUN_API_BASE: "https://api.eu.mailgun.net/", MAILGUN_DOMAIN: "mg.example.com" });
    assert.equal(await sendMail(m), "sent");
    assert.deepEqual(urls, ["https://api.eu.mailgun.net/v3/mg.example.com/messages"]);
    for (const bad of [{ MAILGUN_API_BASE: "https://attacker.example" }, { MAILGUN_API_BASE: "http://api.mailgun.net" }, { MAILGUN_DOMAIN: "x.com/../../v3" }]) {
      Object.assign(process.env, { MAILGUN_API_BASE: "", MAILGUN_DOMAIN: "" }, bad);
      assert.equal(mailOn(m.from), false);
      assert.equal(await sendMail(m), "off");
    }
    assert.equal(urls.length, 1);
  } finally { globalThis.fetch = real; for (const k of ["MAILGUN_API_KEY", "MAILGUN_API_BASE", "MAILGUN_DOMAIN"]) delete process.env[k]; }
});
