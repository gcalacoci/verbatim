import { createHash, randomBytes, scrypt, timingSafeEqual } from "node:crypto";
import { and, eq, gt, isNull, lt, sql } from "drizzle-orm";
import type { Db } from "./ingest.js";
import { invites, sessions, settings, users } from "./db/schema.js";

/** Accounts, passwords, sessions and invites. No HTTP in here; every function takes the time as an argument. */

export const MIN_PASSWORD = 10;
const MAX_PASSWORD = 1024;
export const MAX_FAILED_LOGINS = 5;
export const LOCK_MINUTES = 15;
export const INVITE_DAYS = 7;
export const OPEN_WINDOW_HOURS = 24;

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

// ---- passwords --------------------------------------------------------------------------------

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

function derive(password: string, salt: Buffer, N: number, r: number, p: number, keylen: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password.normalize("NFKC"), salt, keylen, { N, r, p }, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

/** "scrypt$N$r$p$salt$hash", salt and hash in base64. A random salt per call. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const key = await derive(password, salt, SCRYPT.N, SCRYPT.r, SCRYPT.p, SCRYPT.keylen);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64")}$${key.toString("base64")}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const [alg, n, r, p, salt, hash] = stored.split("$");
  if (alg !== "scrypt" || !n || !r || !p || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64");
  try {
    const key = await derive(password, Buffer.from(salt, "base64"), Number(n), Number(r), Number(p), expected.length);
    return key.length === expected.length && timingSafeEqual(key, expected);
  } catch {
    return false;
  }
}

let dummyHash: Promise<string> | undefined;
/** Checked when the username does not exist, so a wrong name and a wrong password take the same time. */
function burnTime(password: string): Promise<boolean> {
  dummyHash ??= hashPassword("not-a-real-password");
  return dummyHash.then((h) => verifyPassword(password, h)).then(() => false);
}

/** An error message, or null when the password is acceptable. */
export function passwordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD) return `The password must be at least ${MIN_PASSWORD} characters.`;
  if (password.length > MAX_PASSWORD) return "The password is too long.";
  return null;
}

/** The lower-cased username, or null when it does not fit 3 to 40 of a-z, 0-9, dot, dash, underscore. */
export function normalizeUsername(raw: string): string | null {
  const u = raw.trim().toLowerCase();
  return /^[a-z0-9][a-z0-9._-]{2,39}$/.test(u) ? u : null;
}

// ---- tokens -----------------------------------------------------------------------------------

export const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
export const newToken = () => randomBytes(32).toString("base64url");

/** The CSRF token for a logged-in session: derived from the secret session token, so no extra storage. */
export const csrfFor = (sessionToken: string) => sha256(`csrf:${sessionToken}`);

export function sameSecret(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const x = createHash("sha256").update(a).digest();
  const y = createHash("sha256").update(b).digest();
  return timingSafeEqual(x, y);
}

// ---- registration -----------------------------------------------------------------------------

export type RegisterMode = "first" | "window" | "invite" | "closed";

async function registrationOpenUntil(db: Db): Promise<Date | null> {
  const [row] = await db.select().from(settings).where(eq(settings.id, 1));
  return row?.registrationOpenUntil ?? null;
}

export async function userCount(db: Db): Promise<number> {
  const [row] = await db.select({ n: sql<number>`count(*)::int` }).from(users);
  return row?.n ?? 0;
}

/** Who may register right now: the first user, anyone in an open window, someone with a valid invite, or nobody. */
export async function registerMode(db: Db, now: Date, inviteToken?: string): Promise<RegisterMode> {
  if ((await userCount(db)) === 0) return "first";
  const until = await registrationOpenUntil(db);
  if (until && until > now) return "window";
  if (inviteToken) {
    const [inv] = await db
      .select({ h: invites.tokenHash })
      .from(invites)
      .where(and(eq(invites.tokenHash, sha256(inviteToken)), isNull(invites.usedAt), gt(invites.expiresAt, now)));
    if (inv) return "invite";
  }
  return "closed";
}

export type RegisterResult = { ok: true; userId: string; isAdmin: boolean } | { ok: false; error: string; closed?: boolean };

export async function registerUser(
  db: Db,
  input: { username: string; password: string; inviteToken?: string },
  now: Date,
): Promise<RegisterResult> {
  const username = normalizeUsername(input.username);
  if (!username) return { ok: false, error: "The username must be 3 to 40 characters: letters, digits, dot, dash or underscore." };
  const bad = passwordProblem(input.password);
  if (bad) return { ok: false, error: bad };
  const hash = await hashPassword(input.password);

  return db.transaction(async (tx): Promise<RegisterResult> => {
    await tx.execute(sql`select pg_advisory_xact_lock(7345001)`); // two first registrations cannot both become admin
    const mode = await registerMode(tx, now, input.inviteToken);
    if (mode === "closed") return { ok: false, error: "Registration is closed.", closed: true };
    const [taken] = await tx.select({ id: users.id }).from(users).where(eq(users.username, username));
    if (taken) return { ok: false, error: "That username is taken." };
    const [created] = await tx
      .insert(users)
      .values({ username, passwordHash: hash, isAdmin: mode === "first", createdAt: now })
      .returning({ id: users.id });
    const userId = created!.id;
    if (mode === "invite") {
      const used = await tx
        .update(invites)
        .set({ usedBy: userId, usedAt: now })
        .where(and(eq(invites.tokenHash, sha256(input.inviteToken ?? "")), isNull(invites.usedAt), gt(invites.expiresAt, now)))
        .returning({ h: invites.tokenHash });
      if (used.length !== 1) throw new Error("invite already used");
    }
    return { ok: true, userId, isAdmin: mode === "first" };
  }).catch((err: Error) => {
    if (err.message === "invite already used") return { ok: false, error: "Registration is closed.", closed: true } as const;
    throw err;
  });
}

