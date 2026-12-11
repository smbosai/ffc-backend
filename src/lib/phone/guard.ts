// The phone console works with sample data and with a database, but NEVER in production: no phone provider is chosen, so
// nothing real can ring. Every phone route calls requireStaff() itself first (admin or agent), then this.
import { usingDatabase } from "../mode";
import { json, type Actor } from "../session";
import { displayName } from "../staff";

export const phoneOff = () => (process.env.NODE_ENV === "production" ? json({ ok: false, error: "not_available" }, 404) : null);
/** Sample mode has no user table: name the two dev accounts. */
export const agentName = async (a: Actor) => (usingDatabase() ? displayName(a.id) : a.role === "admin" ? "Dev Admin" : "Dev Agent");
