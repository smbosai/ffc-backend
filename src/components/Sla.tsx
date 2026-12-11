"use client";
import { createContext, useContext } from "react";
import type { Routing } from "@/lib/routing/router";

export const RoutingContext = createContext<Map<string, Routing>>(new Map());

const TONE = { green: "bg-emerald-100 text-emerald-900", amber: "bg-amber-100 text-amber-900", red: "bg-red-100 text-red-900" };
const tone = (sec: number) => (sec < 90 ? TONE.green : sec < 300 ? TONE.amber : TONE.red);
const span = (sec: number) => (sec < 1 ? "under 1 s" : sec < 90 ? `${Math.round(sec)} s` : sec < 5400 ? `${Math.round(sec / 60)} min` : `${Math.round(sec / 3600)} h`);
const WORDS: Record<string, string> = { self_reported_fault: "self-reported fault: staff to assess", firm_license_revoked: "taken back: firm license revoked", auto_assign_off: "automatic sending is off" };
const words = (s: string) => WORDS[s] ?? s.replaceAll("_", " ");

/** The 90-second clock: time from submit to assigned, or how long it has waited and why. Nothing for leads never routed. */
export function Sla({ id, now }: { id: string; now: number }) {
  const r = useContext(RoutingContext).get(id);
  if (!r) return null;
  const sec = ((r.assignedAt ? Date.parse(r.assignedAt) : now) - Date.parse(r.submittedAt)) / 1000;
  const why = r.reasons.length ? r.reasons.map(words).join(", ") : words(r.queue);
  const moved = r.reassigned ? ` · reassigned ${r.reassigned}×` : "";
  const opens = r.retryAt && new Date(r.retryAt).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });
  const text = opens ? `Waiting for firms to open – auto at ${opens}`
    : r.queue ? `Staff queue ${span(sec)} · ${why}${moved}`
    : r.assignedAt ? `Assigned in ${span(sec)} · ${r.firm}${r.acknowledgedAt ? " · acknowledged" : ""}${moved}` : `Routing ${span(sec)}`;
  return <span className={`mt-1 block w-fit max-w-full rounded-md px-1.5 py-0.5 text-xs font-medium ${opens ? TONE.amber : tone(sec)}`}>{text}</span>;
}
