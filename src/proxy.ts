import { NextRequest, NextResponse } from "next/server";
import { devNoAuth } from "@/lib/mode";

// Security headers + per-request CSP nonce (see node_modules/next/dist/docs/app/guides/content-security-policy.md).
// The token sits in localStorage until the Capacitor shell uses secure storage, so a strict CSP
// (no inline/3rd-party script) is the main XSS mitigation.
export function proxy(request: NextRequest) {
  if (request.nextUrl.pathname === "/sign-in" && devNoAuth()) return NextResponse.redirect(new URL("/", request.url));
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const dev = process.env.NODE_ENV === "development";
  const csp = [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    // Dev only: Next's dev overlay uses inline styles; a nonce would make browsers ignore 'unsafe-inline'.
    dev ? "style-src 'self' 'unsafe-inline'" : `style-src 'self' 'nonce-${nonce}'`,
    // style="" attributes (shadcn sidebar/sheet widths and positions). Attributes cannot run script; <style> elements
    // still need the nonce above. Dev already allows inline styles, and adding this there would change nothing.
    ...(dev ? [] : ["style-src-attr 'unsafe-inline'"]),
    "img-src 'self' blob: data:",
    "font-src 'self'",
    `connect-src 'self'${dev ? " ws: wss:" : ""}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(dev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);

  const res = NextResponse.next({ request: { headers: requestHeaders } });
  res.headers.set("Content-Security-Policy", csp);
  res.headers.set("Strict-Transport-Security", "max-age=63072000; includeSubDomains");
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("Referrer-Policy", "no-referrer");
  res.headers.set("Permissions-Policy", "camera=(), microphone=(), geolocation=(), payment=()");
  res.headers.set("X-Frame-Options", "DENY");
  return res;
}

export const config = {
  matcher: [{ source: "/((?!_next/static|_next/image|favicon.ico|icon.svg).*)" }],
};
