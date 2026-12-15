import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { loadConfig } from "../config.js";
import * as schema from "./schema.js";

/** Open the configured Postgres (DATABASE_URL or VERBATIM_CONFIG). Any Postgres 14+ works. */
export function connect(env: Record<string, string | undefined> = process.env) {
  const client = postgres(loadConfig(env).databaseUrl);
  return { db: drizzle(client, { schema }), close: () => client.end() };
}
