import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../src/db/schema.js";

export const FIXTURE_DIR = join(import.meta.dirname, "fixtures");

export function fixtureNames(): string[] {
  return readdirSync(FIXTURE_DIR).filter((n) => n.endsWith(".md")).sort();
}

export function readFixture(name: string): string {
  return readFileSync(join(FIXTURE_DIR, name), "utf8");
}

export async function freshDb() {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  await migrate(db, { migrationsFolder: join(import.meta.dirname, "..", "drizzle") });
  return db;
}
