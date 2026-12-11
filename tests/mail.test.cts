// The one email sender: off without settings, never throws, never logs an address or a body.
import { test } from "node:test";
import assert from "node:assert/strict";
import { sendMail } from "../src/lib/mail";

test("off, sent, refused and unreachable; nothing private in the logs", async () => {
  const real = globalThis.fetch, realError = console.error, logs: string[] = [], calls: { url: string; body: string; auth: string }[] = [];
  console.error = (...a: unknown[]) => void logs.push(a.join(" "));
  let answer: () => Promise<Response> = async () => Response.json({});
  globalThis.fetch = (async (url: string, init: RequestInit) => { calls.push({ url, body: String(init.body), auth: (init.headers as Record<string, string>).authorization }); return answer(); }) as typeof fetch;
  const m = { from: "ffc@example.com", to: "person@example.com", subject: "s", text: "link https://x.test/#token=SECRET-LINK" };
  try {
    delete process.env.RESEND_API_KEY;
    assert.equal(await sendMail(m), "off");
    process.env.RESEND_API_KEY = "re_fake_key";
    assert.equal(await sendMail({ ...m, from: undefined }), "off");
    assert.equal(calls.length, 0);
    assert.equal(await sendMail(m), "sent");
    assert.deepEqual([calls[0].url, calls[0].auth, JSON.parse(calls[0].body).to], ["https://api.resend.com/emails", "Bearer re_fake_key", "person@example.com"]);
    answer = async () => new Response("no", { status: 422 });
    assert.equal(await sendMail(m), "failed");
    answer = async () => { throw new Error("down: person@example.com SECRET-LINK"); };
    assert.equal(await sendMail(m), "failed");
    assert.equal(logs.length, 2);
    assert.doesNotMatch(logs.join("\n"), /SECRET-LINK|person@|re_fake_key/);
  } finally { globalThis.fetch = real; console.error = realError; delete process.env.RESEND_API_KEY; }
});
