import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.js";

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
