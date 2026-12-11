import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import type { UIMessage } from "ai";
import type { BrowserWindow } from "electron";
import { app, ipcMain } from "electron";
import path from "node:path";
import { taskStatus, type TaskStatus } from "../shared/kanban";
import { BOT_COLORS, type BotColor, type BotRun, type CloudState, type Message, type Team, type TeamMember, type PrBot, type RemoteChat, type RemoteTask, type Thread, type UserRequest, type WorktreeStatus } from "../shared/types";
import { cloudClient, currentAccount, onAccountChange } from "./account";
import { installId } from "./analytics";
import { exec } from "./children";
import { readJson, writeJson, type Store } from "./store";

/**
 * What's shared with the account's teams (docs/design.md, The Kanban; the plan's Backend; the database calls them orgs, people
 * never see that word): the team picked, its invite link and members; this computer's shared tasks, uploaded as they change (their chats, and a reply as it's written), only ever
 * by their creator; and the tasks others share with the team picked, followed live, to show (read only) on the Kanban of
 * the project here with the same repository. Supabase's rules (row level security) say who reads and writes what.
 */

/** Where the invite page is: its link is this and the team's token. */
const JOIN = "https://void-dispatch.com/join/";
/** How often what's shared is checked against what's here, and a reply going is sent as far as it's got. */
const EVERY = 1500;
/** A tool call's input or output kept to this many characters: teammates read the chat, not every file it read. */
const PART_CHARS = 4000;

interface Deps {
  store: Store;
  dir: string;
  /** Tells the windows the state changed: the teams, or others' tasks. */
  changed(): void;
  windows(): BrowserWindow[];
  replying(): string[];
  requests(): UserRequest[];
  subagents(): Record<string, number>;
  status(projectId: string): Promise<Record<string, WorktreeStatus>>;
  liveReply(threadId: string): UIMessage | null;
  /** Changes a saved chat as main.ts does, serialized with its other writes. */
  updateThread(id: string, change: (thread: Thread) => void): Promise<void>;
}

/** A task as the cloud keeps it (the `tasks` table), with its project's repository. */
interface TaskRow {
  id: string;
  project_id: string;
  org_id: string;
  creator_id: string;
  device_id: string | null;
  title: string;
  status: TaskStatus;
  pr_number: number | null;
  pr_url: string | null;
  updated_at: string;
  deleted_at: string | null;
  projects?: { repo: string } | null;
}

let deps: Deps;
let client: SupabaseClient | null = null;
let me: { id: string; name: string } | null = null;
let teams: Team[] = [];
let current: string | null = null;
/** This computer's row in `devices`, which its tasks name. */
let device: string | null = null;
/** Others' tasks shared with the team picked, by id. */
const others = new Map<string, TaskRow>();
/** The team's members' names, by account. */
let names = new Map<string, string>();
let tasksChannel: RealtimeChannel | null = null;
let watched: { taskId: string; channel: RealtimeChannel } | null = null;
let ticking = false;
/** What was last sent of each row, by its key, so only what changed goes again. */
const sent = new Map<string, string>();
/**
 * The tasks shared from here as the server last had them, by id: null until it's asked again what's up from here (as the
 * app starts, the account or the team changes, or taking one down fails).
 */
let lastSharing: Set<string> | null = null;
/** The chats sent of each task, and the messages sent of each chat, by id: those gone here are taken down. */
const sentChats = new Map<string, Set<string>>();
const sentMessages = new Map<string, Set<string>>();
/** Each chat's reply going, and when it was first sent: its row's time, so the row only changes as the reply grows. */
const goingSince = new Map<string, { id: string; at: number }>();
/** Each project's repository (normalized, e.g. github.com/owner/name), or null without a GitHub one, by its folder. */
const repos = new Map<string, Promise<string | null>>();
/** Each team's project row for a repository, by team and repository. */
const projectRows = new Map<string, Promise<string>>();
/** The project here with each repository, by the repository: whose Kanban shows the team's tasks in it. */
let projectByRepo = new Map<string, string>();
/** Each project's worktrees' state (their pull requests), read at most every few seconds. */
const statusCache = new Map<string, { at: number; status: Promise<Record<string, WorktreeStatus>> }>();

export function cloudState(): CloudState {
  return { available: !!client && !!me, me, teams, currentTeam: current };
}

