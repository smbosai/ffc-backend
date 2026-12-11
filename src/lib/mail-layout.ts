// The one look of every FaultFreeClaims email: HTML for Gmail, Outlook and Apple Mail (tables, inline styles, no image)
// and the same words as plain text. Self-contained on purpose (no imports).
// MASTER: leads app src/lib/mail-layout.ts. The website's src/lib/mail-layout.ts is a copy: change this one, then copy it over.
// EVERY value is escaped here, so a caller passes plain words, never HTML.

export type MailLang = "en" | "es";
/** A paragraph, a highlighted box (one line per "\n"), or a button with its address. */
export type MailBlock = string | { box: string } | { button: string; url: string };
export interface MailContent { title: string; blocks: MailBlock[]; lang?: MailLang }

export const FOOTER: Record<MailLang, string> = {
  en: "FaultFreeClaims connects people hurt in accidents with independent attorneys. FaultFreeClaims is not a law firm and does not give legal advice.",
  es: "FaultFreeClaims conecta a personas lesionadas en accidentes con abogados independientes. FaultFreeClaims no es un bufete de abogados y no da asesoría legal.",
};

export const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const lines = (s: string) => escapeHtml(s).replace(/\r?\n/g, "<br>");
const FONT = "font-family:Arial,Helvetica,sans-serif;";
const WRAP = "word-break:break-word;overflow-wrap:anywhere;";

function block(b: MailBlock): string {
  if (typeof b === "string") return `<p style="margin:0 0 14px;${FONT}${WRAP}font-size:16px;line-height:1.55;color:#3a4c58;">${lines(b)}</p>`;
  if ("box" in b) return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 18px;"><tr><td bgcolor="#e4f1eb" style="background:#e4f1eb;border-radius:8px;padding:16px 18px;${FONT}${WRAP}font-size:15px;line-height:1.5;color:#075744;">${lines(b.box)}</td></tr></table>`;
  // Only a web address becomes a link. The address is also shown, for mail programs that hide buttons.
  if (!/^https?:\/\//i.test(b.url)) return block(b.url);
  const url = escapeHtml(b.url);
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="margin:4px 0 10px;"><tr><td bgcolor="#0d8f6e" style="background:#0d8f6e;border-radius:6px;"><a href="${url}" style="display:inline-block;padding:12px 22px;${FONT}font-size:15px;font-weight:bold;color:#ffffff;text-decoration:none;">${escapeHtml(b.button)}</a></td></tr></table>`
    + `<p style="margin:0 0 18px;${FONT}word-break:break-all;font-size:12px;line-height:1.5;color:#6a7883;"><a href="${url}" style="color:#6a7883;">${url}</a></p>`;
}

export function renderHtml({ title, blocks, lang = "en" }: MailContent): string {
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escapeHtml(title)}</title></head>
<body style="margin:0;padding:0;background:#f4f7f6;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f4f7f6" style="background:#f4f7f6;"><tr><td align="center" style="padding:32px 12px;">
<!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;background:#ffffff;border:1px solid #dfe7e3;border-radius:10px;">
<tr><td align="center" bgcolor="#0a6f56" style="background:#0a6f56;border-radius:9px 9px 0 0;padding:24px 28px;text-align:center;"><span style="${FONT}font-size:22px;font-weight:bold;color:#ffffff;">FaultFree<span style="color:#3fd0a2;">Claims</span></span></td></tr>
<tr><td style="padding:28px 28px 8px;">
<h1 style="margin:0 0 16px;${FONT}${WRAP}font-size:22px;line-height:1.3;color:#0c1a24;">${escapeHtml(title)}</h1>
${blocks.map(block).join("\n")}
</td></tr>
<tr><td style="padding:18px 28px 24px;border-top:1px solid #e6ecea;${FONT}font-size:12px;line-height:1.5;color:#6a7883;">${escapeHtml(FOOTER[lang])}</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
</td></tr></table>
</body></html>
`;
}

/** The plain-text half: the blocks in order (a button is its address on its own line), then the footer. */
export const renderText = ({ blocks, lang = "en" }: MailContent): string =>
  [...blocks.map((b) => (typeof b === "string" ? b : "box" in b ? b.box : b.url)), `--\n${FOOTER[lang]}`].join("\n\n");
