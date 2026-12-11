// One firm's terms in Postgres. TENANT ISOLATION: everything is reached through termsRepo(db, attorneyId). The rules are
// the sample-data ones (../billing/terms), except that the signed-case fee is always refused with a database.
import { and, asc, eq } from "drizzle-orm";
import * as schema from "../../db/schema";
import { noticeReason, parseTerms, textHash, termsText, type Terms } from "../billing/terms";
import { ALWAYS_CREDITED } from "../billing/reasons";
import type { Db } from "./firm";

const { attorneys, auditEvents, firmTerms, termsAcceptances } = schema;
const day = (now: number) => new Date(now).toISOString().slice(0, 10);

export function termsRepo(db: Db, attorneyId: string) {
  const history = async (on: Db = db): Promise<(Terms & { textHash: string; renderedText: string })[]> =>
    (await on.select().from(firmTerms).where(eq(firmTerms.attorneyId, attorneyId)).orderBy(asc(firmTerms.version))).map((r) => ({
      ...r.fields, attorneyId, version: r.version, createdAt: r.createdAt.toISOString(), createdBy: r.createdBy,
      alwaysCredited: r.alwaysCredited, textHash: r.textHash, renderedText: r.renderedText,
    }));
  const acceptance = async (version: number) =>
    (await db.select().from(termsAcceptances).where(and(eq(termsAcceptances.attorneyId, attorneyId), eq(termsAcceptances.version, version))))[0] ?? null;
  const inForce = async (now = Date.now()) => (await history()).filter((t) => t.effectiveOn <= day(now)).at(-1) ?? null;

  return {
    history: () => history(),
    inForce,
    acceptance,
    /** May this firm be sent new leads? The version in force today must be accepted. No version = no. */
    async acceptedVersion(now = Date.now()): Promise<number | null> {
      const t = await inForce(now);
      return t && (await acceptance(t.version)) ? t.version : null;
    },
    /** A new version. Returns the version number, or an error code. The firm row lock makes the numbering safe. */
    publish: (body: Record<string, unknown>, by: string, now = Date.now()) =>
      db.transaction(async (t) => {
        const tx = t as unknown as Db;
        const [firm] = await tx.select({ id: attorneys.id }).from(attorneys).where(eq(attorneys.id, attorneyId)).for("update");
        if (!firm) return "no_firm";
        const old = await history(tx);
        const input = parseTerms(body, attorneyId, now, old, false);
        if (typeof input === "string") return input;
        const version = (old.at(-1)?.version ?? 0) + 1;
        const full = { ...input, version, alwaysCredited: [...ALWAYS_CREDITED] };
        await tx.insert(firmTerms).values({ attorneyId, version, effectiveOn: input.effectiveOn, fields: input, alwaysCredited: full.alwaysCredited, renderedText: termsText(full), textHash: textHash(full), createdBy: by });
        const reason = noticeReason(body);
        await tx.insert(auditEvents).values({ leadId: null, actor: by, action: "billing.terms_published", detail: { attorneyId, version: String(version), effectiveOn: input.effectiveOn, leadFee: String(input.leadFeeCents), signedFee: "0", monthlyFee: String(input.monthlyFeeCents), ...(reason ? { shortNoticeReason: reason } : {}) } });
        return version;
      }),
    /** The owner accepts exactly the text they were shown. The caller has checked they are this firm's owner. */
    async accept(version: number, shownHash: string, who: { memberId: string; ip: string; userAgent: string }, now = Date.now()): Promise<"ok" | "not_found" | "changed" | "already"> {
      const all = await history();
      const t = all.find((x) => x.version === version);
      if (!t || version < (all.filter((x) => x.effectiveOn <= day(now)).at(-1)?.version ?? 1)) return "not_found";
      if (t.textHash !== shownHash) return "changed";
      return db.transaction(async (tx) => {
        const done = await tx.insert(termsAcceptances).values({ attorneyId, version, memberId: who.memberId, ip: who.ip.slice(0, 64), userAgent: who.userAgent.slice(0, 300), textHash: t.textHash }).onConflictDoNothing().returning({ version: termsAcceptances.version });
        if (!done.length) return "already" as const;
        await tx.insert(auditEvents).values({ leadId: null, actor: `practice:${who.memberId}`, action: "billing.terms_accepted", detail: { attorneyId, version: String(version) } });
        return "ok" as const;
      });
    },
  };
}
