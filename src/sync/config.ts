import { statSync } from "node:fs";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export interface SyncConfig {
  hub_url: string;
  token: string;
  connectors: ({ type: string } & Record<string, unknown>)[];
}

export class ConfigError extends Error {}

export function defaultConfigPath(env = process.env): string {
  return join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "verbatim-sync", "config.json");
}

export function defaultStatePath(env = process.env): string {
  return join(env.XDG_STATE_HOME || join(homedir(), ".local", "state"), "verbatim-sync", "state.json");
}

export function parseConfig(raw: unknown): SyncConfig {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new ConfigError("config must be a JSON object");
  const c = raw as Record<string, unknown>;
  if (typeof c.hub_url !== "string" || !c.hub_url) throw new ConfigError("config: hub_url is required");
  let url: URL;
  try {
    url = new URL(c.hub_url);
  } catch {
    throw new ConfigError("config: hub_url is not a valid URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new ConfigError("config: hub_url must start with http:// or https://");
  if (typeof c.token !== "string" || !c.token.trim()) throw new ConfigError("config: token is required");
  if (!Array.isArray(c.connectors) || c.connectors.length === 0) throw new ConfigError("config: connectors must be a non-empty list");
  for (const [i, k] of c.connectors.entries()) {
    if (!k || typeof k !== "object" || typeof (k as { type?: unknown }).type !== "string" || !(k as { type: string }).type) {
      throw new ConfigError(`config: connectors[${i}] needs a "type"`);
    }
  }
  return { hub_url: c.hub_url, token: c.token, connectors: c.connectors as SyncConfig["connectors"] };
}

/** Reads and validates the config file. `warn` gets one line when the file is group or world readable. */
export function loadConfig(path: string, warn: (line: string) => void): SyncConfig {
  let text: string;
  try {
    const mode = statSync(path).mode & 0o777;
    if (mode & 0o077) warn(`warning: ${path} is readable by other users (mode ${mode.toString(8)}); run chmod 600 on it`);
    text = readFileSync(path, "utf8");
  } catch {
    throw new ConfigError(`cannot read config file ${path}`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ConfigError(`config file ${path} is not valid JSON`);
  }
  return parseConfig(raw);
}
