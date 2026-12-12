import type { RealtimeChannel, RealtimePostgresChangesPayload } from "@supabase/supabase-js";
import type { UIMessage } from "ai";
import { app } from "electron";
import path from "node:path";
import { taskStatus } from "../shared/kanban";
import { BOT_COLORS, type CloudState, type Message, type PrBot, type RemoteChat, type RemoteTask, type Team, type Thread, type UserRequest, type WorktreeStatus } from "../shared/types";
import { cloudClient, currentAccount, onAccountChange, type Cloud, type TaskRow } from "./account";
import { installId } from "./analytics";
import { forgetKept, keep, readKept, type Kept } from "./cloudKept";
import { exec } from "./children";
import { emit, type Handlers } from "./ipc";
import { readJson, writeJson, type Store } from "./store";

// What's shared with the account's teams (orgs, to the database): this computer's shared tasks, uploaded as they change, and
// others' in the team picked, followed live and shown read only. Supabase's row level security says who reads and writes what.

const JOIN = "https://void-dispatch.com/join/";
const EVERY = 1500;
/** Teammates read the chat, not every file it read: a tool call's input and output are cut to this, a text past 25 times it. */
const PART_CHARS = 4000;
const LIMITS = { input: PART_CHARS, output: PART_CHARS, text: PART_CHARS * 25 };

interface Deps {
  store: Store;
  replying: () => string[];
  requests: () => UserRequest[];
  subagents: () => Record<string, number>;
  status: (projectId: string) => Promise<Record<string, WorktreeStatus>>;
  liveReply: (threadId: string) => UIMessage | null;
  updateThread: (id: string, change: (thread: Thread) => void) => Promise<void>;
}

/** Signed in to an account that has teams; `device` is this computer's row in `devices`, which its tasks name. */
interface Session {
  client: Cloud;
  me: { id: string; name: string };
  teams: Team[];
  current: string | null;
  device: string | null;
}
type Shared = TaskRow & { projects: { repo: string } | null };
type LocalTask = Awaited<ReturnType<typeof sharedTasks>>[number];
type Query = PromiseLike<{ data: unknown; error: null } | { error: { message: string } }>;

let deps: Deps;
let session: Session | null = null;
let tasksChannel: RealtimeChannel | null = null;
let watched: { taskId: string; channel: RealtimeChannel } | null = null;
const others = new Map<string, Shared>();
let names = new Map<string, string>();
let projectByRepo = new Map<string, string>();
/** What was last sent of each row, as JSON, so only what changed goes again: tasks, each task's chats, each chat's messages. */
const sentTasks = new Map<string, string>();
const sentChats = new Map<string, Map<string, string>>();
const sentMessages = new Map<string, Map<string, string>>();
/** Each of this computer's shared tasks' rank, as the cloud last had it (sent from here, or dragged by the team). */
const sentRanks = new Map<string, string>();
/** The tasks up from here, as the server last said: null until it's asked again. */
let lastSharing: Set<string> | null = null;
/** Each chat's reply going, and when it was first sent: its row's time, so the row changes only as the reply grows. */
const goingSince = new Map<string, { id: string; at: number }>();
const repos = new Map<string, Promise<string | null>>();
const projectRows = new Map<string, Promise<string>>();
const statuses = new Map<string, { at: number; status: Promise<Record<string, WorktreeStatus>> }>();
let ticking = false;
let botsTimer: ReturnType<typeof setTimeout> | null = null;

const why = (err: unknown) => (err instanceof Error ? err.message : err);
const iso = (ms: number) => new Date(ms).toISOString();
const branch = (chat: Thread) => chat.worktreeLabel || null;
const changed = () => {
  emit("state:changed");
  keepSoon();
};
const savedTeam = () => path.join(deps.store.dir, "team.json");

/** The cloud as it last said, till it's reached as the app starts (cloudKept.ts): what the board first shows. */
let kept: Kept<Shared> | null = null;
let keeping: ReturnType<typeof setTimeout> | null = null;

