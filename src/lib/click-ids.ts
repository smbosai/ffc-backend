// Ad click ids, kept only to report signed cases back to the ad platform (offline conversions, not built yet).
// Server side only: never part of a Lead, so no screen, API answer or firm view can carry them. Never log them.
export const CLICK_IDS = ["gclid", "gbraid", "wbraid", "fbclid"] as const;
export type ClickIds = Partial<Record<(typeof CLICK_IDS)[number], string>>;
export const CLICK_ID_DAYS = 90;
/** Anything captured before this is expired: not readable, and removed by the retention job. */
export const clickIdCutoff = (now: number = Date.now()) => new Date(now - CLICK_ID_DAYS * 86_400_000);

/** From the website's own fields; the first touch wins over the form page. Only real-looking values are kept. */
export function parseClickIds(...from: unknown[]): ClickIds {
  const out: ClickIds = {};
  for (const o of from) {
    if (!o || typeof o !== "object") continue;
    for (const k of CLICK_IDS) {
      const v = (o as Record<string, unknown>)[k];
      if (typeof v === "string" && /^[A-Za-z0-9_.-]{6,500}$/.test(v)) out[k] = v;
    }
  }
  return out;
}