export function remoteTasks(): RemoteTask[] {
  return [...others.values()].map((row) => ({
    id: row.id,
    projectId: projectByRepo.get(row.projects?.repo ?? "") ?? null,
    repo: row.projects?.repo ?? "",
    title: row.title,
    status: row.status,
    creatorName: names.get(row.creator_id) ?? "Someone",
    prNumber: row.pr_number,
    prUrl: row.pr_url,
    updatedAt: Date.parse(row.updated_at),
  }));
}

/** The repository at `folder`'s origin as the cloud names it, lowercase: github.com/owner/name; null for none on GitHub. */
export function repoOf(folder: string): Promise<string | null> {
  let found = repos.get(folder);
  if (!found) {
    found = exec("git", ["remote", "get-url", "origin"], { cwd: folder })
      .then(({ stdout }) => normalizeRepo(stdout.trim()))
      .catch(() => null);
    repos.set(folder, found);
  }
  return found;
}

/** A git remote's address as a repository's name: https://github.com/Owner/Name.git and git@github.com:Owner/Name are github.com/owner/name. */
export function normalizeRepo(remote: string): string | null {
  const match = /github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(remote);
  return match ? `github.com/${match[1]}/${match[2]}`.toLowerCase() : null;
}

/** Throws Supabase's error, if it gave one; else its data. */
function ok<T>(response: { data: T; error: { message: string } | null }): T {
  if (response.error) throw new Error(response.error.message);
  return response.data;
}

const savedTeam = () => path.join(deps.dir, "team.json");

/** The account's teams, the one it's been in longest (its own, as a rule) first. */
async function readTeams(from: SupabaseClient): Promise<Team[]> {
  return (ok(await from.rpc("my_orgs")) as { id: string; name: string; role: Team["role"] }[]).map((o) => ({ id: o.id, name: o.name, role: o.role }));
}

/**
 * The teams' work, one at a time: starting again, picking a team, reading them again. Two at once would follow a team's
 * tasks twice, and Supabase keeps one channel per name (it refuses the second's callbacks).
 */
let teamsWork: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const done = teamsWork.then(work, work);
  teamsWork = done.catch(() => undefined);
  return done;
}

/** Signed in or out: the account's teams read again, the one picked kept (else its own), and others' tasks followed. */
const restart = (): Promise<void> => oneAtATime(startAgain);

async function startAgain(): Promise<void> {
  await tasksChannel?.unsubscribe();
  tasksChannel = null;
  others.clear();
  // Another account's, perhaps: everything's sent again, to what it can see.
  for (const kept of [sent, sentChats, sentMessages, goingSince, projectRows]) kept.clear();
  lastSharing = null;
  client = cloudClient();
  const account = client ? await currentAccount() : null;
  if (!client || !account) {
    me = null;
    teams = [];
    current = null;
    return deps.changed();
  }
  try {
    const profile = ok(await client.from("profiles").select("display_name").eq("id", account.id).maybeSingle()) as { display_name?: string | null } | null;
    me = { id: account.id, name: profile?.display_name || account.email?.split("@")[0] || "You" };
    teams = await readTeams(client);
    // The team picked last (kept as org.json before teams were called teams).
    const picked = (await readJson<{ current?: string }>(savedTeam()).catch(() => readJson<{ current?: string }>(path.join(deps.dir, "org.json"))).catch(() => null))?.current;
    current = teams.find((o) => o.id === picked)?.id ?? teams.find((o) => o.role === "owner")?.id ?? teams[0]?.id ?? null;
    const row = ok(await client.from("devices").select("id").eq("install_id", installId()).maybeSingle()) as { id: string } | null;
    device = row?.id ?? null;
    await follow();
  } catch (err) {
    // Not shared, then (offline, or the database without the teams yet): the app works as it did.
    console.error("couldn't read the account's teams:", err instanceof Error ? err.message : err);
    me = null;
    teams = [];
    current = null;
  }
  deps.changed();
}

/** The projects here by their repositories (GitHub's), for others' tasks to find their Kanbans. */
async function scanProjects(): Promise<void> {
  const next = new Map<string, string>();
  for (const project of await deps.store.projects()) {
    if (project.removedAt || !project.path) continue;
    const repo = await repoOf(project.path);
    if (repo && !next.has(repo)) next.set(repo, project.id);
  }
  projectByRepo = next;
}