/** Returns the one-time token; only its hash is stored. */
export async function createInvite(db: Db, adminId: string, now: Date): Promise<string> {
  const token = newToken();
  await db.insert(invites).values({
    tokenHash: sha256(token),
    createdBy: adminId,
    createdAt: now,
    expiresAt: new Date(now.getTime() + INVITE_DAYS * DAY),
  });
  return token;
}

export async function setRegistrationWindow(db: Db, until: Date | null): Promise<void> {
  await db
    .insert(settings)
    .values({ id: 1, registrationOpenUntil: until })
    .onConflictDoUpdate({ target: settings.id, set: { registrationOpenUntil: until } });
}

export const openRegistration = (db: Db, now: Date) => setRegistrationWindow(db, new Date(now.getTime() + OPEN_WINDOW_HOURS * HOUR));

// ---- login and sessions -----------------------------------------------------------------------

export type LoginResult =
  | { ok: true; token: string; expiresAt: Date }
  | { ok: false; reason: "bad" }
  | { ok: false; reason: "locked"; minutes: number };

export async function createSession(db: Db, userId: string, now: Date, days: number): Promise<{ token: string; expiresAt: Date }> {
  const token = newToken();
  const expiresAt = new Date(now.getTime() + days * DAY);
  await db.insert(sessions).values({ id: sha256(token), userId, createdAt: now, expiresAt });
  return { token, expiresAt };
}

export async function login(db: Db, rawUsername: string, password: string, now: Date, days: number): Promise<LoginResult> {
  const username = rawUsername.trim().toLowerCase();
  const [u] = await db.select().from(users).where(eq(users.username, username));
  if (!u) {
    await burnTime(password);
    return { ok: false, reason: "bad" };
  }
  if (u.lockedUntil && u.lockedUntil > now) {
    return { ok: false, reason: "locked", minutes: Math.max(1, Math.ceil((u.lockedUntil.getTime() - now.getTime()) / MINUTE)) };
  }
  if (!(await verifyPassword(password, u.passwordHash))) {
    const lockUntil = new Date(now.getTime() + LOCK_MINUTES * MINUTE);
    await db
      .update(users)
      .set({
        failedLogins: sql`case when ${users.failedLogins} + 1 >= ${MAX_FAILED_LOGINS} then 0 else ${users.failedLogins} + 1 end`,
        lockedUntil: sql`case when ${users.failedLogins} + 1 >= ${MAX_FAILED_LOGINS} then ${lockUntil.toISOString()}::timestamptz else ${users.lockedUntil} end`,
      })
      .where(eq(users.id, u.id));
    return { ok: false, reason: "bad" };
  }
  await db.update(users).set({ failedLogins: 0, lockedUntil: null }).where(eq(users.id, u.id));
  await db.delete(sessions).where(lt(sessions.expiresAt, now)); // expired rows are cleaned on login
  const s = await createSession(db, u.id, now, days);
  return { ok: true, ...s };
}

export interface SessionUser {
  id: string;
  username: string;
  isAdmin: boolean;
}

/** The user behind a session cookie value, or null when unknown or expired. */
export async function findSession(db: Db, token: string, now: Date): Promise<SessionUser | null> {
  const [row] = await db
    .select({ id: users.id, username: users.username, isAdmin: users.isAdmin })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(and(eq(sessions.id, sha256(token)), gt(sessions.expiresAt, now)));
  return row ?? null;
}

export async function deleteSession(db: Db, token: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.id, sha256(token)));
}

// ---- admin and command line -------------------------------------------------------------------

export async function listUsers(db: Db) {
  return db
    .select({
      username: users.username,
      isAdmin: users.isAdmin,
      createdAt: users.createdAt,
      lockedUntil: users.lockedUntil,
    })
    .from(users)
    .orderBy(users.createdAt, users.username);
}

/** Sets a new password, clears the lockout and ends the user's sessions. False when the user does not exist. */
export async function resetPassword(db: Db, rawUsername: string, password: string): Promise<boolean> {
  const bad = passwordProblem(password);
  if (bad) throw new Error(bad);
  const hash = await hashPassword(password);
  const rows = await db
    .update(users)
    .set({ passwordHash: hash, failedLogins: 0, lockedUntil: null })
    .where(eq(users.username, rawUsername.trim().toLowerCase()))
    .returning({ id: users.id });
  if (rows.length === 0) return false;
  await db.delete(sessions).where(eq(sessions.userId, rows[0]!.id));
  return true;
}