/** Kept for the next start, a second after the cloud last changed what's shown of it. */
function keepSoon(): void {
  if (keeping) clearTimeout(keeping);
  keeping = setTimeout(() => {
    keeping = null;
    const s = session;
    if (!s) return;
    const now = { account: s.me.id, me: s.me, teams: s.teams, current: s.current, names: [...names], others: [...others.values()], projects: [...projectByRepo] };
    keep(deps.store.dir, now).catch((err: unknown) => console.error("couldn't keep the cloud's state:", why(err)));
  }, 1000);
}

/** Signed out: nothing of the cloud shown, nor kept for next time. */
function forget(): void {
  kept = null;
  others.clear();
  names = new Map();
  forgetKept(deps.store.dir);
}

function ok<T>(response: { data: T; error: null } | { error: { message: string } }): T {
  if (response.error) throw new Error(response.error.message);
  return response.data;
}

/** The cloud's, as it's last said; till it's reached as the app starts, as it was last time (kept). */
export const cloudState = (): CloudState => {
  const known = session ?? kept;
  return known ? { available: true, me: known.me, teams: known.teams, currentTeam: known.current } : { available: false, me: null, teams: [], currentTeam: null };
};

export const remoteTasks = (): RemoteTask[] =>
  [...others.values()].map((row) => ({
    id: row.id,
    projectId: projectByRepo.get(row.projects?.repo ?? "") ?? null,
    repo: row.projects?.repo ?? "",
    title: row.title,
    status: row.status,
    creatorName: names.get(row.creator_id) ?? "Someone",
    prNumber: row.pr_number,
    prUrl: row.pr_url,
    updatedAt: Date.parse(row.updated_at),
    rank: row.rank,
  }));

/** As the cloud names it: github.com/owner/name, lowercase. */
export function repoOf(folder: string): Promise<string | null> {
  const found =
    repos.get(folder) ??
    exec("git", ["remote", "get-url", "origin"], { cwd: folder }).then(({ stdout }) => {
      const match = /github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(stdout.trim());
      return match ? `github.com/${match[1]}/${match[2]}`.toLowerCase() : null;
    }, () => null);
  repos.set(folder, found);
  return found;
}

async function gitHubProjects() {
  const found = [];
  for (const project of await deps.store.projects()) {
    const repo = project.path && !project.removedAt ? await repoOf(project.path) : null;
    if (repo) found.push({ project, repo });
  }
  return found;
}

const readTeams = async (client: Cloud): Promise<Team[]> => ok(await client.rpc("my_orgs"));

/** Two at once would follow a team's tasks twice, and Supabase keeps one channel per name (it refuses the second's callbacks). */
let teamsWork: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(work: () => Promise<T>): Promise<T> {
  const done = teamsWork.then(work, work);
  teamsWork = done.catch(() => undefined);
  return done;
}

const restart = (): Promise<void> => oneAtATime(startAgain);

async function startAgain(): Promise<void> {
  await unfollow();
  // Another account's, perhaps: all of it's sent again, to what it can see.
  for (const kept of [sentTasks, sentChats, sentMessages, goingSince, projectRows]) kept.clear();
  lastSharing = null;
  // Null, unreached: offline, or the database without teams yet; nothing more's shared, and what was last shown stays (kept).
  const reached = await openSession().then(
    (opened) => ({ opened }),
    (err: unknown) => {
      console.error("couldn't read the account's teams:", why(err));
      return null;
    },
  );
  session = reached?.opened ?? null;
  if (session) kept = null;
  else if (reached) forget();
  changed();
}

async function openSession(): Promise<Session | null> {
  const client = cloudClient();
  const account = await currentAccount();
  if (!client || !account) return null;
  const profile = ok(await client.from("profiles").select("display_name").eq("id", account.id).maybeSingle());
  const teams = await readTeams(client);
  // The team picked last (org.json before teams were called teams).
  const picked = (await readJson<{ current?: string }>(savedTeam()).catch(() => readJson<{ current?: string }>(path.join(deps.store.dir, "org.json"))).catch(() => null))?.current;
  const device = ok(await client.from("devices").select("id").eq("install_id", installId()).maybeSingle());
  const s: Session = {
    client,
    me: { id: account.id, name: profile?.display_name || account.email?.split("@")[0] || "You" },
    teams,
    current: (teams.find((o) => o.id === picked) ?? teams.find((o) => o.role === "owner") ?? teams.at(0))?.id ?? null,
    device: device?.id ?? null,
  };
  await follow(s);
  return s;
}

