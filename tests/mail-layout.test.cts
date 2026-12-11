// The one email layout: both halves say the same, every value is escaped, nothing but a web address becomes a link.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { FOOTER, renderHtml, renderText } from "../src/lib/mail-layout";
import { alertHead } from "../src/lib/alerts/head";
import { firmAlertLine, firmAlertMail, newDeviceMail, opsAlertMail, staffLateMail } from "../src/lib/mail-templates";

const NASTY = `<img src=x onerror=alert(1)> "q" 'a' & <a href="https://evil.example">x</a>`;

test("every inserted value is escaped, in the title, paragraphs, boxes, buttons and addresses", () => {
  const html = renderHtml({ title: NASTY, blocks: [NASTY, { box: NASTY }, { button: NASTY, url: `https://app.example.com/#"><script>` }] });
  assert.doesNotMatch(html, /<img|<script|onerror=alert\(1\)>|href="https:\/\/evil/);
  for (const mail of [staffLateMail(NASTY), opsAlertMail(NASTY), newDeviceMail(NASTY, new Date(0)), firmAlertMail({ head: NASTY, url: "https://app.example.com/", note: NASTY })])
    assert.doesNotMatch(mail.html, /<img|href="https:\/\/evil/);
});

test("only a web address becomes a link or a button", () => {
  for (const url of ["javascript:alert(1)", "data:text/html,x", "/practice#o=x", ""]) assert.doesNotMatch(renderHtml({ title: "t", blocks: [{ button: "Go", url }] }), /href=|>Go</, url);
});

test("both halves carry the words, the link and the footer, in either language", () => {
  const content = { title: "Hello", blocks: ["First line", { box: "In the box" }, { button: "Go", url: "https://app.example.com/a#t" }] };
  const html = renderHtml(content), text = renderText(content);
  for (const part of ["FaultFree<span", "First line", "In the box", ">Go</a>", 'href="https://app.example.com/a#t"', "#0a6f56", "max-width:560px"]) assert.ok(html.includes(part), part);
  assert.equal(text, `First line\n\nIn the box\n\nhttps://app.example.com/a#t\n\n--\n${FOOTER.en}`);
  assert.ok(renderText({ ...content, lang: "es" }).endsWith(FOOTER.es));
  assert.ok(renderHtml({ ...content, lang: "es" }).includes('lang="es"'));
  assert.doesNotMatch(html, /<img|<style|<link/);
});

test("a firm alert keeps its one-line wording in the plain text", () => {
  const alert = { head: "FaultFreeClaims: New Car Accidents lead in FL", url: "https://app.example.com/practice#o=abc", note: "(works once, for 30 minutes)" };
  const mail = firmAlertMail(alert);
  assert.equal(mail.subject, "FaultFreeClaims: a lead is waiting");
  assert.ok(mail.text.startsWith(`${firmAlertLine(alert)}\n`));
  assert.ok(mail.html.includes(">New Car Accidents lead in FL.</td>")); // no second "FaultFreeClaims:" in the box
  const ops = opsAlertMail("FaultFreeClaims: the sweeper has stopped.");
  assert.ok(ops.html.includes(">the sweeper has stopped.</td>") && ops.text.startsWith("FaultFreeClaims: the sweeper has stopped."));
});

test("a firm alert for a lead with no accident type yet reads cleanly, and never names a made-up type", () => {
  assert.equal(alertHead("car-accidents", "FL"), "New Car Accidents lead in FL");
  for (const practice of ["", "not-a-practice", "<b>x</b>"]) assert.equal(alertHead(practice, "FL"), "New lead in FL (accident type not given yet)");
  assert.equal(alertHead("", ""), "New lead in your area (accident type not given yet)"); // no state either
  const mail = firmAlertMail({ head: `FaultFreeClaims: ${alertHead("", "FL")}`, url: "https://app.example.com/practice#o=abc", note: "(works once, for 30 minutes)" });
  assert.ok(mail.html.includes(">New lead in FL (accident type not given yet).</td>"));
  assert.ok(mail.text.startsWith("FaultFreeClaims: New lead in FL (accident type not given yet). Open: https://app.example.com/practice#o=abc"));
  assert.doesNotMatch(mail.text + mail.html, /undefined|null|\bnew accident\b/i);
});

test("the previews: every template, fake data only, with no settings at all", () => {
  const out = mkdtempSync(join(tmpdir(), "ffc-mail-"));
  try {
    const run = spawnSync(process.execPath, [join(__dirname, "..", "scripts", "render-email-previews.mjs"), out], { encoding: "utf8", env: { PATH: process.env.PATH } });
    assert.equal(run.status, 0, run.stderr);
    const manifest = JSON.parse(readFileSync(join(out, "manifest.json"), "utf8")) as { id: string; lang: string; subject: string; html: string; text: string }[];
    assert.equal(manifest.length, 10);
    assert.equal(readdirSync(out).length, 21);
    for (const m of manifest) {
      const both = readFileSync(join(out, m.html), "utf8") + readFileSync(join(out, m.text), "utf8");
      assert.ok(m.subject && both.includes(FOOTER.en), m.id);
      for (const address of both.match(/https?:\/\/[^\s"<]+/g) ?? []) assert.ok(address.startsWith("https://app.example.com/"), address);
    }
    // A new template must get a preview too.
    const exported = [...readFileSync(join(__dirname, "..", "src/lib/mail-templates.ts"), "utf8").matchAll(/export const (\w+Mail) =/g)].map((x) => x[1]);
    const script = readFileSync(join(__dirname, "..", "scripts/render-email-previews.mjs"), "utf8");
    assert.deepEqual(exported.filter((name) => !script.includes(`T.${name}(`)), []);
  } finally { rmSync(out, { recursive: true, force: true }); }
});
