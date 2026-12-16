#!/usr/bin/env node
import { realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ConfigError, defaultConfigPath, defaultStatePath, loadConfig } from "./config.js";
import type { Connector, ConnectorFactory } from "./connector.js";
import { runOnce } from "./run.js";

/** Connector types known to this build. Step 5 registers "yogurt-mcp" here. */
export const registry: Record<string, ConnectorFactory> = {};

const USAGE = "usage: verbatim-sync run --once [--dry-run] [--config <file>]";

export async function main(argv: string[], env = process.env, log: (l: string) => void = console.log): Promise<number> {
  const [cmd, ...rest] = argv;
  const flags = new Set(rest.filter((a) => a.startsWith("--")));
  const ci = rest.indexOf("--config");
  const configPath = ci >= 0 ? rest[ci + 1] : undefined;
  if (cmd !== "run" || !flags.has("--once") || (ci >= 0 && !configPath)) {
    log(USAGE);
    return 64;
  }
  try {
    const cfg = loadConfig(configPath ?? defaultConfigPath(env), log);
    const connectors: Connector[] = cfg.connectors.map((k) => {
      const make = registry[k.type];
      if (!make) throw new ConfigError(`config: unknown connector type "${k.type}"`);
      return make(k);
    });
    const r = await runOnce({
      hubUrl: cfg.hub_url,
      token: cfg.token,
      connectors,
      statePath: defaultStatePath(env),
      dryRun: flags.has("--dry-run"),
      log,
    });
    return r.exitCode;
  } catch (e) {
    if (e instanceof ConfigError) {
      log(e.message);
      return 2;
    }
    throw e;
  }
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main(process.argv.slice(2)).then((c) => process.exit(c));
}