async function readNames(client: Cloud, team: string): Promise<void> {
  names = new Map(ok(await client.rpc("org_members_of", { org: team })).map((m) => [m.user_id, m.display_name || "Someone"]));
}

/** This computer's own: shown from its chats, not from the cloud. */
const mine = (s: Session, row: Pick<TaskRow, "creator_id" | "device_id">) => row.creator_id === s.me.id && (row.device_id === s.device || row.device_id === null);

/** One of this computer's shared tasks as the cloud has it: its rank, as the team dragged it, kept here too. */
function ownRank({ id, rank }: Pick<TaskRow, "id" | "rank">): void {
  if (!rank || sentRanks.get(id) === rank) return;
  sentRanks.set(id, rank);
  deps.updateThread(id, (thread) => void (thread.rank = rank)).then(changed, () => {});
}

/** Its tasks stay shown till another team's (or the same, again) are read in their place: nothing's ever shown gone a while. */
async function unfollow(): Promise<void> {
  await tasksChannel?.unsubscribe();
  tasksChannel = null;
}

async function follow(s: Session): Promise<void> {
  const team = s.current;
  if (!team) return;
  const [, projects] = await Promise.all([readNames(s.client, team), gitHubProjects()]);
  // Reversed, so a repository's first project here wins.
  projectByRepo = new Map(projects.reverse().map(({ project, repo }) => [repo, project.id]));
  const shared = () => s.client.from("tasks").select("*, projects(repo)");
  const rows = ok(await shared().eq("org_id", team).is("deleted_at", null));
  others.clear();
  for (const row of rows) {
    if (!mine(s, row)) others.set(row.id, row);
    else ownRank(row);
  }
  const taskChanged = (payload: RealtimePostgresChangesPayload<TaskRow>) => {
    if (payload.eventType === "DELETE" || payload.new.deleted_at) {
      const id = payload.eventType === "DELETE" ? payload.old.id : payload.new.id;
      if (id && others.delete(id)) changed();
    } else if (mine(s, payload.new)) {
      ownRank(payload.new);
    } else {
      // Read whole for its repository; a new member's name with it.
      void (async () => {
        const row = ok(await shared().eq("id", payload.new.id).maybeSingle());
        if (!row) return;
        if (!names.has(row.creator_id)) await readNames(s.client, team);
        others.set(row.id, row);
        changed();
      })().catch((err: unknown) => console.error("couldn't follow a shared task:", why(err)));
    }
  };
  tasksChannel = s.client
    .channel(`tasks:${team}`)
    .on<TaskRow>("postgres_changes", { event: "*", schema: "public", table: "tasks", filter: `org_id=eq.${team}` }, taskChanged)
    // Unfiltered: the database can't filter by what's gone.
    .on<TaskRow>("postgres_changes", { event: "DELETE", schema: "public", table: "tasks" }, taskChanged)
    .on("postgres_changes", { event: "INSERT", schema: "public", table: "pr_bot_runs" }, botsChanged)
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "pr_bot_runs" }, botsChanged)
    .on("postgres_changes", { event: "*", schema: "public", table: "pr_bots", filter: `org_id=eq.${team}` }, botsChanged)
    .subscribe();
}

/** This computer's shared tasks, grouped as its Kanban groups them (Kanban.tsx's kanbanTasks), in projects on GitHub. */
async function sharedTasks() {
  const [threads, { branches }, projects] = await Promise.all([deps.store.threads(), deps.store.layout(), gitHubProjects()]);
  return projects.flatMap(({ project, repo }) => {
    const open = threads.filter((t) => t.projectId === project.id && !t.archivedAt);
    const first = (worktree: string) => open.filter((t) => t.worktreePath === worktree).sort((a, b) => a.createdAt - b.createdAt).at(0);
    // A task's first chat: alone without a worktree (Unassigned), else the oldest in a worktree that isn't a branch; its
    // agents, its branches' first chats.
    const roots = open.filter((t) => t.visibility === "shared" && (t.worktreePath === null || (!Object.hasOwn(branches, t.worktreePath) && first(t.worktreePath) === t)));
    return roots.map((root) => {
      const ofTask = Object.entries(branches).filter(([, task]) => task === root.worktreePath);
      return { root, project, repo, agents: ofTask.flatMap(([branch]) => first(branch) ?? []).sort((a, b) => a.createdAt - b.createdAt) };
    });
  });
}

