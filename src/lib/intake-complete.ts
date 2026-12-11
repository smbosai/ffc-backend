// Rules for website step 2, shared by both stores. Step 2 can only add what is missing, soon after step 1.
import type { Answers } from "./validate";
import type { Lead } from "./types";
import { PRACTICE_SLUGS, practiceSlug } from "./practices";

const WINDOW_MS = 2 * 3600_000;
export const windowOpen = (createdAt: string | Date) => Date.now() - new Date(createdAt).getTime() < WINDOW_MS;
export const canComplete = (l: Lead, referrals: number) => l.source.channel === "website" && !l.erasure && referrals === 0 && windowOpen(l.createdAt);
/**
 * What step 2 may add. The accident type is dropped when the page the person came from already fixed a practice and the
 * answer names a different one: the page's practice wins (routing, fees and the deadline rules all read it), so the two
 * can never disagree on one lead.
 */
export const emptyOnly = (l: Lead, a: Answers): Partial<Answers> =>
  Object.fromEntries(Object.entries(a).filter(([k, v]) => v !== "" && !l[k as keyof Answers]
    && !(k === "accidentType" && l.source.practice && practiceSlug("", a.accidentType) !== l.source.practice))) as Partial<Answers>;

/**
 * The practice step 2 sets on the lead: only when the lead has none yet (a hero form that no longer asks for the type)
 * and the answer is one of our practices. Never replaces a practice the page already sent. "" = leave it alone.
 */
export const practiceFor = (l: Lead, a: Answers): string => {
  if (l.source.practice) return "";
  const slug = practiceSlug("", a.accidentType);
  return PRACTICE_SLUGS.includes(slug) ? slug : "";
};
