import { createServer, type Server } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { adapterByFormat } from "../src/adapters/index.js";
import { yogurtMcp } from "../src/adapters/yogurtMcp.js";
import { meeting } from "../src/db/schema.js";
import { createApp } from "../src/server.js";
import { createSource } from "../src/sources.js";
import { main, registry } from "../src/sync/cli.js";
import { createYogurtMcp } from "../src/sync/connectors/yogurtMcp.js";
import { runOnce } from "../src/sync/run.js";
import { freshDb } from "./helpers.js";

// ---- a fake Yogurt MCP server: one JSON-RPC message per line on a unix socket ------------------
// Shapes are copied from Yogurt's own server code (list_meetings summary, get_meeting, get_transcript).

interface FakeMeeting {
  id: string;
  title: string;
  startMs: number;
  endMs: number;
  imported?: boolean;
  summary?: string | null;
  myNotes?: string;
}

const NOW = Date.parse("2026-03-20T12:00:00Z");
const HOUR = 3600_000;
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

function makeMeetings(count: number, stepHours = 2): FakeMeeting[] {
  return Array.from({ length: count }, (_, i) => ({
    id: uuid(i + 1),
    title: `Synthetic call ${i + 1}`,
    startMs: NOW - i * stepHours * HOUR,
    endMs: NOW - i * stepHours * HOUR + 30 * 60_000,
  }));
}

class FakeYogurt {
  meetings: FakeMeeting[] = [];
  aiApps = true;
  calls: { tool: string; args: any }[] = [];
  private server!: Server;

  constructor(readonly path: string) {}

  summary(m: FakeMeeting) {
    return {
      id: m.id,
      link: `yogurt://meeting/${m.id}`,
      title: m.title,
      start: new Date(m.startMs).toISOString(),
      end: new Date(m.endMs).toISOString(),
      people: ["Ann Example", "Bo Sample"],
      attendees: [
        { name: "Ann Example", email: "ann@example.com" },
        { name: "Bo Sample", email: null },
      ],
      app: "meet",
      recording: false,
      ...(m.imported ? { imported: true } : {}),
      folders: [{ id: "f1", name: "Work" }],
    };
  }
  rawMeeting(id: string): string {
    const m = this.meetings.find((x) => x.id === id)!;
    return JSON.stringify(
      { ...this.summary(m), calendar_event: null, suggested_folder: null, myNotes: m.myNotes ?? "Own note.\n\nSecond paragraph.", summary: m.summary === undefined ? "## Summary\n\n- point one\n" : m.summary },
      null,
      2,
    );
  }
  rawTranscript(id: string): string {
    const m = this.meetings.find((x) => x.id === id)!;
    return JSON.stringify(
      [
        { start_ms: 0, end_ms: 4200, speaker: "Ann Example", is_me: true, text: `Hello, this is ${m.title}.` },
        { start_ms: 4200, end_ms: 9000, speaker: "Them", is_me: false, text: "Line one.\nLine two." },
      ],
      null,
      2,
    );
  }

  private tool(name: string, a: any): { text: string; isError?: boolean } {
    if (!this.aiApps) return { text: "Yogurt has connecting AI apps turned off. The person can turn it on in Yogurt: Settings, AI apps.", isError: true };
    this.calls.push({ tool: name, args: a });
    if (name === "list_meetings") {
      const limit = typeof a.limit === "number" ? Math.min(100, a.limit) : 20;
      const before = a.before ? Date.parse(a.before) : undefined;
      const found = this.meetings
        .filter((m) => before === undefined || m.startMs < before)
        .sort((x, y) => y.startMs - x.startMs)
        .slice(0, limit);
      return { text: JSON.stringify(found.map((m) => this.summary(m)), null, 2) };
    }
    const m = this.meetings.find((x) => x.id === a.id);
    if (!m) return { text: `No meeting with id ${JSON.stringify(a.id ?? null)}. list_meetings or search gives the ids.`, isError: true };
    if (name === "get_meeting") return { text: this.rawMeeting(m.id) };
    if (name === "get_transcript") return { text: a.format === "lines" ? this.rawTranscript(m.id) : "[00:00] x: y" };
    return { text: `Yogurt has no tool called ${name}.`, isError: true };
  }

  async start() {
    this.server = createServer((sock) => {
      let buf = "";
      sock.setEncoding("utf8");
      sock.on("data", (chunk: string) => {
        buf += chunk;
        let i;
        while ((i = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, i).trim();
          buf = buf.slice(i + 1);
          if (!line) continue;
          const msg = JSON.parse(line);
          if (msg.id === undefined) continue;
          if (msg.method === "initialize") sock.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "yogurt" } } }) + "\n");
          else if (msg.method === "tools/call") {
            const r = this.tool(msg.params.name, msg.params.arguments ?? {});
            sock.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: r.text }], ...(r.isError ? { isError: true } : {}) } }) + "\n");
          } else sock.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32601, message: "no" } }) + "\n");
        }
      });
      sock.on("error", () => {});
    });
    await new Promise<void>((r) => this.server.listen(this.path, r));
  }
  async stop() {
    await new Promise((r) => this.server.close(r));
  }
}

