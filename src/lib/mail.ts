// THE one place this app sends an email (Resend). Off until RESEND_API_KEY and the caller's "from" are set. It never
// throws and never logs an address, a subject or a body: a body can hold a one-time link.

export const mailOn = (from: string | undefined) => Boolean(process.env.RESEND_API_KEY && from);

export async function sendMail(m: { from: string | undefined; to: string; subject: string; text: string }): Promise<"sent" | "off" | "failed"> {
  if (!mailOn(m.from) || !m.to) return "off";
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST", signal: AbortSignal.timeout(5000),
      headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, "content-type": "application/json" },
      body: JSON.stringify({ from: m.from, to: m.to, subject: m.subject, text: m.text }),
    });
    if (res.ok) return "sent";
    console.error("!!! mail: the email service refused a message", res.status);
  } catch (e) {
    console.error("!!! mail: the email service could not be reached", e instanceof Error ? e.name : "");
  }
  return "failed";
}