/** The team's members' names, as its tasks' rows show who made them. */
async function readNames(team: string): Promise<void> {
  const members = ok(await client!.rpc("org_members_of", { org: team })) as { user_id: string; display_name: string | null }[];
  names = new Map(members.map((m) => [m.user_id, m.display_name || "Someone"]));
}

/** Others' tasks in the team picked: read now, then each change as it's made. */
async function follow(): Promise<void> {
  if (!client || !current) return;
  const team = current;
  await Promise.all([readNames(team), scanProjects()]);
  const rows = ok(await client.from("tasks").select("*, projects(repo)").eq("org_id", team).is("deleted_at", null)) as TaskRow[];
  others.clear();
  for (const row of rows) if (!mine(row)) others.set(row.id, row);
  tasksChannel = client
    .channel(`tasks:${team}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "tasks", filter: `org_id=eq.${team}` }, (payload) => {
      void (async () => {
        const row = (payload.new && "id" in payload.new ? payload.new : payload.old) as Partial<TaskRow>;
        if (!row.id) return;
        if (payload.eventType === "DELETE" || (payload.new as TaskRow).deleted_at) others.delete(row.id);
        else if (!mine(payload.new as TaskRow)) {
          // Its repository, and a new member's name, read once.
          const full = ok(await client!.from("tasks").select("*, projects(repo)").eq("id", row.id).maybeSingle()) as TaskRow | null;
          if (full && !names.has(full.creator_id)) await readNames(team);
          if (full) others.set(full.id, full);
        }
        deps.changed();
      })().catch((err) => console.error("couldn't follow a shared task:", err instanceof Error ? err.message : err));
    })
    // A task taken down: its id alone, unfiltered (the database can't filter by what's gone), so only one shown here counts.
    .on("postgres_changes", { event: "DELETE", schema: "public", table: "tasks" }, (payload) => {
      const id = (payload.old as Partial<TaskRow>).id;
      if (id && others.delete(id)) deps.changed();
    })
    // The team's bots, and the runs the account can see (the database's rules say which, as they can't for what's deleted):
    // badges and the PR Reviewers tab read again.
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "pr_bot_runs" }, botsChanged)
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "pr_bot_runs" }, botsChanged)
    .on("postgres_changes", { event: "*", schema: "public", table: "pr_bots", filter: `org_id=eq.${team}` }, botsChanged)
    .subscribe();
}

/** This computer's own: uploaded from here, shown from its chats. */
const mine = (row: Pick<TaskRow, "creator_id" | "device_id">) => row.creator_id === me?.id && (row.device_id === device || row.device_id === null);

/** A task here: its first chat, then its agents' (its branches' first chats), oldest first. */
interface LocalTask {
  root: Thread;
  agents: Thread[];
  projectId: string;
  repo: string;
  worktreePath: string | null;
}

/** This computer's tasks shared with a team, as its Kanban groups them (Kanban.tsx's kanbanTasks), in projects with a GitHub repository. */
async function sharedTasks(): Promise<LocalTask[]> {
  const [threads, projects, layout] = await Promise.all([deps.store.threads(), deps.store.projects(), deps.store.layout()]);
  const branchOf = layout.branches;
  const tasks: LocalTask[] = [];
  for (const project of projects) {
    if (project.removedAt || !project.path) continue;
    const repo = await repoOf(project.path);
    if (!repo) continue;
    const open = threads.filter((t) => t.projectId === project.id && !t.archivedAt);
    const first = (worktree: string) => open.filter((t) => t.worktreePath === worktree).sort((a, b) => a.createdAt - b.createdAt)[0];
    for (const root of open) {
      if (root.visibility !== "shared") continue;
      // A task's first chat: alone without a worktree (Unassigned); else the oldest in a worktree that isn't a branch.
      if (root.worktreePath !== null && (Object.hasOwn(branchOf, root.worktreePath) || first(root.worktreePath) !== root)) continue;
      const agents = root.worktreePath
        ? Object.entries(branchOf)
            .filter(([, task]) => task === root.worktreePath)
            .flatMap(([branch]) => first(branch) ?? [])
            .sort((a, b) => a.createdAt - b.createdAt)
        : [];
      tasks.push({ root, agents, projectId: project.id, repo, worktreePath: root.worktreePath });
    }
  }
  return tasks;
}

/** Keeps a tool call's input and output short, and a message's text: what teammates read of it. */
function trimmed(parts: unknown[]): unknown[] {
  return parts.map((part) => {
    if (!part || typeof part !== "object") return part;
    const p = { ...(part as Record<string, unknown>) };
    for (const key of ["input", "output", "text"] as const) {
      if (p[key] === undefined) continue;
      const json = typeof p[key] === "string" ? (p[key] as string) : JSON.stringify(p[key]);
      if (json.length > PART_CHARS * (key === "text" ? 25 : 1)) p[key] = `${json.slice(0, PART_CHARS)}…`;
    }
    // Pictures and files stay here.
    if (p.type === "file") return { type: "text", text: `(${(p.filename as string | undefined) ?? "a file"})` };
    return p;
  });
}

/** A row as it's sent: the table's columns. */
type Row = Record<string, unknown>;

/** Sends `rows` that changed since they were last sent, keyed by `key`. */
async function sendChanged(table: string, rows: Row[], key: (row: Row) => string): Promise<void> {
  if (!client) return;
  const changed = rows.filter((row) => sent.get(key(row)) !== JSON.stringify(row));
  if (changed.length === 0) return;
  ok(await client.from(table).upsert(changed));
  for (const row of changed) sent.set(key(row), JSON.stringify(row));
}

/** The team's project row for the repository (made if there's none), whose Kanban the team's tasks there go on. */
function projectRow(team: string, repo: string, name: string): Promise<string> {
  const key = `${team}\n${repo}`;
  let found = projectRows.get(key);
  if (!found) {
    found = (async () => {
      const existing = ok(await client!.from("projects").select("id").eq("org_id", team).eq("repo", repo).maybeSingle()) as { id: string } | null;
      if (existing) return existing.id;
      // Added; or, if someone in the team added it meanwhile, theirs read (members can add projects, not change them).
      const added = await client!.from("projects").insert({ org_id: team, repo, name }).select("id").single();
      if (added.error?.code === "23505") return (ok(await client!.from("projects").select("id").eq("org_id", team).eq("repo", repo).single()) as { id: string }).id;
      return (ok(added) as { id: string }).id;
    })();
    found.catch(() => projectRows.delete(key));
    projectRows.set(key, found);
  }
  return found;
}

const iso = (ms: number) => new Date(ms).toISOString();

/**
 * What's shared from here, made as it is here: unshared tasks taken down first, then new and changed tasks, chats and
 * messages sent, each task on its own, so one that can't be sent (its team left, say) holds up none of the others.
 */
async function upload(): Promise<void> {
  if (!client || !me || !current) return;
  const tasks = await sharedTasks();
  const sharing = new Set(tasks.filter((task) => teams.some((o) => o.id === (task.root.teamId ?? current))).map((task) => task.root.id));
  // Up from this computer and not shared now (made private, closed or deleted here, while the app was closed or signed out
  // too): taken down, its chats and messages with it. What's up is the server's to say, not what was sent since the app opened.
  // Asked once (as the app starts, or the account or team changes), then only when one here stops being shared, not every tick.
  if (!lastSharing || [...lastSharing].some((id) => !sharing.has(id))) {
    let downed = true;
    // This computer's own, as `mine` says: its device's, or with none.
    const own = client.from("tasks").select("id").eq("creator_id", me.id);
    const up = ok(await (device ? own.or(`device_id.eq.${device},device_id.is.null`) : own.is("device_id", null))) as { id: string }[];
    for (const { id } of up) {
      if (sharing.has(id)) continue;
      try {
        ok(await client.from("tasks").delete().eq("id", id));
        sent.delete(`task:${id}`);
        for (const chat of sentChats.get(id) ?? []) forgetChat(chat);
        sentChats.delete(id);
      } catch (err) {
        downed = false;
        console.error("couldn't take down a task:", err instanceof Error ? err.message : err);
      }
    }
    // One that couldn't be taken down: asked again next time.
    lastSharing = downed ? sharing : null;
  } else lastSharing = sharing;
  const replying = new Set(deps.replying());
  const requests = deps.requests();
  const subagents = deps.subagents();
  const statuses = new Map<string, Record<string, WorktreeStatus>>();
  const statusOf = (projectId: string) => {
    let cached = statusCache.get(projectId);
    if (!cached || Date.now() - cached.at > 10_000) {
      cached = { at: Date.now(), status: deps.status(projectId).catch(() => ({})) };
      statusCache.set(projectId, cached);
    }
    return cached.status;
  };
  for (const task of tasks) {
    if (!sharing.has(task.root.id)) continue;
    await sendTask(task, { replying, requests, subagents, statuses, statusOf }).catch((err) =>
      console.error("couldn't share a task:", err instanceof Error ? err.message : err),
    );
  }
}

/** A shared task sent as it is here: its row, its chats (those gone here taken down) and their messages. */
async function sendTask(
  task: LocalTask,
  { replying, requests, subagents, statuses, statusOf }: { replying: Set<string>; requests: ReturnType<Deps["requests"]>; subagents: ReturnType<Deps["subagents"]>; statuses: Map<string, Record<string, WorktreeStatus>>; statusOf(projectId: string): Promise<Record<string, WorktreeStatus>> },
): Promise<void> {
  if (!client || !current) return;
  const { root } = task;
  // Shared with the team picked when first shared, and with that one from then on.
  const team = root.teamId ?? current;
  if (!root.teamId) await deps.updateThread(root.id, (t) => void (t.teamId = team));
  if (!statuses.has(task.projectId)) statuses.set(task.projectId, await statusOf(task.projectId));
  const status = task.worktreePath ? statuses.get(task.projectId)?.[task.worktreePath] : undefined;
  const chats = [root, ...task.agents];
  const project = (await deps.store.projects()).find((p) => p.id === task.projectId);
  const projectId = await projectRow(team, task.repo, project?.name ?? task.repo.split("/").at(-1) ?? task.repo);
  await sendChanged(
    "tasks",
    [
      {
        id: root.id,
        project_id: projectId,
        org_id: team,
        device_id: device,
        title: root.title,
        status: taskStatus(chats, { replying, requests, subagents, merge: status?.merge }),
        branch: root.worktreeLabel || null,
        pr_number: status?.pr?.number ?? null,
        pr_url: status?.pr?.url ?? null,
        created_at: iso(root.createdAt),
        deleted_at: null,
      },
    ],
    (row) => `task:${row.id}`,
  );
  // Its chats gone here (an agent's branch deleted) taken down, their messages with them; then its chats as they are.
  const chatIds = new Set(chats.map((chat) => chat.id));
  const goneChats = [...(sentChats.get(root.id) ?? [])].filter((id) => !chatIds.has(id));
  if (goneChats.length) {
    ok(await client.from("task_chats").delete().in("id", goneChats));
    for (const id of goneChats) forgetChat(id);
  }
  await sendChanged(
    "task_chats",
    chats.map((chat, i) => ({ id: chat.id, task_id: root.id, kind: i === 0 ? "manager" : "agent", ordinal: i, title: chat.title, branch: chat.worktreeLabel || null })),
    (row) => `chat:${row.id}`,
  );
  sentChats.set(root.id, chatIds);
  for (const chat of chats) {
    const rows = chat.messages.map((m: Message, seq) => ({
      id: m.id,
      chat_id: chat.id,
      seq,
      role: m.role,
      parts: trimmed(m.parts ?? [{ type: "text", text: m.text }]),
      done: true,
      created_at: iso(m.createdAt),
    }));
    // The reply going, as far as it's got, after them.
    const going = replying.has(chat.id) ? deps.liveReply(chat.id) : null;
    if (going && !rows.some((r) => r.id === going.id)) {
      const since = goingSince.get(chat.id);
      const at = since?.id === going.id ? since.at : Date.now();
      goingSince.set(chat.id, { id: going.id, at });
      rows.push({ id: going.id, chat_id: chat.id, seq: rows.length, role: "assistant", parts: trimmed(going.parts), done: false, created_at: iso(at) });
    } else goingSince.delete(chat.id);
    // Its messages gone here (deleted, or a reply saved under another id) taken down first, so their places are free.
    const ids = new Set(rows.map((row) => row.id));
    const gone = [...(sentMessages.get(chat.id) ?? [])].filter((id) => !ids.has(id));
    if (gone.length) {
      ok(await client.from("messages").delete().in("id", gone));
      for (const id of gone) sent.delete(`message:${id}`);
    }
    await sendChanged("messages", rows, (row) => `message:${row.id}`);
    sentMessages.set(chat.id, ids);
  }
}

/** Forgets what was sent of a chat taken down, and of its messages: shared again, it's all sent again. */
function forgetChat(id: string): void {
  sent.delete(`chat:${id}`);
  for (const message of sentMessages.get(id) ?? []) sent.delete(`message:${message}`);
  sentMessages.delete(id);
  goingSince.delete(id);
}

/** Checks what's shared against what's here, one check at a time. */
async function tick(): Promise<void> {
  if (ticking) return;
  ticking = true;
  try {
    await upload();
  } catch (err) {
    console.error("couldn't share:", err instanceof Error ? err.message : err);
  } finally {
    ticking = false;
  }
}

/** A shared task's chats, with their messages, as the cloud has them now. */
async function chatsOf(taskId: string): Promise<RemoteChat[]> {
  if (!client) return [];
  const chats = ok(await client.from("task_chats").select("id, kind, ordinal, title").eq("task_id", taskId).order("ordinal")) as Omit<RemoteChat, "messages">[];
  if (chats.length === 0) return [];
  const rows = ok(
    await client
      .from("messages")
      .select("id, chat_id, seq, role, parts, created_at")
      .in(
        "chat_id",
        chats.map((c) => c.id),
      )
      .order("seq"),
  ) as { id: string; chat_id: string; role: Message["role"]; parts: Message["parts"]; created_at: string }[];
  return chats.map((chat) => ({
    ...chat,
    messages: rows
      .filter((r) => r.chat_id === chat.id)
      .map((r): Message => {
        // As anyone in the team could have written them: only parts that look like parts, a role that's one, words that are words.
        const parts = (Array.isArray(r.parts) ? r.parts : []).filter((p) => !!p && typeof p === "object" && typeof p.type === "string" && (p.type !== "text" || typeof p.text === "string"));
        const role = r.role === "user" ? "user" : "assistant";
        return { id: r.id, role, text: parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join(""), parts, createdAt: Date.parse(r.created_at) };
      }),
  }));
}

/** Follows the shared task shown: each change to its chats' messages tells the windows to read it again. */
async function watch(taskId: string | null): Promise<void> {
  if (watched && watched.taskId !== taskId) {
    await watched.channel.unsubscribe();
    watched = null;
  }
  if (!client || !taskId || watched) return;
  const chats = ok(await client.from("task_chats").select("id").eq("task_id", taskId)) as { id: string }[];
  const told = () => {
    for (const win of deps.windows()) if (!win.isDestroyed()) win.webContents.send("cloud:task-changed", taskId);
  };
  const channel = client.channel(`task:${taskId}`);
  for (const { id } of chats) channel.on("postgres_changes", { event: "*", schema: "public", table: "messages", filter: `chat_id=eq.${id}` }, told);
  channel.on("postgres_changes", { event: "*", schema: "public", table: "task_chats", filter: `task_id=eq.${taskId}` }, told);
  watched = { taskId, channel: channel.subscribe() };
}

/** Each call needs the account signed in, and the database to have teams. */
function need(): SupabaseClient {
  if (!client || !me) throw new Error("Sign in to share with your team.");
  return client;
}

/** The team picked's row for the project here (its GitHub repository's), made if need be; none outside GitHub or signed out. */
async function cloudProjectOf(projectId: string, make: boolean): Promise<{ team: string; id: string } | null> {
  if (!client || !me || !current) return null;
  const project = (await deps.store.projects()).find((p) => p.id === projectId && !p.removedAt);
  const repo = project?.path ? await repoOf(project.path) : null;
  if (!project || !repo) return null;
  if (make) return { team: current, id: await projectRow(current, repo, project.name) };
  // Only read: a project the team hasn't got (nothing shared there, no bots) isn't made by looking at it.
  const known = projectRows.get(`${current}\n${repo}`);
  if (known) return { team: current, id: await known };
  const row = ok(await client.from("projects").select("id").eq("org_id", current).eq("repo", repo).maybeSingle()) as { id: string } | null;
  return row ? { team: current, id: row.id } : null;
}

/** The project's PR reviewers, the team picked's: none outside a GitHub repository, or signed out. */
export async function botsOf(projectId: string): Promise<PrBot[]> {
  const project = await cloudProjectOf(projectId, false);
  if (!project) return [];
  return (ok(await client!.from("pr_bots").select("id, name, color, system_prompt, enabled").eq("project_id", project.id).order("created_at")) as BotRow[]).map(toBot);
}

/** Makes a bot for the project, or changes one (`bot.id`): its id. */
export async function saveBot(projectId: string, bot: Partial<PrBot>): Promise<string> {
  if (!BOT_COLORS.includes(bot.color as BotColor)) throw new Error("Pick a color.");
  if (!client || !me || !current) throw new Error("Can’t reach Dispatch’s servers right now, so the bot can’t be saved.");
  const project = await cloudProjectOf(projectId, true);
  if (!project) throw new Error("Reviewers review pull requests on GitHub, and this project’s folder has no GitHub remote.");
  const fields = {
    name: String(bot.name ?? "").trim().slice(0, 60) || `${bot.color} bot`,
    color: bot.color,
    system_prompt: String(bot.systemPrompt ?? ""),
    enabled: bot.enabled !== false,
  };
  // A bot's own columns changed (it stays in its project), or a new one added: the team's members may do no more.
  const saved = bot.id
    ? await client.from("pr_bots").update(fields).eq("id", bot.id).select("id").single()
    : await client.from("pr_bots").insert({ ...fields, project_id: project.id, org_id: project.team }).select("id").single();
  if (saved.error?.code === "23505") throw new Error(`Another of this project’s bots is ${bot.color}: pick another color.`);
  botsChanged();
  return (ok(saved) as { id: string }).id;
}

/** A PR reviewer for the project, from what it checks: its color the first its others haven't. Its id. */
export async function newBot(projectId: string, name: string, instructions: string): Promise<string> {
  const taken = new Set((await botsOf(projectId)).map((b) => b.color));
  const color = BOT_COLORS.find((c) => !taken.has(c)) ?? BOT_COLORS[0];
  return saveBot(projectId, { name, color, systemPrompt: instructions.trim() || "Review the pull request.", enabled: true });
}

export async function deleteBot(botId: string): Promise<void> {
  ok(await need().from("pr_bots").delete().eq("id", botId));
  botsChanged();
}

interface BotRow {
  id: string;
  name: string;
  color: BotColor;
  system_prompt: string;
  enabled: boolean;
}
interface RunRow {
  id: string;
  bot_id: string;
  pr_number: number;
  pr_title: string | null;
  head_sha: string;
  status: BotRun["status"];
  summary: string | null;
  comment: string | null;
  comment_url: string | null;
  error: string | null;
  queued_at: string;
  finished_at: string | null;
}
const toBot = (r: BotRow): PrBot => ({ id: r.id, name: r.name, color: r.color, systemPrompt: r.system_prompt, enabled: r.enabled });
const toRun = (r: RunRow): BotRun => ({
  id: r.id,
  botId: r.bot_id,
  prNumber: r.pr_number,
  prTitle: r.pr_title,
  headSha: r.head_sha,
  status: r.status,
  summary: r.summary,
  comment: r.comment,
  commentUrl: r.comment_url,
  error: r.error,
  queuedAt: Date.parse(r.queued_at),
  finishedAt: r.finished_at ? Date.parse(r.finished_at) : null,
});

/** Tells the windows a bot or a run changed: its project's badges and Review tabs, and its page, read again. */
/** Bots or runs changed: the windows read them again, once for a burst of changes. */
let botsTimer: ReturnType<typeof setTimeout> | null = null;
function botsChanged(): void {
  if (botsTimer) return;
  botsTimer = setTimeout(() => {
    botsTimer = null;
    for (const win of deps.windows()) if (!win.isDestroyed()) win.webContents.send("cloud:bots-changed");
  }, 500);
}

/** The team shown from now on, kept for next time: its tasks followed, others' gone. */
async function pick(team: string): Promise<void> {
  current = team;
  lastSharing = null;
  await writeJson(savedTeam(), { current });
  await tasksChannel?.unsubscribe();
  tasksChannel = null;
  await follow();
  deps.changed();
}

/**
 * The account's teams read again as a window comes back (an invite accepted in the browser, say): a team joined since is
 * the one shown; out of the one shown (taken out of it, say), it starts again, on its own; renamed, the new names.
 */
const refreshTeams = (): Promise<void> =>
  oneAtATime(async () => {
    if (!client || !me) return;
    const read = await readTeams(client).catch(() => null);
    if (!read || !client) return;
    const joined = read.find((t) => !teams.some((o) => o.id === t.id));
    const same = JSON.stringify(read) === JSON.stringify(teams);
    teams = read;
    if (joined) await pick(joined.id);
    else if (!teams.some((o) => o.id === current)) await startAgain();
    else if (!same) deps.changed();
  });

export function registerCloud(given: Deps): void {
  deps = given;
  onAccountChange(() => void restart());
  void restart();
  setInterval(() => void tick(), EVERY);
  app.on("browser-window-focus", () => void refreshTeams().catch((err: unknown) => console.error("couldn't read the account's teams:", err instanceof Error ? err.message : err)));

  ipcMain.handle("cloud:switch-team", async (_event, team: unknown) => {
    if (!teams.some((o) => o.id === team)) throw new Error("You’re not in that team.");
    await oneAtATime(() => pick(team as string));
  });
  // Another team, its maker its owner: shown from now on.
  ipcMain.handle("cloud:create-team", async (_event, name: unknown): Promise<string> => {
    const team = ok(await need().rpc("create_team", { name: String(name) })) as string;
    await oneAtATime(async () => {
      teams = await readTeams(need());
      await pick(team);
    });
    return team;
  });
  ipcMain.handle("cloud:invite-link", async (_event, team: unknown) => JOIN + (ok(await need().rpc("invite_link", { org: team })) as string));
  ipcMain.handle("cloud:reset-invite", async (_event, team: unknown) => JOIN + (ok(await need().rpc("reset_invite", { org: team })) as string));
  ipcMain.handle("cloud:members", async (_event, team: unknown): Promise<TeamMember[]> => {
    const rows = ok(await need().rpc("org_members_of", { org: team })) as { user_id: string; display_name: string | null; github_login: string | null; role: TeamMember["role"] }[];
    return rows.map((r) => ({ userId: r.user_id, name: r.display_name || "Someone", githubLogin: r.github_login, role: r.role }));
  });
  ipcMain.handle("cloud:remove-member", async (_event, team: unknown, person: unknown) => {
    ok(await need().rpc("remove_member", { org: team, person }));
  });
  ipcMain.handle("cloud:leave-team", async (_event, team: unknown) => {
    ok(await need().rpc("leave_org", { org: team }));
    await restart();
  });
  ipcMain.handle("cloud:rename-team", async (_event, team: unknown, name: unknown) => {
    ok(await need().rpc("rename_org", { org: team, name }));
    teams = teams.map((o) => (o.id === team ? { ...o, name: String(name) } : o));
    deps.changed();
  });
  ipcMain.handle("cloud:task", (_event, taskId: unknown) => chatsOf(String(taskId)));
  ipcMain.handle("cloud:watch", (_event, taskId: unknown) => watch(typeof taskId === "string" ? taskId : null));

  // The project's PR reviewers, the team picked's (the runner on AWS reads them as a pull request opens), and their runs.
  ipcMain.handle("cloud:bots", (_event, projectId: unknown) => botsOf(String(projectId)));
  ipcMain.handle("cloud:save-bot", (_event, projectId: unknown, bot: Partial<PrBot>) => saveBot(String(projectId), bot));
  ipcMain.handle("cloud:delete-bot", (_event, botId: unknown) => deleteBot(String(botId)));
  ipcMain.handle("cloud:bot-runs", async (_event, botId: unknown): Promise<BotRun[]> =>
    (ok(await need().from("pr_bot_runs").select("*").eq("bot_id", botId).order("queued_at", { ascending: false }).limit(50)) as RunRow[]).map(toRun),
  );
  ipcMain.handle("cloud:project-runs", async (_event, projectId: unknown): Promise<BotRun[]> => {
    const project = await cloudProjectOf(String(projectId), false);
    if (!project) return [];
    return (ok(await client!.from("pr_bot_runs").select("*").eq("project_id", project.id).order("queued_at", { ascending: false }).limit(300)) as RunRow[]).map(toRun);
  });
}
