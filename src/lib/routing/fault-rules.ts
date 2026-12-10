// How each state treats the claimant's own fault, read from the website's own data (see src/data/SOURCE.md).
import data from "../../data/states.json";

export type FaultRule = { kind: "contributory" } | { kind: "bar"; percent: number; since: string } | { kind: "pure" };

export function faultRule(code: string): FaultRule | null {
  const text = data.states.find((s) => s.code === code)?.comparative_rule;
  if (!text) return null;
  if (/contributory/i.test(text)) return { kind: "contributory" };
  const bar = /(\d+)% bar/.exec(text);
  if (!bar) return /pure comparative/i.test(text) ? { kind: "pure" } : null;
  const since = /since January 1, (\d{4})/.exec(text); // only Louisiana dates its rule today
  return { kind: "bar", percent: Number(bar[1]), since: since ? `${since[1]}-01-01` : "" };
}