let dir: string;
let yogurt: FakeYogurt;
const logs: string[] = [];
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), "vymcp-"));
  yogurt = new FakeYogurt(join(dir, "mcp.sock"));
  logs.length = 0;
  await yogurt.start();
});
afterEach(async () => {
  await yogurt.stop();
  rmSync(dir, { recursive: true });
});

const connector = (opts: Record<string, unknown> = {}) =>
  createYogurtMcp({ type: "yogurt-mcp", socket: yogurt.path, ...opts }, { log: (l) => logs.push(l), now: () => new Date(NOW) });

// ---- adapter -----------------------------------------------------------------------------------

describe("adapter yogurt-mcp", () => {
  const doc = (id: string) => JSON.stringify({ v: 1, meeting: yogurt.rawMeeting(id), transcript: yogurt.rawTranscript(id) });

  it("is registered under tool yogurt, format yogurt-mcp", () => {
    expect(adapterByFormat("yogurt-mcp")).toBe(yogurtMcp);
    expect(yogurtMcp.tool).toBe("yogurt");
    expect(yogurtMcp.format).toBe("yogurt-mcp");
  });

  it("parses Yogurt's own record into the common shape", () => {
    yogurt.meetings = makeMeetings(1);
    const id = yogurt.meetings[0]!.id;
    const p = yogurtMcp.parse(doc(id));
    expect(p.sourceId).toBe(id);
    expect(p.title).toBe("Synthetic call 1");
    expect(p.started_at).toBe("2026-03-20T12:00:00.000Z");
    expect(p.ended_at).toBe("2026-03-20T12:30:00.000Z");
    expect(p.attendees).toEqual(["Ann Example", "Bo Sample"]);
    expect(p.summary_md).toBe("## Summary\n\n- point one\n");
    expect(p.my_notes_md).toBe("Own note.\n\nSecond paragraph.");
    expect(p.transcript).toEqual([
      { speaker: "Ann Example", start_ms: 0, end_ms: 4200, text: "Hello, this is Synthetic call 1." },
      { speaker: "Them", start_ms: 4200, end_ms: 9000, text: "Line one.\nLine two." },
    ]);
  });

  it("a null summary becomes an empty string", () => {
    yogurt.meetings = [{ ...makeMeetings(1)[0]!, summary: null }];
    expect(yogurtMcp.parse(doc(yogurt.meetings[0]!.id)).summary_md).toBe("");
  });

  it("render returns the stored document byte for byte", () => {
    yogurt.meetings = makeMeetings(1);
    const t = doc(yogurt.meetings[0]!.id);
    expect(yogurtMcp.render(yogurtMcp.parse(t))).toBe(t);
    const odd = JSON.stringify({ v: 1, meeting: yogurt.rawMeeting(yogurt.meetings[0]!.id) + "  \n", transcript: "[]" });
    expect(yogurtMcp.render(yogurtMcp.parse(odd))).toBe(odd);
  });

  it("detect only accepts its own document; bad documents throw", () => {
    expect(yogurtMcp.detect("a.json", '{"v":1,"meeting":"{}","transcript":"[]"}')).toBe(true);
    expect(yogurtMcp.detect("a.md", "---\nyogurt-id: x\n---\n")).toBe(false);
    expect(() => yogurtMcp.parse("not json")).toThrow();
    expect(() => yogurtMcp.parse('{"v":2,"meeting":"{}","transcript":"[]"}')).toThrow();
  });
});

// ---- connector ---------------------------------------------------------------------------------

describe("connector yogurt-mcp: available", () => {
  it("true when the socket answers a read call", async () => {
    yogurt.meetings = makeMeetings(1);
    expect(await connector().available()).toBe(true);
  });
  it("false with a plain line when AI apps is off", async () => {
    yogurt.aiApps = false;
    expect(await connector().available()).toBe(false);
    expect(logs.join("\n")).toMatch(/turn it on in Yogurt Settings/i);
  });
  it("false when the socket is missing", async () => {
    await yogurt.stop();
    expect(await connector().available()).toBe(false);
    await yogurt.start();
  });
});

