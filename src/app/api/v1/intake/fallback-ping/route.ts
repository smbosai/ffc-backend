import { raise } from "@/lib/ops/health";
import { isIntake, json, unavailable } from "@/lib/session";
import { store } from "@/lib/store";

// The website had to email a request instead of saving it here. Fixed words only: nothing about the person.
const WHY = { unreachable: "the app could not be reached", config: "a website setting is wrong", rejected: "the app refused it", unknown: "the reason is unknown" } as const;

export async function POST(req: Request) {
  const down = unavailable(); if (down) return down;
  if (!isIntake(req)) return json({ ok: false, error: "unauthorized" }, 401);
  if (!(await store.allow("ops:fallback-ping", 60, 600))) return json({ ok: false, error: "rate_limited" }, 429);
  const reason = (await req.json().catch(() => null))?.reason;
  const why = typeof reason === "string" && Object.hasOwn(WHY, reason) ? WHY[reason as keyof typeof WHY] : WHY.unknown;
  await raise({ condition: "email_fallback", text: `A website request was emailed instead of saved (${why}). Enter it from the mailbox.` });
  return json({ ok: true });
}
