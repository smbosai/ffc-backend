import { connection } from "next/server";
import { realAuthConfigured, usingDatabase } from "@/lib/mode";
import { practicesOn, SAMPLE_PASSWORD } from "@/lib/practice/store";
import { devTotpKey } from "@/lib/practice/two-factor";
import Portal from "./Portal";

// The attorney firm's side. Staff screens and data are not reachable from here.
export default async function Page() {
  await connection();
  // With a database: sign-in, the lead list, acknowledge/decline and terms. The rest is not built there yet.
  if (usingDatabase() && realAuthConfigured()) return <Portal database samplePassword="" devKey="" />;
  if (!practicesOn()) return <main className="p-6 text-sm text-muted-foreground">The firm portal is not available yet.</main>;
  return <Portal samplePassword={SAMPLE_PASSWORD} devKey={devTotpKey()} />;
}
