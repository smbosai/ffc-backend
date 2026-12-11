// A go-live smoke-test lead. The mark lives in the lead's source data under a key no form can send (campaign fields
// are an allow-list), so only intake can set it. A test lead is closed on arrival, left out of every list a report,
// export or sweep reads, never linked to a real person and never sent to a firm.
import type { Lead } from "./types";

export const TEST_KEY = "ffc_test";
export const isTestLead = (l: Pick<Lead, "source">) => (l.source.utm as Record<string, string>)[TEST_KEY] === "yes";
