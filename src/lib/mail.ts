// THE one place this app sends an email (Mailgun). Off until MAILGUN_API_KEY and the caller's "from" are set. It never
// throws and never logs an address, a subject, a body or the key: a body can hold a one-time link.

// The key is only ever sent to Mailgun's own two addresses (US, EU), whatever the setting says.
const BASES = ["https://api.mailgun.net", "https://api.eu.mailgun.net"];
const endpoint = () => {
  const base = (process.env.MAILGUN_API_BASE || BASES[0]).replace(/\/+$/, "");
  const domain = process.env.MAILGUN_DOMAIN || "send.faultfreeclaims.com";
  return BASES.includes(base) && /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(domain) ? `${base}/v3/${domain}/messages` : "";
};

/** A wrong MAILGUN_API_BASE or MAILGUN_DOMAIN counts as off, so the screens say email is not set up. */
export const mailOn = (from: string | undefined) => Boolean(process.env.MAILGUN_API_KEY && from && endpoint());

export async function sendMail(m: { from: string | undefined; to: string; subject: string; text: string; html?: string }): Promise<"sent" | "off" | "failed"> {
  if (!mailOn(m.from) || !m.to) return "off";
  try {
    const res = await fetch(endpoint(), {
      method: "POST", signal: AbortSignal.timeout(5000),
      headers: { authorization: `Basic ${btoa(`api:${process.env.MAILGUN_API_KEY}`)}` },
      // No open or click tracking: a rewritten link would hand the one-tap token to a redirect.
      body: new URLSearchParams({ from: m.from!, to: m.to, subject: m.subject, text: m.text, ...(m.html ? { html: m.html } : {}), "o:tracking": "no" }),
    });
    // Accepted only with a message id, as on the website.
    if (res.ok && typeof ((await res.json().catch(() => null)) as { id?: unknown } | null)?.id === "string") return "sent";
    console.error(res.ok ? "!!! mail: the email service answered without a message id" : "!!! mail: the email service refused a message", res.status);
  } catch (e) {
    console.error("!!! mail: the email service could not be reached", e instanceof Error ? e.name : "");
  }
  return "failed";
}
