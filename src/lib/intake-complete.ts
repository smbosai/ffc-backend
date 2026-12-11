// Rules for website step 2, shared by both stores. Step 2 can only add what is missing, soon after step 1.
import type { Answers } from "./validate";
import type { Lead } from "./types";

const WINDOW_MS = 2 * 3600_000;
export const canComplete = (l: Lead, referrals: number) => l.source.channel === "website" && !l.erasure && referrals === 0 && Date.now() - Date.parse(l.createdAt) < WINDOW_MS;
export const emptyOnly = (l: Lead, a: Answers): Partial<Answers> =>
  Object.fromEntries(Object.entries(a).filter(([k, v]) => v !== "" && !l[k as keyof Answers])) as Partial<Answers>;
