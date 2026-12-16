import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { defaultConfigPath, defaultStatePath, loadConfig } from "../src/sync/config.js";
import { saveState } from "../src/sync/state.js";
import { createYogurtMcp, defaultSocketPath, resolveEndpoint } from "../src/sync/connectors/yogurtMcp.js";

const PIPE = "\\\\.\\pipe\\yogurt-mcp-0123abcdef";
const WIN = { platform: "win32" as const, home: "C:\\Users\\someone" };

describe("yogurt-mcp endpoint per platform", () => {
  it("linux keeps the unix socket in the profile", () => {
    const env = { XDG_CONFIG_HOME: "/xdg" };
    expect(defaultSocketPath(env)).toBe("/xdg/Yogurt/mcp.sock");
    expect(resolveEndpoint({}, { platform: "linux", env })).toBe("/xdg/Yogurt/mcp.sock");
  });

  it("the socket option wins, a socket path or a pipe path", () => {
    const readFile = () => {
      throw new Error("must not read");
    };
    expect(resolveEndpoint({ socket: "/x/y.sock" }, { platform: "linux", env: {}, readFile })).toBe("/x/y.sock");
    expect(resolveEndpoint({ socket: PIPE }, { ...WIN, env: {}, readFile })).toBe(PIPE);
  });

  it("windows reads the pipe name from mcp.pipe in %APPDATA%\\Yogurt", () => {
    const seen: string[] = [];
    const readFile = (p: string) => (seen.push(p), `${PIPE}\r\n`);
    expect(resolveEndpoint({}, { ...WIN, env: { APPDATA: "C:\\Users\\someone\\AppData\\Roaming" }, readFile })).toBe(PIPE);
    expect(seen).toEqual(["C:\\Users\\someone\\AppData\\Roaming\\Yogurt\\mcp.pipe"]);
  });

  it("windows honours YOGURT_USER_DATA and falls back to home AppData\\Roaming", () => {
    const seen: string[] = [];
    const readFile = (p: string) => (seen.push(p), PIPE);
    resolveEndpoint({}, { ...WIN, env: { YOGURT_USER_DATA: "D:\\profile" }, readFile });
    resolveEndpoint({}, { ...WIN, env: {}, readFile });
    expect(seen).toEqual(["D:\\profile\\mcp.pipe", "C:\\Users\\someone\\AppData\\Roaming\\Yogurt\\mcp.pipe"]);
  });

  it("windows: missing, unreadable or foreign file content means no endpoint", () => {
    for (const readFile of [
      () => {
        throw Object.assign(new Error("x"), { code: "ENOENT" });
      },
      () => {
        throw Object.assign(new Error("x"), { code: "EACCES" });
      },
      () => "",
      () => "\\\\.\\pipe\\other-app-1",
      () => "C:\\somewhere\\else",
    ]) {
      expect(resolveEndpoint({}, { ...WIN, env: { APPDATA: "C:\\A" }, readFile })).toBeNull();
    }
  });

  it("available() on windows without a pipe file logs the plain line and returns false", async () => {
    const logs: string[] = [];
    const c = createYogurtMcp(
      { type: "yogurt-mcp" },
      {
        log: (l) => logs.push(l),
        platform: "win32",
        env: { APPDATA: "C:\\A" },
        readFile: () => {
          throw Object.assign(new Error("x"), { code: "ENOENT" });
        },
      },
    );
    expect(await c.available()).toBe(false);
    expect(logs).toEqual(["yogurt-mcp: Yogurt is not running (no MCP socket)"]);
  });
});

describe("sync paths and modes without POSIX", () => {
  let dir: string;
  beforeEach(() => void (dir = mkdtempSync(join(tmpdir(), "vsync-plat-"))));
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it("windows defaults: %APPDATA% config, %LOCALAPPDATA% state", () => {
    const env = { APPDATA: "C:\\U\\AppData\\Roaming", LOCALAPPDATA: "C:\\U\\AppData\\Local" };
    expect(defaultConfigPath(env, "win32", WIN.home)).toBe("C:\\U\\AppData\\Roaming\\verbatim-sync\\config.json");
    expect(defaultStatePath(env, "win32", WIN.home)).toBe("C:\\U\\AppData\\Local\\verbatim-sync\\state.json");
  });

  it("windows defaults fall back to the home folder, and XDG still wins when set", () => {
    expect(defaultConfigPath({}, "win32", WIN.home)).toBe("C:\\Users\\someone\\AppData\\Roaming\\verbatim-sync\\config.json");
    expect(defaultStatePath({}, "win32", WIN.home)).toBe("C:\\Users\\someone\\AppData\\Local\\verbatim-sync\\state.json");
    expect(defaultConfigPath({ XDG_CONFIG_HOME: "C:\\x" }, "win32", WIN.home)).toBe("C:\\x\\verbatim-sync\\config.json");
  });

  it("linux defaults unchanged", () => {
    expect(defaultConfigPath({ XDG_CONFIG_HOME: "/c" }, "linux", "/h")).toBe("/c/verbatim-sync/config.json");
    expect(defaultStatePath({}, "linux", "/h")).toBe("/h/.local/state/verbatim-sync/state.json");
  });

  const cfg = { hub_url: "https://hub.example.com", token: "t", connectors: [{ type: "fake" }] };

  it("loose file mode warns on linux, not on win32", () => {
    const p = join(dir, "c.json");
    writeFileSync(p, JSON.stringify(cfg));
    chmodSync(p, 0o644);
    const a: string[] = [];
    loadConfig(p, (l) => a.push(l), "linux");
    expect(a).toHaveLength(1);
    const b: string[] = [];
    loadConfig(p, (l) => b.push(l), "win32");
    expect(b).toEqual([]);
  });

  it("saveState asks for 0600 on linux and passes no mode on win32", () => {
    const p = join(dir, "s", "state.json");
    saveState(p, { a: { sha256: "x", sent_at: "y" } }, "linux");
    expect(statSync(p).mode & 0o777).toBe(0o600);
    const q = join(dir, "t", "state.json");
    const calls: unknown[] = [];
    saveState(q, {}, "win32", { writeFileSync: ((f: string, d: string, o?: unknown) => (calls.push(o), writeFileSync(f, d))) as typeof writeFileSync });
    expect(calls).toEqual([undefined]);
    expect(readFileSync(q, "utf8")).toBe("{}");
  });
});
