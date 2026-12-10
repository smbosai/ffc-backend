"use client";
import { setNonce } from "get-nonce";

/**
 * Radix (scroll lock in dialogs and sheets) injects a <style> element; hand it this page's CSP nonce.
 * Read from a script tag's .nonce property, so the value is never copied into the page data.
 */
export default function StyleNonce() {
  if (typeof document !== "undefined") {
    const nonce = document.querySelector<HTMLScriptElement>("script[nonce]")?.nonce;
    if (nonce) setNonce(nonce);
  }
  return null;
}