/** A message's parts as teammates read them: long ones cut; pictures and files stay here. */
function trimmed(parts: UIMessage["parts"]): object[] {
  return parts.map((part) => {
    if (part.type === "file") return { type: "text", text: `(${part.filename ?? "a file"})` };
    const cut: Record<string, unknown> = { ...part };
    for (const [key, limit] of Object.entries(LIMITS)) {
      const value = cut[key];
      const json = typeof value === "string" ? value : JSON.stringify(value);
      if (value !== undefined && json.length > limit) cut[key] = `${json.slice(0, PART_CHARS)}…`;
    }
    return cut;
  });
}

/** A chat taken down here, its messages with it: shared again, it's all sent again. */
function forgetChat(id: string): void {
  sentMessages.delete(id);
  goingSince.delete(id);
}

function keptOf(sent: Map<string, Map<string, string>>, id: string): Map<string, string> {
  const kept = sent.get(id) ?? new Map<string, string>();
  sent.set(id, kept);
  return kept;
}

/** Rows as they are here: those gone here taken down first (`remove`), so their places are free, then those changed. The ones gone. */
async function sync<R extends { id: string }>(kept: Map<string, string>, rows: R[], upsert: (rows: R[]) => Query, remove?: (ids: string[]) => Query): Promise<string[]> {
  const ids = new Set(rows.map((row) => row.id));
  const gone = remove ? [...kept.keys()].filter((id) => !ids.has(id)) : [];
  if (remove && gone.length > 0) {
    ok(await remove(gone));
    for (const id of gone) kept.delete(id);
  }
  const fresh = rows.filter((row) => kept.get(row.id) !== JSON.stringify(row));
  if (fresh.length > 0) ok(await upsert(fresh));
  for (const row of fresh) kept.set(row.id, JSON.stringify(row));
  return gone;
}

function projectRow({ client }: Session, team: string, repo: string, name: string): Promise<string> {
  const key = `${team}\n${repo}`;
  const known = projectRows.get(key);
  if (known) return known;
  const find = () => client.from("projects").select("id").eq("org_id", team).eq("repo", repo);
  const made = (async () => {
    const existing = ok(await find().maybeSingle());
    if (existing) return existing.id;
    const added = await client.from("projects").insert({ org_id: team, repo, name }).select("id").single();
    // Someone in the team added it meanwhile: theirs (members can add projects, not change them).
    return (added.error?.code === "23505" ? ok(await find().single()) : ok(added)).id;
  })();
  made.catch(() => projectRows.delete(key));
  projectRows.set(key, made);
  return made;
}

function statusOf(projectId: string): Promise<Record<string, WorktreeStatus>> {
  let cached = statuses.get(projectId);
  if (!cached || Date.now() - cached.at > 10_000) {
    cached = { at: Date.now(), status: deps.status(projectId).catch(() => ({})) };
    statuses.set(projectId, cached);
  }
  return cached.status;
}

/** Each task on its own, so one that can't be sent (its team left, say) holds up none of the others. */
async function upload(): Promise<void> {
  const s = session;
  if (!s?.current) return;
  const tasks = await sharedTasks();
  const sharing = new Set(tasks.filter(({ root }) => s.teams.some((o) => o.id === (root.teamId ?? s.current))).map(({ root }) => root.id));
  // What's up is the server's to say (one may have stopped being shared while the app was closed): asked as the account
  // or team changes, then only when one here stops being shared.
  const ask = !lastSharing || [...lastSharing].some((id) => !sharing.has(id));
  lastSharing = !ask || (await takeDown(s, sharing)) ? sharing : null;
  const replying = new Set(deps.replying());
  for (const task of tasks) {
    if (sharing.has(task.root.id)) await sendTask(s, task, replying).catch((err: unknown) => console.error("couldn't share a task:", why(err)));
  }
}

