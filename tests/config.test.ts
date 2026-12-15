import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadAppConfig, loadConfig } from "../src/config.js";

function tmpConfig(content: string): string {
  const p = join(mkdtempSync(join(tmpdir(), "verbatim-cfg-")), "config.json");
  writeFileSync(p, content);
  return p;
}

describe("loadConfig", () => {
  it("reads DATABASE_URL from the environment", () => {
    expect(loadConfig({ DATABASE_URL: "postgres://u:p@example.com/v" }).databaseUrl).toBe(
      "postgres://u:p@example.com/v",
    );
  });

  it("falls back to the file named by VERBATIM_CONFIG", () => {
    const p = tmpConfig('{"databaseUrl": "postgres://file.example.com/v"}');
    expect(loadConfig({ VERBATIM_CONFIG: p }).databaseUrl).toBe("postgres://file.example.com/v");
  });

  it("prefers the environment over the file", () => {
    const p = tmpConfig('{"databaseUrl": "postgres://file.example.com/v"}');
    expect(loadConfig({ DATABASE_URL: "postgres://env.example.com/v", VERBATIM_CONFIG: p }).databaseUrl).toBe(
      "postgres://env.example.com/v",
    );
  });

  it("errors clearly when nothing is set", () => {
    expect(() => loadConfig({})).toThrow(/DATABASE_URL.*VERBATIM_CONFIG/s);
  });

  it("errors clearly when the config file is missing", () => {
    expect(() => loadConfig({ VERBATIM_CONFIG: "/nonexistent/verbatim.json" })).toThrow(/VERBATIM_CONFIG/);
  });

  it("errors clearly on invalid JSON", () => {
    expect(() => loadConfig({ VERBATIM_CONFIG: tmpConfig("{nope") })).toThrow(/not valid JSON/);
  });

  it("errors clearly when databaseUrl is absent from the file", () => {
    expect(() => loadConfig({ VERBATIM_CONFIG: tmpConfig("{}") })).toThrow(/databaseUrl/);
  });
});

describe("loadAppConfig", () => {
  const base = { DATABASE_URL: "postgres://u@example.com/v", TRANSCRIPTS_DIR: "/data/in", MACHINE_NAME: "machine-a" };

  it("reads the required values and applies defaults", () => {
    const c = loadAppConfig(base);
    expect(c).toMatchObject({
      databaseUrl: "postgres://u@example.com/v",
      transcriptsDir: "/data/in",
      machineName: "machine-a",
      port: 3000,
      scanIntervalSeconds: 60,
      displayTimezone: "UTC",
    });
  });

  it("reads MACHINE_FOLDERS from env or the file, empty by default, and rejects bad names", () => {
    expect(loadAppConfig(base).machineFolders).toEqual([]);
    expect(loadAppConfig({ ...base, MACHINE_FOLDERS: "desk-b, desk_c" }).machineFolders).toEqual(["desk-b", "desk_c"]);
    const file = tmpConfig('{"databaseUrl":"postgres://f@example.com/v","transcriptsDir":"/f/in","machineName":"m","machineFolders":"desk-b"}');
    expect(loadAppConfig({ VERBATIM_CONFIG: file }).machineFolders).toEqual(["desk-b"]);
    expect(() => loadAppConfig({ ...base, MACHINE_FOLDERS: "desk-b,../x" })).toThrow(/MACHINE_FOLDERS/);
    expect(() => loadAppConfig({ ...base, MACHINE_FOLDERS: "a b" })).toThrow(/bad folder name/);
  });

  it("reads PORT and SCAN_INTERVAL_SECONDS", () => {
    const c = loadAppConfig({ ...base, PORT: "8080", SCAN_INTERVAL_SECONDS: "5" });
    expect(c.port).toBe(8080);
    expect(c.scanIntervalSeconds).toBe(5);
  });

  it("falls back to the JSON file for each value, env first", () => {
    const p = tmpConfig(
      '{"databaseUrl":"postgres://f@example.com/v","transcriptsDir":"/f/in","machineName":"from-file","port":4000,"scanIntervalSeconds":9}',
    );
    const c = loadAppConfig({ VERBATIM_CONFIG: p, MACHINE_NAME: "from-env" });
    expect(c).toMatchObject({ transcriptsDir: "/f/in", machineName: "from-env", port: 4000, scanIntervalSeconds: 9 });
  });

  it("requires TRANSCRIPTS_DIR and MACHINE_NAME", () => {
    expect(() => loadAppConfig({ DATABASE_URL: base.DATABASE_URL, MACHINE_NAME: "m" })).toThrow(/TRANSCRIPTS_DIR/);
    expect(() => loadAppConfig({ DATABASE_URL: base.DATABASE_URL, TRANSCRIPTS_DIR: "/x" })).toThrow(/MACHINE_NAME/);
  });

  it("rejects a bad port or interval", () => {
    expect(() => loadAppConfig({ ...base, PORT: "abc" })).toThrow(/PORT/);
    expect(() => loadAppConfig({ ...base, SCAN_INTERVAL_SECONDS: "0" })).toThrow(/SCAN_INTERVAL_SECONDS/);
  });

  it("reads DISPLAY_TIMEZONE from the environment or the file, and rejects an unknown zone", () => {
    expect(loadAppConfig({ ...base, DISPLAY_TIMEZONE: "Europe/Rome" }).displayTimezone).toBe("Europe/Rome");
    const p = tmpConfig('{"databaseUrl":"postgres://f@example.com/v","displayTimezone":"Asia/Tokyo"}');
    expect(loadAppConfig({ VERBATIM_CONFIG: p, TRANSCRIPTS_DIR: "/x", MACHINE_NAME: "m" }).displayTimezone).toBe("Asia/Tokyo");
    expect(() => loadAppConfig({ ...base, DISPLAY_TIMEZONE: "Mars/Olympus" })).toThrow(/DISPLAY_TIMEZONE/);
  });

  it("reads COOKIE_SECURE (default true) and SESSION_DAYS (default 30), env first, then the file", () => {
    expect(loadAppConfig(base)).toMatchObject({ cookieSecure: true, sessionDays: 30 });
    expect(loadAppConfig({ ...base, COOKIE_SECURE: "false", SESSION_DAYS: "7" })).toMatchObject({ cookieSecure: false, sessionDays: 7 });
    const p = tmpConfig('{"databaseUrl":"postgres://f@example.com/v","cookieSecure":false,"sessionDays":3}');
    const fromFile = { VERBATIM_CONFIG: p, TRANSCRIPTS_DIR: "/x", MACHINE_NAME: "m" };
    expect(loadAppConfig(fromFile)).toMatchObject({ cookieSecure: false, sessionDays: 3 });
    expect(loadAppConfig({ ...fromFile, COOKIE_SECURE: "true" }).cookieSecure).toBe(true);
    expect(() => loadAppConfig({ ...base, COOKIE_SECURE: "maybe" })).toThrow(/COOKIE_SECURE/);
    expect(() => loadAppConfig({ ...base, SESSION_DAYS: "0" })).toThrow(/SESSION_DAYS/);
    expect(() => loadAppConfig({ ...base, SESSION_DAYS: "999" })).toThrow(/SESSION_DAYS/);
  });
});

describe("readPassword", () => {
  it("takes the first line of piped input and drops the line ending", async () => {
    const { Readable } = await import("node:stream");
    const { readPassword } = await import("../src/prompt.js");
    const input = Readable.from(["new-password-123\r\nignored\n"]) as unknown as NodeJS.ReadStream;
    expect(await readPassword("x", input)).toBe("new-password-123");
  });
});
