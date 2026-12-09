import http from "node:http";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { messageOf } from "../../shared/model";
import { parseAs } from "../json";
import type { McpServer } from "./types";

/**
 * Dispatch's tools for a turn, served to the agent as an MCP server (streamable HTTP, JSON
 * responses) on localhost: one server for the app, each turn its own token, so an agent reaches
 * only its own chat's tools.
 */

export interface Tool {
  description: string;
  inputSchema: object;
  call(args: unknown, signal: AbortSignal): Promise<string>;
}

/** A tool: its input checked against `schema` before `run` sees it. */
export function tool<S extends z.ZodType>(spec: { description: string; schema: S; run(input: z.infer<S>, signal: AbortSignal): Promise<string> }): Tool {
  return { description: spec.description, inputSchema: { ...z.toJSONSchema(spec.schema), $schema: undefined }, call: (args, signal) => spec.run(spec.schema.parse(args), signal) };
}

interface Served {
  tools: Record<string, Tool>;
  signal: AbortSignal;
}

const served = new Map<string, Served>();
let listening: Promise<number> | null = null;
const TOKEN_BYTES = 24;
const OK = 200;
const ACCEPTED = 202;
const UNAUTHORIZED = 401;
const NOT_ALLOWED = 405;
const METHOD_NOT_FOUND = -32601;
const Address = z.object({ port: z.number() });

function port(): Promise<number> {
  listening ??= new Promise<number>((resolve, reject) => {
    const server = http.createServer((req, res) => void respond(req, res));
    // A call can wait on the user (a question, an approval) for as long as they take.
    server.requestTimeout = 0;
    server.timeout = 0;
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      resolve(Address.parse(server.address()).port);
    });
    server.unref();
  });
  return listening;
}

/** Serves `tools` until `stop`; the agent connects to `mcp`. */
export async function serve(tools: Record<string, Tool>, signal: AbortSignal): Promise<{ mcp: McpServer; stop(): void }> {
  const token = randomBytes(TOKEN_BYTES).toString("base64url");
  served.set(token, { tools, signal });
  return {
    mcp: { name: "dispatch", url: `http://127.0.0.1:${String(await port())}/mcp`, headers: { Authorization: `Bearer ${token}` } },
    stop: () => {
      served.delete(token);
    },
  };
}

const Rpc = z.object({ id: z.union([z.string(), z.number()]).optional(), method: z.string(), params: z.record(z.string(), z.unknown()).default({}) });
type Rpc = z.infer<typeof Rpc>;

async function body(req: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks).toString("utf8");
}

async function respond(req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const reply = await replyTo(req);
  res.writeHead(reply.status, reply.json ? { "Content-Type": "application/json" } : {});
  res.end(reply.json);
}

/** A request's status, and its JSON-RPC answer, if it gets one. */
async function replyTo(req: http.IncomingMessage): Promise<{ status: number; json?: string }> {
  const entry = served.get(/^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1] ?? "");
  if (!entry) return { status: UNAUTHORIZED };
  if (req.method !== "POST") return { status: req.method === "DELETE" ? OK : NOT_ALLOWED };
  const rpc = parseAs(await body(req), Rpc);
  // A notification, or what isn't a request: nothing to answer.
  if (rpc?.id === undefined) return { status: ACCEPTED };
  return { status: OK, json: JSON.stringify({ jsonrpc: "2.0", id: rpc.id, ...(await answer(rpc, entry)) }) };
}

async function answer(rpc: Rpc, entry: Served): Promise<object> {
  switch (rpc.method) {
    case "initialize": {
      const version = typeof rpc.params.protocolVersion === "string" ? rpc.params.protocolVersion : "2025-06-18";
      return { result: { protocolVersion: version, capabilities: { tools: { listChanged: false } }, serverInfo: { name: "dispatch", version: "1.0.0" } } };
    }
    case "ping":
      return { result: {} };
    case "tools/list":
      return { result: { tools: Object.entries(entry.tools).map(([name, t]) => ({ name, description: t.description, inputSchema: { type: "object", ...t.inputSchema } })) } };
    case "tools/call":
      return { result: await call(rpc.params, entry) };
    default:
      return { error: { code: METHOD_NOT_FOUND, message: `Method not found: ${rpc.method}` } };
  }
}

async function call(params: Rpc["params"], entry: Served): Promise<object> {
  const name = typeof params.name === "string" ? params.name : "";
  const called = entry.tools[name];
  try {
    if (!called) throw new Error(`No tool named ${name}.`);
    return { content: [{ type: "text", text: await called.call(params.arguments ?? {}, entry.signal) }] };
  } catch (error) {
    return { content: [{ type: "text", text: messageOf(error) }], isError: true };
  }
}