/** Whether all went. */
async function takeDown({ client, me, device }: Session, sharing: Set<string>): Promise<boolean> {
  const own = client.from("tasks").select("id").eq("creator_id", me.id);
  const up = ok(await (device ? own.or(`device_id.eq.${device},device_id.is.null`) : own.is("device_id", null)));
  let all = true;
  for (const { id } of up.filter((row) => !sharing.has(row.id))) {
    try {
      ok(await client.from("tasks").delete().eq("id", id));
      sentTasks.delete(id);
      sentRanks.delete(id);
      for (const chat of sentChats.get(id)?.keys() ?? []) forgetChat(chat);
      sentChats.delete(id);
    } catch (err) {
      all = false;
      console.error("couldn't take down a task:", why(err));
    }
  }
  return all;
}

async function sendTask(s: Session, { root, agents, project, repo }: LocalTask, replying: ReadonlySet<string>): Promise<void> {
  // Shared with the team picked when first shared, and with that one from then on.
  const team = root.teamId ?? s.current;
  if (!team) return;
  if (!root.teamId) await deps.updateThread(root.id, (t) => void (t.teamId = team));
  const status = root.worktreePath === null ? undefined : (await statusOf(project.id))[root.worktreePath];
  const chats = [root, ...agents];
  const task = {
    id: root.id,
    project_id: await projectRow(s, team, repo, project.name),
    org_id: team,
    device_id: s.device,
    title: root.title,
    status: taskStatus(chats, { replying, requests: deps.requests(), subagents: deps.subagents(), merge: status?.merge ?? "none" }),
    branch: branch(root),
    pr_number: status?.pr?.number ?? null,
    pr_url: status?.pr?.url ?? null,
    created_at: iso(root.createdAt),
    deleted_at: null,
  };
  const { client } = s;
  await sync(sentTasks, [task], (rows) => client.from("tasks").upsert(rows));
  const chatRows = chats.map((chat, i) => ({ id: chat.id, task_id: root.id, kind: i === 0 ? ("manager" as const) : ("agent" as const), ordinal: i, title: chat.title, branch: branch(chat) }));
  const gone = await sync(keptOf(sentChats, root.id), chatRows, (rows) => client.from("task_chats").upsert(rows), (ids) => client.from("task_chats").delete().in("id", ids));
  for (const id of gone) forgetChat(id);
  for (const chat of chats) {
    await sync(keptOf(sentMessages, chat.id), messageRows(chat, replying), (rows) => client.from("messages").upsert(rows), (ids) => client.from("messages").delete().in("id", ids));
  }
  // Last, so nothing else waits on it.
  await sendRank(s, root);
}

/** A task's rank, as it was dragged here: the cloud's to say from then on, once the team drags it (ownRank). */
async function sendRank({ client }: Session, { id, rank }: Thread): Promise<void> {
  if (!rank || sentRanks.get(id) === rank) return;
  ok(await client.rpc("set_task_ranks", { ranks: [{ id, rank }] }));
  sentRanks.set(id, rank);
}

/**
 * Where tasks are on their boards, as they were dragged: the shared ones' (this computer's, once they're up, and the team's),
 * in the cloud. set_task_ranks takes any task of a team the user's in, whoever made it.
 */
export async function setRanks(ranks: { id: string; rank: string }[]): Promise<void> {
  const s = session;
  const up = ranks.filter(({ id }) => others.has(id) || sentTasks.has(id));
  if (!s || up.length === 0) return;
  ok(await s.client.rpc("set_task_ranks", { ranks: up }));
  for (const { id, rank } of up) {
    const row = others.get(id);
    if (row) others.set(id, { ...row, rank });
    else sentRanks.set(id, rank);
  }
}

