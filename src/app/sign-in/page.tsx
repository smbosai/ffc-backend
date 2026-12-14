import { connection } from "next/server";
import { sampleModeActive } from "@/lib/mode";
import SignInForm from "./SignInForm";

// The server decides whether this is sample-data mode, per request, so the developer note can never show on a real deploy.
export default async function SignInPage() {
  await connection();
  return <SignInForm sampleMode={sampleModeActive()} />;
}
