import { createConnection } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Connector } from "../connector.js";

/**
 * Reads meetings from a running Yogurt over its local MCP socket (one JSON-RPC message per line,
 * no helper, never launches Yogurt). The text sent to the hub is Yogurt's own record: the raw
 * get_meeting and get_transcript replies, wrapped in the yogurt-mcp document.
 */

export interface YogurtMcpDeps {
  log?: (line: string) => void;
  now?: () => Date;
}

const PAGE = 100;
const DAY = 86_400_000;
const TIMEOUT_MS = 15_000;

export function defaultSocketPath(env = process.env): string {
  return join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "Yogurt", "mcp.sock");
}

class ToolError extends Error {}

function callOnce(socket: string, id: number, method: string, params: unknown): Promise<any> {
  return new Promise((resolve, reject) => {
    const sock = createConnection(socket);
    let buf = "";
    let done = false;
    const finish = (f: () => void) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      sock.destroy();
      f();
    };
    const timer = setTimeout(() => finish(() => reject(new Error("timeout"))), TIMEOUT_MS);
    sock.setEncoding("utf8");
    sock.on("connect", () => sock.write(JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n"));
    sock.on("data", (chunk: string) => {
      buf += chunk;
      const i = buf.indexOf("\n");
      if (i < 0) return;
      try {
        const msg = JSON.parse(buf.slice(0, i));
        finish(() => (msg.error ? reject(new ToolError(String(msg.error.message ?? "error"))) : resolve(msg.result)));
      } catch {
        finish(() => reject(new Error("bad reply")));
      }
    });
    sock.on("error", (e) => finish(() => reject(e)));
    sock.on("close", () => finish(() => reject(new Error("closed"))));
  });
}

export function createYogurtMcp(options: Record<string, unknown>, deps: YogurtMcpDeps = {}): Connector {
  const log = deps.log ?? console.log;
  const now = deps.now ?? (() => new Date());
  const socket = typeof options.socket === "string" && options.socket ? options.socket : defaultSocketPath();
  const windowDays = typeof options.window_days === "number" && options.window_days > 0 ? options.window_days : 14;
  const all = options.all === true;
  let nextId = 1;

  /** The text of a tool reply, exactly as Yogurt sent it. */
  async function tool(name: string, args: Record<string, unknown>): Promise<string> {
    const result = await callOnce(socket, nextId++, "tools/call", { name, arguments: args });
    const text = result?.content?.[0]?.text;
    if (typeof text !== "string") throw new Error(`${name}: reply has no text`);
    if (result.isError) throw new ToolError(text);
    return text;
  }

  return {
    name: "yogurt-mcp",
    format: "yogurt-mcp",

    async available() {
      try {
        await tool("list_meetings", { limit: 1 });
        return true;
      } catch (e) {
        if (e instanceof ToolError && /AI apps/.test(e.message) && /turned off/.test(e.message)) {
          log("yogurt-mcp: Yogurt has AI apps turned off; turn it on in Yogurt Settings, AI apps");
        } else if ((e as NodeJS.ErrnoException)?.code === "ENOENT" || (e as NodeJS.ErrnoException)?.code === "ECONNREFUSED") {
          log("yogurt-mcp: Yogurt is not running (no MCP socket)");
        } else {
          log("yogurt-mcp: Yogurt did not answer a read call");
        }
        return false;
      }
    },

    async list() {
      const cutoff = now().getTime() - windowDays * DAY;
      const out: { id: string; startedAt: string | null }[] = [];
      let before: string | undefined;
      for (;;) {
        const page = JSON.parse(await tool("list_meetings", { limit: PAGE, ...(before ? { before } : {}) })) as {
          id: string;
          start: string | null;
          imported?: boolean;
        }[];
        let oldest: number | null = null;
        for (const m of page) {
          const t = m.start ? Date.parse(m.start) : NaN;
          if (!Number.isNaN(t) && (oldest === null || t < oldest)) oldest = t;
          if (m.imported) continue;
          if (!all && !Number.isNaN(t) && t < cutoff) continue;
          out.push({ id: m.id, startedAt: m.start ?? null });
        }
        if (page.length < PAGE || oldest === null) break;
        if (!all && oldest < cutoff) break;
        const next = new Date(oldest).toISOString();
        if (next === before) break;
        before = next;
      }
      return out;
    },

    async fetch(id) {
      const meeting = await tool("get_meeting", { id });
      const transcript = await tool("get_transcript", { id, format: "lines" });
      return { text: JSON.stringify({ v: 1, meeting, transcript }) };
    },
  };
}