describe("connector yogurt-mcp: list", () => {
  it("pages with before (limit 100) back to the window, then stops", async () => {
    yogurt.meetings = makeMeetings(250);
    const items = await connector().list();
    expect(items).toHaveLength(169); // 14 days at one meeting per 2 hours, both ends included
    expect(items[0]).toEqual({ id: uuid(1), startedAt: "2026-03-20T12:00:00.000Z" });
    expect(items.at(-1)!.id).toBe(uuid(169));
    const lists = yogurt.calls.filter((c) => c.tool === "list_meetings");
    expect(lists).toHaveLength(2);
    expect(lists[0]!.args.limit).toBe(100);
    expect(lists[0]!.args.before).toBeUndefined();
    expect(lists[1]!.args.before).toBe(new Date(NOW - 99 * 2 * HOUR).toISOString());
  });

  it("window_days narrows the window", async () => {
    yogurt.meetings = makeMeetings(250);
    expect(await connector({ window_days: 1 }).list()).toHaveLength(13);
  });

  it("all pages to the end", async () => {
    yogurt.meetings = makeMeetings(250);
    const items = await connector({ all: true }).list();
    expect(items).toHaveLength(250);
    expect(new Set(items.map((i) => i.id)).size).toBe(250);
    expect(yogurt.calls.filter((c) => c.tool === "list_meetings")).toHaveLength(3);
  });

  it("skips meetings Yogurt marks imported", async () => {
    yogurt.meetings = makeMeetings(5);
    yogurt.meetings[1]!.imported = true;
    yogurt.meetings[3]!.imported = true;
    expect((await connector().list()).map((i) => i.id)).toEqual([uuid(1), uuid(3), uuid(5)]);
  });
});

describe("connector yogurt-mcp: fetch", () => {
  it("returns the document with both replies exactly as received", async () => {
    yogurt.meetings = makeMeetings(2);
    const id = uuid(2);
    const { text } = await connector().fetch(id);
    expect(text).toBe(JSON.stringify({ v: 1, meeting: yogurt.rawMeeting(id), transcript: yogurt.rawTranscript(id) }));
    expect(Object.keys(JSON.parse(text))).toEqual(["v", "meeting", "transcript"]);
    expect(yogurt.calls.filter((c) => c.tool === "get_transcript")[0]!.args).toEqual({ id, format: "lines" });
  });
  it("throws when Yogurt refuses", async () => {
    await expect(connector().fetch(uuid(99))).rejects.toThrow();
  });
});

describe("cli", () => {
  it("registers yogurt-mcp and passes --all as an option", () => {
    expect(registry["yogurt-mcp"]).toBeTypeOf("function");
  });

  it("run --once --all hands all:true to the connector", async () => {
    const { writeFileSync } = await import("node:fs");
    const cfg = join(dir, "c.json");
    writeFileSync(cfg, JSON.stringify({ hub_url: "http://hub.example.test", token: "t", connectors: [{ type: "yogurt-mcp", socket: yogurt.path, window_days: 3 }] }), { mode: 0o600 });
    const seen: Record<string, unknown>[] = [];
    const orig = registry["yogurt-mcp"]!;
    registry["yogurt-mcp"] = (o, l) => (seen.push(o), orig(o, l));
    const env = { XDG_STATE_HOME: join(dir, "xs") };
    await main(["run", "--once", "--dry-run", "--config", cfg], env, () => {});
    await main(["run", "--once", "--dry-run", "--all", "--config", cfg], env, () => {});
    registry["yogurt-mcp"] = orig;
    expect(seen[0]!.all).toBeUndefined();
    expect(seen[1]).toMatchObject({ all: true, window_days: 3 });
  });
});

// ---- end to end: connector -> core -> hub endpoint ----------------------------------------------

describe("end to end", () => {
  let db: Awaited<ReturnType<typeof freshDb>>;
  let app: ReturnType<typeof createApp>;
  beforeAll(async () => {
    db = await freshDb();
    app = createApp(db);
  });

  it("a Yogurt meeting lands in the hub as format yogurt-mcp", async () => {
    await db.execute(sql`truncate meeting_version, meeting, source, sessions, invites, settings, users cascade`);
    const { token } = await createSource(db, { tool: "yogurt", machine: "desk-a", person: "Ann Example" });
    yogurt.meetings = makeMeetings(3);
    yogurt.meetings[2]!.imported = true;
    const c = connector();
    expect(c.format).toBe("yogurt-mcp");
    const fetchImpl = ((u: string, init: RequestInit) => app.request(new URL(u).pathname, init)) as unknown as typeof fetch;
    const r = await runOnce({ hubUrl: "http://hub.example.test", token, connectors: [c], statePath: join(dir, "state.json"), log: (l) => logs.push(l), fetchImpl });
    expect(r).toMatchObject({ exitCode: 0, sent: 2, failed: 0 });
    const rows = await db.select().from(meeting).where(eq(meeting.format, "yogurt-mcp"));
    expect(rows.map((x) => x.sourceId).sort()).toEqual([uuid(1), uuid(2)]);
    const row = rows.find((x) => x.sourceId === uuid(1))!;
    expect(row.title).toBe("Synthetic call 1");
    expect(row.roundTripOk).toBe(true);
    expect(row.sourceText).toBe(JSON.stringify({ v: 1, meeting: yogurt.rawMeeting(uuid(1)), transcript: yogurt.rawTranscript(uuid(1)) }));
    expect(row.sourceMachine).toBe("desk-a");
    // second run: nothing changed, nothing sent
    const r2 = await runOnce({ hubUrl: "http://hub.example.test", token, connectors: [connector()], statePath: join(dir, "state.json"), log: () => {}, fetchImpl });
    expect(r2).toMatchObject({ sent: 0, unchanged: 2 });
  });
});
