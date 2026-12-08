// Push notifications: PLUMBING ONLY, NOT ENABLED. Nothing here registers with APNs/FCM or asks for permission.
// To turn on later (needs Carlos's OK + Apple/Firebase accounts, see MOBILE.md): add @capacitor/push-notifications
// pinned exactly, set NEXT_PUBLIC_FFC_PUSH=1, implement `register` below, and add a device-token endpoint under /api/v1.
export const pushEnabled = () => process.env.NEXT_PUBLIC_FFC_PUSH === "1";

export async function registerForPush(): Promise<"disabled" | "not_implemented"> {
  if (!pushEnabled()) return "disabled";
  return "not_implemented";
}