function messageRows(chat: Thread, replying: ReadonlySet<string>) {
  const rows = chat.messages.map((m, seq) => ({ id: m.id, chat_id: chat.id, seq, role: m.role, parts: trimmed(m.parts ?? [{ type: "text", text: m.text }]), done: true, created_at: iso(m.createdAt) }));
  const going = replying.has(chat.id) ? deps.liveReply(chat.id) : null;
  if (!going || rows.some((r) => r.id === going.id)) {
    goingSince.delete(chat.id);
    return rows;
  }
  const since = goingSince.get(chat.id);
  const at = since?.id === going.id ? since.at : Date.now();
  goingSince.set(chat.id, { id: going.id, at });
  return [...rows, { id: going.id, chat_id: chat.id, seq: rows.length, role: "assistant", parts: trimmed(going.parts), done: false, created_at: iso(at) }];
}

async function tick(): Promise<void> {
  if (ticking) return;
  ticking = true;
  await upload().catch((err: unknown) => console.error("couldn't share:", why(err)));
  ticking = false;
}

/** Anyone in the team could have written it: only parts that look like parts, their words words. */
const isPart = (p: unknown): p is UIMessage["parts"][number] =>
  typeof p === "object" && p !== null && "type" in p && typeof p.type === "string" && (p.type !== "text" || ("text" in p && typeof p.text === "string"));

async function chatsOf(taskId: string): Promise<RemoteChat[]> {
  if (!session) return [];
  const { client } = session;
  const chats = ok(await client.from("task_chats").select("id, kind, ordinal, title").eq("task_id", taskId).order("ordinal"));
  if (chats.length === 0) return [];
  const ids = chats.map((c) => c.id);
  const rows = ok(await client.from("messages").select("id, chat_id, seq, role, parts, created_at").in("chat_id", ids).order("seq"));
  return chats.map((chat) => ({
    ...chat,
    messages: rows
      .filter((r) => r.chat_id === chat.id)
      .map((r): Message => {
        const parts = (Array.isArray(r.parts) ? r.parts : []).filter(isPart);
        const text = parts.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("");
        return { id: r.id, role: r.role === "user" ? "user" : "assistant", text, parts, createdAt: Date.parse(r.created_at) };
      }),
  }));
}

async function watch(taskId: string | null): Promise<void> {
  if (watched?.taskId === taskId) return;
  await watched?.channel.unsubscribe();
  watched = null;
  if (!session || !taskId) return;
  const { client } = session;
  const told = () => emit("cloud:task-changed", taskId);
  const channel = client.channel(`task:${taskId}`);
  for (const { id } of ok(await client.from("task_chats").select("id").eq("task_id", taskId))) {
    channel.on("postgres_changes", { event: "*", schema: "public", table: "messages", filter: `chat_id=eq.${id}` }, told);
  }
  channel.on("postgres_changes", { event: "*", schema: "public", table: "task_chats", filter: `task_id=eq.${taskId}` }, told);
  watched = { taskId, channel: channel.subscribe() };
}

function need(): Session {
  if (!session) throw new Error("Sign in to share with your team.");
  return session;
}

async function cloudProjectOf(projectId: string, make: boolean): Promise<{ s: Session; team: string; id: string } | null> {
  const s = session;
  const found = (await gitHubProjects()).find(({ project }) => project.id === projectId);
  if (!s?.current || !found) return null;
  const team = s.current;
  if (make) return { s, team, id: await projectRow(s, team, found.repo, found.project.name) };
  // Not made by looking: a project the team hasn't got has nothing shared and no bots.
  const known = projectRows.get(`${team}\n${found.repo}`);
  const id = known ? await known : ok(await s.client.from("projects").select("id").eq("org_id", team).eq("repo", found.repo).maybeSingle())?.id;
  return id ? { s, team, id } : null;
}

async function botsOf(projectId: string): Promise<PrBot[]> {
  const project = await cloudProjectOf(projectId, false);
  if (!project) return [];
  const rows = ok(await project.s.client.from("pr_bots").select("id, name, color, system_prompt, enabled").eq("project_id", project.id).order("created_at"));
  return rows.map((r) => ({ id: r.id, name: r.name, color: r.color, systemPrompt: r.system_prompt, enabled: r.enabled }));
}

