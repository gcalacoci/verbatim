// Demo server for looking at the page: PGlite in memory, the synthetic fixtures ingested, PORT from env.
// Run with `npm run demo`. ?theme=dark|light works only here.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { serve } from "@hono/node-server";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "../src/db/schema.js";
import { ingestFile } from "../src/ingest.js";
import { createApp } from "../src/server.js";

const root = join(import.meta.dirname, "..");
const fixtures = join(root, "tests", "fixtures");

const db = drizzle(new PGlite(), { schema });
await migrate(db, { migrationsFolder: join(root, "drizzle") });

const names = readdirSync(fixtures).filter((n) => n.endsWith(".md")).sort();
let i = 0;
for (const n of names) {
  const day = String(10 + Math.floor(i / 2)).padStart(2, "0");
  const hour = String(9 + (i % 2) * 5).padStart(2, "0");
  const stem = n.replace(/\.md$/, "").replace(/-/g, " ");
  await ingestFile({ name: `2026-12-${day} ${hour}-30 ${stem}.md`, text: readFileSync(join(fixtures, n), "utf8") }, db, "demo");
  i++;
}

const port = Number(process.env.PORT ?? 3000);
serve({ fetch: createApp(db, { timezone: process.env.DISPLAY_TIMEZONE ?? "UTC", demo: true }).fetch, port });
console.log(`demo on http://localhost:${port} (${names.length} meetings)`);
