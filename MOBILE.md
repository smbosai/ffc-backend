# Mobile shell (Capacitor, iOS + Android)

A thin native wrapper that loads the **hosted** leads app. No web build is bundled: the app you ship updates when the
hosted site does. `mobile/www/index.html` is only a "not configured" page shown if no URL was set.
No binaries are built or submitted from this repo's CI/this workspace. No store submission.

## What is where
| Path | Purpose |
|---|---|
| `capacitor.config.ts` (repo root, where the CLI looks) | app id/name, `server.url`, splash settings. Native projects go to `mobile/ios`, `mobile/android`. |
| `mobile/www/` | placeholder `webDir` (not-configured page). |
| `mobile/assets/` | **placeholder** icon + splash (blue "F"). `node mobile/assets/make-placeholders.mjs` regenerates them. Replace with real artwork (`icon-only.png` 1024², `splash.png` / `splash-dark.png` 2732²) before any store build. |
| `src/lib/token-store.ts`, `src/components/TokenBoot.tsx` | bearer-token storage (see below). |
| `src/lib/push.ts` | push plumbing, **stub, disabled**. |

## Configuration (never hardcoded)
`FFC_LEADS_APP_URL=https://<hosted leads app>` (https origin only, no path). Read by `capacitor.config.ts` at `cap sync`
time. `cleartext` is off; `allowNavigation` is limited to that host. Unset = the shell shows the not-configured page.
Env names only here; the value is the hosted URL ffc-main/Carlos provide.

## Token storage
* Native shell: the bearer token is stored in the **iOS Keychain / Android Keystore** via `capacitor-secure-storage-plugin`
  (pinned `0.15.0`, MIT, ~300k weekly downloads, supports Capacitor 9). It is never written to `localStorage` in the shell
  (any stale web copy is deleted at startup).
* Browser: unchanged, `localStorage` (the web fallback keeps working with no native code).
* `getToken()` stays synchronous for the app: `TokenBoot` loads the stored token once before any screen renders.
* Known caveats for security review: (1) Android Auto Backup can copy app data; set `android:allowBackup="false"`
  (or exclude the plugin's preferences file) in `mobile/android/app/src/main/AndroidManifest.xml` after `cap add android`.
  (2) The token is also held in JS memory while the app runs. (3) On sign-out or a 401 the token is removed from the keystore.
  (4) Because the shell loads a remote origin, XSS on the hosted site could read the token through the bridge: keep the
  CSP (`src/proxy.ts`) strict. (5) Lost/reinstalled app = sign in again; Keychain items can survive an iOS reinstall, so
  sign-out clears them explicitly.

## Push notifications (stubbed, NOT enabled)
Nothing registers with APNs/FCM or asks for permission. `src/lib/push.ts` is a flag-guarded placeholder
(`NEXT_PUBLIC_FFC_PUSH`, default off). Enabling later needs an Apple Developer account (APNs key), a Firebase project
(`google-services.json`), `@capacitor/push-notifications` pinned exactly, and a device-token endpoint + sender. Do it as
its own reviewed milestone.

## Build steps (on a developer machine; not done here)
Prereqs: Node (same as the web app), **iOS**: macOS + Xcode + CocoaPods (Apple Developer account for devices/TestFlight).
**Android**: Android Studio + JDK 21 + Android SDK.
```bash
npm ci
export FFC_LEADS_APP_URL=https://<hosted leads app>
npm run cap:add:ios        # once (macOS)        -> mobile/ios
npm run cap:add:android    # once                -> mobile/android
npm run cap:assets         # after real artwork is in mobile/assets
npm run cap:sync           # every time the URL, plugins or config change
npx cap open ios           # Xcode: set Team + bundle id, Run
npx cap open android       # Android Studio: Run
```
Commit the generated `mobile/ios` and `mobile/android` once they have been reviewed (Capacitor treats them as source;
they are git-ignored for now so this workspace stays small). Before any store work: confirm the app id
(`com.faultfreeclaims.leads` is a placeholder) and app name, replace artwork, set `allowBackup`, add privacy details.

## Server requirement
The hosted site must be reachable over https and send sensible CSP/cookie settings; the app authenticates with the
bearer token from `/api/v1`, so no cookies are needed inside the shell.

## Checked here
`npx cap add android` + `npx cap sync android` succeed with the config (generated output removed); the CLI finds the
secure-storage plugin; `http://` URLs are rejected. Not run: Gradle/Xcode builds, devices, emulators.
