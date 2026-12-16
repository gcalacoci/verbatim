import { randomBytes } from "node:crypto";
import { and, asc, eq, isNull } from "drizzle-orm";
import { sha256 } from "./auth.js";
import { source } from "./db/schema.js";
import type { Db } from "./ingest.js";

/** Sources: a tool on a machine for a person, with a revocable token. Only the sha256 of a token is stored. */

export type Source = typeof source.$inferSelect;

export const newSourceToken = () => `vbs_${randomBytes(32).toString("base64url")}`;

export async function createSource(db: Db, input: { tool: string; machine: string; person: string }): Promise<{ source: Source; token: string }> {
  const token = newSourceToken();
  const [row] = await db
    .insert(source)
    .values({ tool: input.tool.trim(), machine: input.machine.trim(), person: input.person.trim(), tokenHash: sha256(token) })
    .returning();
  return { source: row!, token };
}

/** Replaces the hash, so the old token stops working at once. Also clears a revocation. */
export async function issueToken(db: Db, id: string): Promise<string> {
  const token = newSourceToken();
  const rows = await db.update(source).set({ tokenHash: sha256(token), revokedAt: null }).where(eq(source.id, id)).returning({ id: source.id });
  if (rows.length === 0) throw new Error("unknown source");
  return token;
}

export async function revokeSource(db: Db, id: string, now: Date = new Date()): Promise<void> {
  await db.update(source).set({ revokedAt: now }).where(eq(source.id, id));
}

export async function listSources(db: Db): Promise<Source[]> {
  return db.select().from(source).orderBy(asc(source.tool), asc(source.machine), asc(source.person));
}

/** The source behind a token, or null when unknown or revoked. Stamps last_seen_at. */
export async function authenticateSource(db: Db, token: string, now: Date = new Date()): Promise<Source | null> {
  if (!token) return null;
  const rows = await db
    .update(source)
    .set({ lastSeenAt: now })
    .where(and(eq(source.tokenHash, sha256(token)), isNull(source.revokedAt)))
    .returning();
  return rows[0] ?? null;
}
