import { createServer, type Server } from "node:http";
import { mkdtempSync, readFileSync, readdirSync, statSync, writeFileSync, chmodSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { main, registry } from "../src/sync/cli.js";
import { ConfigError, parseConfig } from "../src/sync/config.js";
import type { Connector } from "../src/sync/connector.js";
import { runOnce } from "../src/sync/run.js";

let dir: string;
let hub: Server;
let hubUrl: string;
let received: { auth: string | undefined; body: any }[];
let respond: (n: number) => number;
let calls: number;

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "vsync-"));
  received = [];
  calls = 0;
  respond = () => 200;
  hub = createServer((req, res) => {
    let b = "";
    req.on("data", (d) => (b += d));
    req.on("end", () => {
      received.push({ auth: req.headers.authorization, body: JSON.parse(b) });
      res.statusCode = respond(++calls);
      res.setHeader("content-type", "application/json");
      res.end("{}");
    });
  });
  await new Promise<void>((r) => hub.listen(0, "127.0.0.1", r));
  hubUrl = `http://127.0.0.1:${(hub.address() as { port: number }).port}`;
});
afterEach(async () => {
  await new Promise((r) => hub.close(r));
  rmSync(dir, { recursive: true });
});

function fake(items: Record<string, string>, opts: { available?: boolean } = {}): Connector {
  return {
    name: "fake",
    format: "yogurt-md",
    available: async () => opts.available ?? true,
    list: async () => Object.keys(items).map((id) => ({ id, startedAt: null })),
    fetch: async (id) => ({ text: items[id]! }),
  };
}
const statePath = () => join(dir, "state", "state.json");
const lines: string[] = [];
const run = (cs: Connector[], extra: Partial<Parameters<typeof runOnce>[0]> = {}) => {
  lines.length = 0;
  return runOnce({ hubUrl, token: "vbs_secret", connectors: cs, statePath: statePath(), log: (l) => lines.push(l), ...extra });
};

describe("runOnce", () => {
  it("sends with the bearer token, then skips unchanged text", async () => {
    const c = fake({ a: "text A", b: "text B" });
    const r1 = await run([c]);
    expect(r1).toMatchObject({ exitCode: 0, sent: 2, unchanged: 0 });
    expect(received.map((x) => x.body)).toEqual([
      { format: "yogurt-md", source_id: "a", text: "text A" },
      { format: "yogurt-md", source_id: "b", text: "text B" },
    ]);
    expect(received[0]!.auth).toBe("Bearer vbs_secret");
    const r2 = await run([c]);
    expect(r2).toMatchObject({ sent: 0, unchanged: 2 });
    expect(received).toHaveLength(2);
    const r3 = await run([fake({ a: "text A edited", b: "text B" })]);
    expect(r3).toMatchObject({ sent: 1, unchanged: 1 });
  });

  it("logs one line per meeting and a summary, never text or token", async () => {
    await run([fake({ a: "SECRET WORDS" })]);
    expect(lines).toHaveLength(2);
    expect(lines.join("\n")).not.toMatch(/SECRET WORDS|vbs_secret/);
    expect(lines.at(-1)).toMatch(/sent 1, unchanged 0, failed 0, skipped connectors 0/);
  });

  it("401 stops at once with exit 2 and records nothing", async () => {
    respond = () => 401;
    const r = await run([fake({ a: "1", b: "2" })]);
    expect(r.exitCode).toBe(2);
    expect(received).toHaveLength(1);
    expect(lines.join("\n")).toContain("token rejected: create a new one on the admin page");
    expect(() => statSync(statePath())).toThrow();
  });

  it("5xx: keeps going, records only successes, retries next run, exit 1", async () => {
    respond = (n) => (n === 1 ? 503 : 200);
    const c = fake({ a: "1", b: "2" });
    const r1 = await run([c]);
    expect(r1).toMatchObject({ exitCode: 1, sent: 1, failed: 1 });
    respond = () => 200;
    const r2 = await run([c]);
    expect(r2).toMatchObject({ exitCode: 0, sent: 1, unchanged: 1 });
    expect(received.filter((x) => x.body.source_id === "a")).toHaveLength(2);
  });

  it("network error counts as failed and is retried", async () => {
    const r = await run([fake({ a: "1" })], { hubUrl: "http://127.0.0.1:1" });
    expect(r).toMatchObject({ exitCode: 1, failed: 1, sent: 0 });
  });

  it("state file is 0600, atomic (no temp left), holds hash and time", async () => {
    await run([fake({ a: "1" })], { now: () => new Date("2026-01-02T03:04:05Z") });
    expect(statSync(statePath()).mode & 0o777).toBe(0o600);
    expect(readdirSync(join(dir, "state"))).toEqual(["state.json"]);
    const s = JSON.parse(readFileSync(statePath(), "utf8"));
    const rec = Object.values(s)[0] as { sha256: string; sent_at: string };
    expect(rec.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(rec.sent_at).toBe("2026-01-02T03:04:05.000Z");
  });

  it("unavailable connector is skipped, others still run, exit 0", async () => {
    const r = await run([fake({ a: "1" }, { available: false }), { ...fake({ z: "9" }), name: "other" }]);
    expect(r).toMatchObject({ exitCode: 0, skipped: 1, sent: 1 });
    expect(lines.some((l) => l.includes("fake: not available"))).toBe(true);
  });

  it("dry-run sends nothing and writes no state", async () => {
    const r = await run([fake({ a: "1" })], { dryRun: true });
    expect(r).toMatchObject({ exitCode: 0, sent: 1 });
    expect(received).toHaveLength(0);
    expect(() => statSync(statePath())).toThrow();
    expect(lines.join("\n")).toContain("would send");
  });
});

describe("config and cli", () => {
  const good = { hub_url: "http://hub.example.test", token: "t", connectors: [{ type: "fake" }] };
  it("validates with plain messages", () => {
    expect(parseConfig(good).token).toBe("t");
    for (const bad of [null, {}, { ...good, hub_url: "ftp://x" }, { ...good, token: "" }, { ...good, connectors: [] }, { ...good, connectors: [{}] }]) {
      expect(() => parseConfig(bad)).toThrow(ConfigError);
    }
  });

  it("main runs with --config, warns on loose permissions, never prints the token", async () => {
    const cfg = join(dir, "c.json");
    writeFileSync(cfg, JSON.stringify({ ...good, hub_url: hubUrl, token: "vbs_tokenvalue" }));
    chmodSync(cfg, 0o644);
    registry.fake = () => fake({ a: "1" });
    const out: string[] = [];
    const code = await main(["run", "--once", "--config", cfg], { XDG_STATE_HOME: join(dir, "xs") }, (l) => out.push(l));
    delete registry.fake;
    expect(code).toBe(0);
    expect(out[0]).toMatch(/readable by other users/);
    expect(out.join("\n")).not.toContain("vbs_tokenvalue");
    expect(statSync(join(dir, "xs", "verbatim-sync", "state.json")).isFile()).toBe(true);
  });

  it("unknown connector type and missing file fail plainly with exit 2", async () => {
    const cfg = join(dir, "c.json");
    writeFileSync(cfg, JSON.stringify(good), { mode: 0o600 });
    const out: string[] = [];
    expect(await main(["run", "--once", "--config", cfg], {}, (l) => out.push(l))).toBe(2);
    expect(out[0]).toMatch(/unknown connector type "fake"/);
    expect(await main(["run", "--once", "--config", join(dir, "nope.json")], {}, (l) => out.push(l))).toBe(2);
    expect(await main(["nonsense"], {}, () => {})).toBe(64);
  });
});
