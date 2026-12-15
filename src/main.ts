import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { loadAppConfig, loadConfig } from "./config.js";
import { connect } from "./db/connect.js";
import { scanOnce, type ScanState } from "./scan.js";
import { createApp } from "./server.js";

const migrationsFolder = join(dirname(fileURLToPath(import.meta.url)), "..", "drizzle");

async function main(cmd: string | undefined): Promise<void> {
  if (cmd === "migrate") {
    const { db, close } = connect(process.env);
    loadConfig(process.env);
    await migrate(db, { migrationsFolder });
    await close();
    console.log("migrations applied");
  } else if (cmd === "scan") {
    const cfg = loadAppConfig();
    const { db, close } = connect(process.env);
    const counts = await scanOnce(cfg.transcriptsDir, db, cfg.machineName, new Map(), { log: console.error });
    await close();
    console.log(JSON.stringify(counts));
    if (counts.failed > 0) process.exitCode = 1;
  } else if (cmd === "serve") {
    const cfg = loadAppConfig();
    const { db } = connect(process.env);
    await migrate(db, { migrationsFolder });
    const state: ScanState = new Map();
    let running = false;
    const tick = async () => {
      if (running) return; // a slow share must not stack up scans
      running = true;
      try {
        const c = await scanOnce(cfg.transcriptsDir, db, cfg.machineName, state, { log: console.error });
        if (c.new || c.changed || c.failed) console.log(`scan: ${JSON.stringify(c)}`);
      } catch (err) {
        console.error(`scan failed: ${(err as Error).message}`);
      } finally {
        running = false;
      }
    };
    void tick();
    setInterval(tick, cfg.scanIntervalSeconds * 1000);
    serve({ fetch: createApp(db, { timezone: cfg.displayTimezone }).fetch, port: cfg.port });
    console.log(`listening on port ${cfg.port}`);
  } else {
    console.error("usage: verbatim <migrate|scan|serve>");
    process.exitCode = 2;
  }
}

main(process.argv[2]).catch((err) => {
  console.error((err as Error).message);
  process.exit(1);
});
