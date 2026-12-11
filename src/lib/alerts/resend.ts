// The one way this app sends a real email: Resend over plain fetch. Throws if it was not accepted; never logs an address.
export async function resendEmail(from: string, to: string, subject: string, text: string) {
  const res = await fetch("https://api.resend.com/emails", { method: "POST", signal: AbortSignal.timeout(5000), headers: { authorization: `Bearer ${process.env.RESEND_API_KEY}`, "content-type": "application/json" }, body: JSON.stringify({ from, to, subject, text }) });
  if (!res.ok) throw new Error(`email refused: ${res.status}`);
}
