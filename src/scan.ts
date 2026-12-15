import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import type { Adapter } from "./adapters/types.js";
import { yogurt } from "./adapters/yogurt.js";
import { ingestFile, type Db } from "./ingest.js";

export interface ScanCounts {
  seen: number;
  new: number;
  changed: number;
  unchanged: number;
  failed: number;
}

/** Per-path size and mtime from the last scan. `ignored` marks files no adapter recognised. */
export type ScanState = Map<string, { size: number; mtimeMs: number; ignored: boolean }>;

export interface ScanOptions {
  adapters?: Adapter[];
  log?: (msg: string) => void;
  /** Top-level subfolder names that are each one machine. Files elsewhere use the default machine. */
  machineFolders?: string[];
}

function* walk(dir: string, log: (m: string) => void): Generator<string> {
  let entries;
  try {
    entries = readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    log(`cannot read folder ${dir}: ${(err as Error).message}`);
    return;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* walk(p, log);
    else if (e.isFile()) yield p;
  }
}

/**
 * One pass over the folder. The folder may be a network share, so there is no file watching:
 * the caller polls. A file whose size and mtime match the last pass is skipped without reading;
 * otherwise it is read and ingest compares the content hash, so nothing is written for the same
 * content. A file that fails is logged and counted; the run goes on. Files that disappear are
 * left alone: their meetings stay.
 */
export async function scanOnce(
  dir: string,
  db: Db,
  machine: string,
  state: ScanState = new Map(),
  opts: ScanOptions = {},
): Promise<ScanCounts> {
  const adapters = opts.adapters ?? [yogurt];
  const log = opts.log ?? (() => {});
  const folders = new Set(opts.machineFolders ?? []);
  const counts: ScanCounts = { seen: 0, new: 0, changed: 0, unchanged: 0, failed: 0 };

  for (const path of walk(dir, log)) {
    const name = relative(dir, path);
    const top = name.split(sep)[0]!;
    const fileMachine = name.includes(sep) && folders.has(top) ? top : machine;
    try {
      const st = statSync(path);
      const prev = state.get(path);
      if (prev && prev.size === st.size && prev.mtimeMs === st.mtimeMs) {
        if (!prev.ignored) {
          counts.seen++;
          counts.unchanged++;
        }
        continue;
      }
      const text = readFileSync(path, "utf8");
      if (!adapters.some((a) => a.detect(name, text))) {
        state.set(path, { size: st.size, mtimeMs: st.mtimeMs, ignored: true });
        continue;
      }
      counts.seen++;
      const r = await ingestFile({ name, text }, db, fileMachine, { adapters });
      state.set(path, { size: st.size, mtimeMs: st.mtimeMs, ignored: false });
      if (r.status === "inserted") counts.new++;
      else if (r.status === "updated") counts.changed++;
      else counts.unchanged++;
    } catch (err) {
      counts.failed++;
      log(`failed ${name}: ${(err as Error).message}`);
    }
  }
  return counts;
}
