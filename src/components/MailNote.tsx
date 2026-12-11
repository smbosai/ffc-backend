// What happened to an account email, and what the person on screen must do if it did not go out. Never silent.
export type Mail = "sent" | "off" | "failed";
const WHY = { off: "Email is not configured", failed: "The email could not be sent" } as const;

export function InviteResult({ mail, token }: { mail: Mail; token?: string }) {
  if (mail === "sent") return <p role="status" className="text-sm">Invite emailed. The link works once, for 48 hours.</p>;
  return (
    <div role="status" className="rounded-lg border border-dashed p-2">
      <p className="text-xs text-muted-foreground">{WHY[mail]}: copy this one-time link now and send it yourself (valid 48 hours).</p>
      <p className="font-mono text-xs break-all">{`${location.origin}/practice/invite#${token}`}</p>
    </div>
  );
}

export const twoStepNote = (mail: Mail) => (mail === "sent" ? "Two-step sign-in reset. They were emailed." : `Two-step sign-in reset. ${WHY[mail]}: tell them yourself.`);
export const mailWhy = (mail: Mail) => (mail === "sent" ? "" : WHY[mail]);
