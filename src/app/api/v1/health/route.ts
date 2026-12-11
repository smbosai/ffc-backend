import { sql } from "drizzle-orm";
import { db } from "@/db";
import { usingDatabase } from "@/lib/mode";
import { beatState, dailyCronsOnly } from "@/lib/ops/state";
import { json, unavailable } from "@/lib/session";

// For an outside uptime monitor: no sign-in, no data, only up or down. 503 when something needs a person.
let cache: { at: number; body: Record<string, unknown>; status: number } | null = null; // so hammering it costs no queries

async function check() {
  const build = process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ?? "local";
  if (unavailable()) return { status: 503, body: { ok: false, db: "none", build } };
  let database: "ok" | "down" | "none" = "none";
  if (usingDatabase()) database = await Promise.race([
    db().execute(sql`select 1`).then(() => "ok" as const, () => "down" as const),
    new Promise<"down">((done) => setTimeout(() => done("down"), 3000).unref?.()),
  ]);
  const state = (n: "sweep" | "ops") => beatState(n).catch(() => "unknown" as const);
  const sweeper = await state("sweep"), checks = await state("ops");
  const daily = dailyCronsOnly();
  const ok = database !== "down" && (daily || (sweeper !== "stalled" && checks !== "stalled"));
  return { status: ok ? 200 : 503, body: { ok, db: database, sweeper, checks, build, ...(daily ? { warning: "cron: daily-only plan" } : {}) } };
}

export async function GET() {
  if (!cache || Date.now() - cache.at > 10_000) cache = { at: Date.now(), ...(await check()) };
  return json(cache.body, cache.status);
}
