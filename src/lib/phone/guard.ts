// Calls and presence have no tables yet (sample mode only): never in production, and nothing once a database is connected.
// Every phone route calls requireStaff() itself first (admin or agent), then this.
import { usingDatabase } from "../mode";
import { json, type Actor } from "../session";

export const phoneOff = () => (usingDatabase() || process.env.NODE_ENV === "production" ? json({ ok: false, error: "not_available" }, 404) : null);
/** Sample mode has no user table: name the two dev accounts. */
export const agentName = (a: Actor) => (a.role === "admin" ? "Dev Admin" : "Dev Agent");
