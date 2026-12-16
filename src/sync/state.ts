import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export interface SentRecord {
  sha256: string;
  sent_at: string;
}
export type SyncState = Record<string, SentRecord>;

export const sha256 = (text: string) => createHash("sha256").update(text).digest("hex");
export const stateKey = (connector: string, id: string) => `${connector}\u0000${id}`;

export function loadState(path: string): SyncState {
  try {
    const raw = JSON.parse(readFileSync(path, "utf8"));
    return raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as SyncState) : {};
  } catch {
    return {};
  }
}

/** Temp file in the same folder, mode 0600 (not on Windows), then rename: a crash never leaves half a file. */
export function saveState(
  path: string,
  state: SyncState,
  platform: string = process.platform,
  io: { writeFileSync: typeof writeFileSync } = { writeFileSync },
): void {
  const posixModes = platform !== "win32"; // no POSIX modes on Windows
  mkdirSync(dirname(path), posixModes ? { recursive: true, mode: 0o700 } : { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  const body = JSON.stringify(state, null, 1);
  if (posixModes) io.writeFileSync(tmp, body, { mode: 0o600 });
  else io.writeFileSync(tmp, body);
  renameSync(tmp, path);
}
