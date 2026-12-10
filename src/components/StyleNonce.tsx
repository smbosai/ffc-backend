"use client";
import { setNonce } from "get-nonce";

/** Radix (scroll lock in dialogs and sheets) injects a <style> element; hand it this request's CSP nonce. */
export default function StyleNonce({ nonce }: { nonce: string }) {
  if (typeof window !== "undefined" && nonce) setNonce(nonce);
  return null;
}
