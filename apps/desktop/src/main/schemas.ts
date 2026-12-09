import { z } from "zod";
import type { AppSettings } from "../shared/ipc";
import { HIGH, LOW, MEDIUM, URGENT, type Chat, type Message, type Project, type Settings, type Task } from "../shared/model";

/** What Dispatch keeps on disk, checked as it's read: each schema is its type in shared/model, which the compiler holds it to. */

const id = z.string();
const Test = z.object({ id, name: z.string(), command: z.string(), on: z.boolean() });

export const SettingsSchema: z.ZodType<Settings> = z.object({ tests: z.array(Test), detected: z.boolean(), merge: z.enum(["off", "tests", "rules"]), autoPr: z.boolean(), rounds: z.number() });

const Result = z.discriminatedUnion("state", [
  z.object({ state: z.literal("running") }),
  z.object({ state: z.literal("passed"), summary: z.string() }),
  z.object({ state: z.literal("failed"), summary: z.string(), detail: z.string() }),
  z.object({ state: z.literal("error"), summary: z.string() }),
]);
const ReviewState = z.discriminatedUnion("state", [
  z.object({ state: z.literal("idle") }),
  z.object({ state: z.literal("running") }),
  z.object({ state: z.literal("fixing") }),
  z.object({ state: z.literal("passed") }),
  z.object({ state: z.literal("stopped"), reason: z.string() }),
  z.object({ state: z.literal("exhausted") }),
]);
const Pr = z.discriminatedUnion("state", [z.object({ state: z.literal("none") }), z.object({ state: z.literal("open"), number: z.number(), url: z.string() })]);

export const TaskSchema: z.ZodType<Task> = z.object({
  id,
  projectId: z.string(),
  title: z.string(),
  importance: z.union([z.literal(URGENT), z.literal(HIGH), z.literal(MEDIUM), z.literal(LOW)]),
  person: z.string().nullable(),
  done: z.boolean(),
  manager: z.string().nullable(),
  model: z.string().nullable().default(null),
  agents: z.array(z.string()),
  cwd: z.string().nullable(),
  reviewers: z.array(z.string()).default([]),
  review: ReviewState,
  round: z.number(),
  reviewed: z.string(),
  results: z.record(z.string(), Result),
  pr: Pr,
  createdAt: z.number(),
  updatedAt: z.number(),
});

const Part = z.discriminatedUnion("type", [
  z.object({ type: z.literal("text"), text: z.string() }),
  z.object({ type: z.literal("thinking"), text: z.string() }),
  z.object({ type: z.literal("tool"), id, name: z.string(), dispatch: z.boolean(), summary: z.string(), state: z.enum(["running", "done", "failed"]), output: z.string() }),
]);
export const MessageSchema: z.ZodType<Message> = z.discriminatedUnion("role", [
  z.object({ role: z.literal("user"), id, at: z.number(), text: z.string() }),
  z.object({ role: z.literal("app"), id, at: z.number(), text: z.string(), about: z.enum(["review", "spec"]).default("review") }),
  z.object({ role: z.literal("agent"), id, at: z.number(), parts: z.array(Part), error: z.string().nullable() }),
]);

export const ChatSchema: z.ZodType<Chat> = z.object({ id, taskId: z.string(), role: z.enum(["manager", "agent", "reviewer"]), title: z.string(), brief: z.string().nullable().default(null), cwd: z.string(), model: z.string(), session: z.string().nullable(), messages: z.array(MessageSchema) });
export const ProjectSchema: z.ZodType<Project> = z.object({ id, name: z.string(), path: z.string(), orgId: z.string().nullable().default(null) });
export const AppSettingsSchema: z.ZodType<AppSettings> = z.object({ model: z.string().nullable(), autoApprove: z.boolean(), theme: z.enum(["system", "light", "dark"]), editor: z.string().nullable().default(null), account: z.string().nullable().default(null) });
