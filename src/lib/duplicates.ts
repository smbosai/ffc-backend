// When are two requests the same person? One answer for both stores.
import type { Lead } from "./types";

export const DUPLICATE_DAYS = 30;
const digits = (phone: string) => phone.replace(/\D/g, "").slice(-10);
/** What the two leads share, or "". */
export const sharedContact = (a: Pick<Lead, "phone" | "email">, b: Pick<Lead, "phone" | "email">) => {
  if (digits(a.phone).length === 10 && digits(a.phone) === digits(b.phone)) return "phone";
  return a.email && a.email.trim().toLowerCase() === b.email.trim().toLowerCase() ? "email" : "";
};
const nameWords = (n: string) => n.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
/** Same name, one name inside the other ("Ana" / "Ana Ruiz"), or one missing. Anything else is another person. */
export const sameName = (a: string, b: string) => {
  const [x, y] = [nameWords(a), nameWords(b)].sort((p, q) => p.length - q.length);
  return x.every((w) => y.includes(w));
};
