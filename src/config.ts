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
