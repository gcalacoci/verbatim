import type { Connector } from "./connector.js";
import { loadState, saveState, sha256, stateKey } from "./state.js";

export interface RunOptions {
  hubUrl: string;
  token: string;
  connectors: Connector[];
  statePath: string;
  dryRun?: boolean;
  log: (line: string) => void;
  fetchImpl?: typeof fetch;
  now?: () => Date;
}

export interface RunResult {
  /** 0 ok, 1 some item failed, 2 token rejected. */
  exitCode: 0 | 1 | 2;
  sent: number;
  unchanged: number;
  failed: number;
  skipped: number;
}

export async function runOnce(o: RunOptions): Promise<RunResult> {
  const doFetch = o.fetchImpl ?? fetch;
  const now = o.now ?? (() => new Date());
  const url = `${o.hubUrl.replace(/\/+$/, "")}/api/v1/meetings`;
  const state = loadState(o.statePath);
  const r: RunResult = { exitCode: 0, sent: 0, unchanged: 0, failed: 0, skipped: 0 };
  const summary = () =>
    o.log(`summary: ${o.dryRun ? "would send" : "sent"} ${r.sent}, unchanged ${r.unchanged}, failed ${r.failed}, skipped connectors ${r.skipped}`);

  for (const c of o.connectors) {
    if (!(await safe(() => c.available(), false))) {
      o.log(`${c.name}: not available, skipped`);
      r.skipped++;
      continue;
    }
    let items: { id: string; startedAt: string | null }[];
    try {
      items = await c.list();
    } catch (e) {
      o.log(`${c.name}: list failed (${errName(e)})`);
      r.failed++;
      r.exitCode = 1;
      continue;
    }
    for (const it of items) {
      let text: string;
      try {
        text = (await c.fetch(it.id)).text;
      } catch (e) {
        o.log(`${c.name}: ${it.id}: fetch failed (${errName(e)})`);
        r.failed++;
        r.exitCode = 1;
        continue;
      }
      const hash = sha256(text);
      const key = stateKey(c.name, it.id);
      if (state[key]?.sha256 === hash) {
        r.unchanged++;
        continue;
      }
      if (o.dryRun) {
        o.log(`${c.name}: ${it.id}: would send`);
        r.sent++;
        continue;
      }
      let res: Response;
      try {
        res = await doFetch(url, {
          method: "POST",
          headers: { "content-type": "application/json", authorization: `Bearer ${o.token}` },
          body: JSON.stringify({ format: c.format, source_id: it.id, text }),
        });
      } catch (e) {
        o.log(`${c.name}: ${it.id}: network error (${errName(e)}), will retry next run`);
        r.failed++;
        r.exitCode = 1;
        continue;
      }
      if (res.status === 401) {
        o.log("token rejected: create a new one on the admin page");
        r.exitCode = 2;
        summary();
        return r;
      }
      if (res.status !== 200) {
        o.log(`${c.name}: ${it.id}: hub answered ${res.status}, not recorded`);
        r.failed++;
        r.exitCode = 1;
        continue;
      }
      state[key] = { sha256: hash, sent_at: now().toISOString() };
      saveState(o.statePath, state);
      o.log(`${c.name}: ${it.id}: sent`);
      r.sent++;
    }
  }
  summary();
  return r;
}

const errName = (e: unknown) => (e instanceof Error ? e.name : "error");

async function safe<T>(f: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await f();
  } catch {
    return fallback;
  }
}
