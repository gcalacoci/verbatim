import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import { loadAppConfig, loadConfig } from "./config.js";
import { listUsers, resetPassword } from "./auth.js";
import { connect } from "./db/connect.js";
import { readPassword } from "./prompt.js";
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
    const dir = cfg.transcriptsDir;
    if (!dir) {
      console.error("scan needs TRANSCRIPTS_DIR, which is not set (the folder import is optional).");
      process.exitCode = 1;
      return;
    }
    const { db, close } = connect(process.env);
    const counts = await scanOnce(dir, db, cfg.machineName, new Map(), { log: console.error });
    await close();
    console.log(JSON.stringify(counts));
    if (counts.failed > 0) process.exitCode = 1;
  } else if (cmd === "serve") {
    const cfg = loadAppConfig();
    const { db } = connect(process.env);
    await migrate(db, { migrationsFolder });
    const dir = cfg.transcriptsDir;
    if (dir) startScanLoop(dir);
    else console.log("folder scan off (TRANSCRIPTS_DIR not set)");
    function startScanLoop(dir: string): void {
    const state: ScanState = new Map();
    let running = false;
    const tick = async () => {
      if (running) return; // a slow share must not stack up scans
      running = true;
      try {
        const c = await scanOnce(dir, db, cfg.machineName, state, { log: console.error });
        if (c.new || c.changed || c.failed) console.log(`scan: ${JSON.stringify(c)}`);
      } catch (err) {
        console.error(`scan failed: ${(err as Error).message}`);
      } finally {
        running = false;
      }
    };
    void tick();
    setInterval(tick, cfg.scanIntervalSeconds * 1000);
    }
    serve({ fetch: createApp(db, { timezone: cfg.displayTimezone, cookieSecure: cfg.cookieSecure, sessionDays: cfg.sessionDays }).fetch, port: cfg.port });
    console.log(`listening on port ${cfg.port}`);
  } else if (cmd === "list-users") {
    loadConfig(process.env);
    const { db, close } = connect(process.env);
    try {
      for (const u of await listUsers(db)) {
        const locked = u.lockedUntil && u.lockedUntil > new Date() ? ` locked until ${u.lockedUntil.toISOString()}` : "";
        console.log(`${u.username}\t${u.isAdmin ? "admin" : "user"}\t${u.createdAt.toISOString()}${locked}`);
      }
    } finally {
      await close();
    }
  } else if (cmd === "reset-password") {
    const name = process.argv[3];
    if (!name) {
      console.error("usage: verbatim reset-password <username>   (the new password is read from stdin)");
      process.exitCode = 2;
      return;
    }
    loadConfig(process.env);
    const password = await readPassword("New password: ");
    const { db, close } = connect(process.env);
    try {
      if (await resetPassword(db, name, password)) console.log(`password reset for ${name.trim().toLowerCase()}; lockout cleared`);
      else {
        console.error(`no such user: ${name}`);
        process.exitCode = 1;
      }
    } finally {
      await close();
    }
  } else {
    console.error("usage: verbatim <migrate|scan|serve|list-users|reset-password <username>>");
    process.exitCode = 2;
  }
}

main(process.argv[2]).catch((err) => {
  console.error((err as Error).message);
  process.exit(1);
});
