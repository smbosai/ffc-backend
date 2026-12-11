// What the browser may see of a call, for both stores. Pure.
import type { Call, CallView } from "./types";

export const mask = (n: string) => `(•••) •••-••${n.replace(/\D/g, "").slice(-2)}`;
export const view = (c: Call, me: string): CallView => {
  const { declinedBy, ...rest } = c;
  void declinedBy; // who passed on a call stays on the server
  const mine = c.agentId === me;
  return { ...rest, mine, from: mine ? c.from : mask(c.from), notes: mine ? c.notes : "" };
};
