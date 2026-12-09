import path from "node:path";
import { z } from "zod";
import type { Chat, Message, Settings, Task } from "../../shared/model";
import { ChatSchema, MessageSchema, SettingsSchema, TaskSchema } from "../schemas";
import type { Database, Json } from "./database";

type Tables = Database["public"]["Tables"];
/** The tables an org's shared work is kept in, in the order rows go up: each after those it refers to. */
export const TABLES = ["projects", "settings", "tasks", "chats", "messages", "docs"] as const;
export type Table = (typeof TABLES)[number];
export type Row<T extends Table> = Tables[T]["Row"];
export type Upsert<T extends Table> = Tables[T]["Insert"];

const JsonValue: z.ZodType<Json> = z.lazy(() => z.union([z.string(), z.number(), z.boolean(), z.null(), z.array(JsonValue), z.record(z.string(), JsonValue.optional())]));

/** A value as JSON for a row. */
export function json(value: unknown): Json {
  return JsonValue.parse(value);
}

/**
 * A value as text, its objects' keys in order and those named `skip` left out: the same value reads the same from
 * here as from the cloud, which keeps keys its own way.
 */
export function canonical(value: unknown, skip: readonly string[] = []): string {
  return JSON.stringify(value, (key, v: unknown) => {
    if (skip.includes(key)) return undefined;
    if (v === null || typeof v !== "object" || Array.isArray(v)) return v;
    return Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : Number(a > b))));
  });
}

/** What of a row changes: its state as text, to tell whether it changed since it was last sent or received. */
export function stateOf(row: unknown): string {
  return canonical(row, ["updated_at", "org_id"]);
}

const changed = { org_id: z.string(), updated_at: z.string() };
/** Each table's rows as they come from the cloud, checked. */
export const ROWS = {
  projects: z.object({ id: z.string(), name: z.string(), remote: z.string().nullable(), deleted: z.boolean(), ...changed }),
  settings: z.object({ project_id: z.string(), data: JsonValue, ...changed }),
  tasks: z.object({ id: z.string(), project_id: z.string(), data: JsonValue, deleted: z.boolean(), ...changed }),
  chats: z.object({ id: z.string(), task_id: z.string(), data: JsonValue, deleted: z.boolean(), ...changed }),
  messages: z.object({ id: z.string(), chat_id: z.string(), seq: z.number(), data: JsonValue, ...changed }),
  docs: z.object({ project_id: z.string(), path: z.string(), text: z.string(), deleted: z.boolean(), ...changed }),
} satisfies { [T in Table]: z.ZodType<Row<T>> };

/** A chat's reviewer instructions, as the cloud has them: where they are in the app's folder, the same on every Mac. */
export function chatToCloud(chat: Chat, dir: string): Json {
  const brief = chat.brief?.startsWith(`${dir}${path.sep}`) ? path.relative(dir, chat.brief) : chat.brief;
  return json({ ...chat, messages: undefined, brief });
}

/** A chat as the cloud has it, with its instructions where they are on this Mac, and the messages it has here. */
export function chatFromCloud(data: Json, here: { dir: string; messages: Message[] }): Chat {
  const chat = ChatSchema.parse({ ...z.record(z.string(), z.unknown()).parse(data), messages: here.messages });
  return { ...chat, brief: chat.brief && !path.isAbsolute(chat.brief) ? path.join(here.dir, chat.brief) : chat.brief };
}

export function taskFromCloud(data: Json): Task {
  return TaskSchema.parse(data);
}

export function settingsFromCloud(data: Json): Settings {
  return SettingsSchema.parse(data);
}

export function messageFromCloud(data: Json): Message {
  return MessageSchema.parse(data);
}