export async function newBot(projectId: string, name: string, instructions: string): Promise<string> {
  const taken = new Set((await botsOf(projectId)).map((b) => b.color));
  const color = BOT_COLORS.find((c) => !taken.has(c)) ?? BOT_COLORS[0];
  if (!session?.current) throw new Error("Can’t reach Dispatch’s servers right now, so the bot can’t be saved.");
  const project = await cloudProjectOf(projectId, true);
  if (!project) throw new Error("Reviewers review pull requests on GitHub, and this project’s folder has no GitHub remote.");
  const bot = { name: name.trim().slice(0, 60) || `${color} bot`, color, system_prompt: instructions.trim() || "Review the pull request.", enabled: true };
  const saved = await project.s.client.from("pr_bots").insert({ ...bot, project_id: project.id, org_id: project.team }).select("id").single();
  if (saved.error?.code === "23505") throw new Error(`Another of this project’s bots is ${color}: pick another color.`);
  botsChanged();
  return ok(saved).id;
}

export async function deleteBot(botId: string): Promise<void> {
  ok(await need().client.from("pr_bots").delete().eq("id", botId));
  botsChanged();
}

/** The windows read the bots again, once for a burst of changes. */
function botsChanged(): void {
  botsTimer ??= setTimeout(() => {
    botsTimer = null;
    emit("cloud:bots-changed");
  }, 500);
}

async function pick(s: Session, team: string): Promise<void> {
  s.current = team;
  lastSharing = null;
  await writeJson(savedTeam(), { current: team });
  await unfollow();
  await follow(s);
  changed();
}

/** As a window comes back (an invite accepted in the browser, say): a team joined is shown; out of the one shown, it starts again. */
const refreshTeams = (): Promise<void> =>
  oneAtATime(async () => {
    const s = session;
    const read = s && (await readTeams(s.client).catch(() => null));
    if (!s || !read) return;
    const joined = read.find((t) => !s.teams.some((o) => o.id === t.id));
    const same = JSON.stringify(read) === JSON.stringify(s.teams);
    s.teams = read;
    if (joined) await pick(s, joined.id);
    else if (!read.some((o) => o.id === s.current)) await startAgain();
    else if (!same) changed();
  });

export function registerCloud(given: Deps) {
  deps = given;
  kept = readKept<Shared>(deps.store.dir);
  if (kept) {
    names = new Map(kept.names);
    projectByRepo = new Map(kept.projects);
    for (const row of kept.others) others.set(row.id, row);
  }
  onAccountChange(() => void restart());
  void restart();
  setInterval(() => void tick(), EVERY);
  app.on("browser-window-focus", () => void refreshTeams().catch((err: unknown) => console.error("couldn't read the account's teams:", why(err))));
  return {
    switchTeam: async (team) => {
      if (!session?.teams.some((o) => o.id === team)) throw new Error("You’re not in that team.");
      await oneAtATime(async () => {
        if (session) await pick(session, team);
      });
    },
    createTeam: async (name) => {
      const team = ok(await need().client.rpc("create_team", { name }));
      await oneAtATime(async () => {
        const s = need();
        s.teams = await readTeams(s.client);
        await pick(s, team);
      });
      return team;
    },
    inviteLink: async (team) => JOIN + ok(await need().client.rpc("invite_link", { org: team })),
    resetInvite: async (team) => JOIN + ok(await need().client.rpc("reset_invite", { org: team })),
    teamMembers: async (team) =>
      ok(await need().client.rpc("org_members_of", { org: team })).map((r) => ({ userId: r.user_id, name: r.display_name || "Someone", githubLogin: r.github_login, role: r.role })),
    removeMember: async (team, person) => {
      ok(await need().client.rpc("remove_member", { org: team, person }));
    },
    leaveTeam: async (team) => {
      ok(await need().client.rpc("leave_org", { org: team }));
      await restart();
    },
    renameTeam: async (team, name) => {
      const s = need();
      ok(await s.client.rpc("rename_org", { org: team, name }));
      s.teams = s.teams.map((o) => (o.id === team ? { ...o, name } : o));
      changed();
    },
    remoteTask: chatsOf,
    watchRemoteTask: watch,
    bots: botsOf,
    deleteBot,
  } satisfies Partial<Handlers>;
}
