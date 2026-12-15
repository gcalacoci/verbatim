import { defineConfig } from "drizzle-kit";

// Used only to generate SQL migrations from the schema; no database host here.
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema.ts",
  out: "./drizzle",
});
