import { readFileSync } from "node:fs";

export interface Config {
  databaseUrl: string;
}

type Env = Record<string, string | undefined>;

/**
 * The database connection comes from DATABASE_URL, else from the JSON file named by
 * VERBATIM_CONFIG ({"databaseUrl": "..."}). Nothing about the host lives in code.
 */
export function loadConfig(env: Env = process.env): Config {
  const fromEnv = env.DATABASE_URL?.trim();
  if (fromEnv) return { databaseUrl: fromEnv };

  const path = env.VERBATIM_CONFIG?.trim();
  if (!path) {
    throw new Error(
      "No database configured: set DATABASE_URL, or set VERBATIM_CONFIG to a JSON file containing {\"databaseUrl\": \"...\"}.",
    );
  }

  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (err) {
    throw new Error(`VERBATIM_CONFIG points to a file that cannot be read (${path}): ${(err as Error).message}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error(`VERBATIM_CONFIG file ${path} is not valid JSON.`);
  }

  const url = (parsed as { databaseUrl?: unknown } | null)?.databaseUrl;
  if (typeof url !== "string" || !url.trim()) {
    throw new Error(`VERBATIM_CONFIG file ${path} has no "databaseUrl" string.`);
  }
  return { databaseUrl: url.trim() };
}

export interface AppConfig extends Config {
  transcriptsDir: string;
  /** Stored as source_machine on every meeting this process ingests. */
  machineName: string;
  /** Top-level subfolders of transcriptsDir that are each one machine; a file under one is stored with that folder name. */
  machineFolders: string[];
  port: number;
  scanIntervalSeconds: number;
  /** IANA zone the web page shows dates and times in. */
  displayTimezone: string;
  /** Secure flag on the login cookies. */
  cookieSecure: boolean;
  /** How long a login lasts. */
  sessionDays: number;
}

function readConfigFile(env: Env): Record<string, unknown> {
  const path = env.VERBATIM_CONFIG?.trim();
  if (!path) return {};
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {}; // loadConfig reports unreadable or invalid files with a clear message
  }
}

function pick(env: Env, envKey: string, file: Record<string, unknown>, fileKey: string): string | undefined {
  const fromEnv = env[envKey]?.trim();
  if (fromEnv) return fromEnv;
  const v = file[fileKey];
  return v === undefined || v === null || v === "" ? undefined : String(v).trim();
}

function positiveInt(raw: string | undefined, name: string, fallback: number): number {
  if (raw === undefined) return fallback;
  if (!/^\d+$/.test(raw) || Number(raw) < 1) throw new Error(`${name} must be a positive whole number, got "${raw}".`);
  return Number(raw);
}

const FOLDER_NAME = /^[A-Za-z0-9_-]+$/;

function parseMachineFolders(raw: string | undefined): string[] {
  if (!raw) return [];
  const names = raw.split(",").map((n) => n.trim()).filter(Boolean);
  for (const n of names) {
    if (!FOLDER_NAME.test(n)) {
      throw new Error(`MACHINE_FOLDERS has a bad folder name "${n}": use letters, digits, dash and underscore only.`);
    }
  }
  return [...new Set(names)];
}

/**
 * Everything scan and serve need: the database (see loadConfig), TRANSCRIPTS_DIR, MACHINE_NAME,
 * PORT (default 3000), SCAN_INTERVAL_SECONDS (default 60), DISPLAY_TIMEZONE (default UTC),
 * MACHINE_FOLDERS (comma-separated subfolder names, default none), COOKIE_SECURE (default true) and SESSION_DAYS (default 30, at most 365).
 * Environment first, then the VERBATIM_CONFIG file keys transcriptsDir, machineName, machineFolders, port,
 * scanIntervalSeconds, displayTimezone, cookieSecure, sessionDays.
 */
export function loadAppConfig(env: Env = process.env): AppConfig {
  const base = loadConfig(env);
  const file = readConfigFile(env);
  const transcriptsDir = pick(env, "TRANSCRIPTS_DIR", file, "transcriptsDir");
  if (!transcriptsDir) throw new Error("TRANSCRIPTS_DIR is not set (or \"transcriptsDir\" in the VERBATIM_CONFIG file).");
  const machineName = pick(env, "MACHINE_NAME", file, "machineName");
  if (!machineName) throw new Error("MACHINE_NAME is not set (or \"machineName\" in the VERBATIM_CONFIG file).");
  const displayTimezone = pick(env, "DISPLAY_TIMEZONE", file, "displayTimezone") ?? "UTC";
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone: displayTimezone });
  } catch {
    throw new Error(`DISPLAY_TIMEZONE "${displayTimezone}" is not a known time zone (use a name like Europe/Rome).`);
  }
  const secureRaw = pick(env, "COOKIE_SECURE", file, "cookieSecure")?.toLowerCase();
  if (secureRaw !== undefined && !["true", "false", "1", "0"].includes(secureRaw)) {
    throw new Error(`COOKIE_SECURE must be true or false, got "${secureRaw}".`);
  }
  const sessionDays = positiveInt(pick(env, "SESSION_DAYS", file, "sessionDays"), "SESSION_DAYS", 30);
  if (sessionDays > 365) throw new Error(`SESSION_DAYS must be 365 or less, got "${sessionDays}".`);
  return {
    ...base,
    displayTimezone,
    cookieSecure: secureRaw === undefined ? true : secureRaw === "true" || secureRaw === "1",
    sessionDays,
    transcriptsDir,
    machineName,
    machineFolders: parseMachineFolders(pick(env, "MACHINE_FOLDERS", file, "machineFolders")),
    port: positiveInt(pick(env, "PORT", file, "port"), "PORT", 3000),
    scanIntervalSeconds: positiveInt(pick(env, "SCAN_INTERVAL_SECONDS", file, "scanIntervalSeconds"), "SCAN_INTERVAL_SECONDS", 60),
  };
}
