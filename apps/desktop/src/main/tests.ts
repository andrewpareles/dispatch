import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import type { Tests, TestState, TestSuite } from "../shared/types";

/**
 * Tests mode's files, in the worktree's .void folder: tests.json caches which tests it has, by
 * suite (its name: a very small description and its test files), and test-state.json how each
 * went when the agent last ran it. A suite with no state is cleared, as each is at first.
 */
const SUITES_FILE = path.join(".void", "tests.json");
const STATES_FILE = path.join(".void", "test-state.json");

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** A JSON file's value; null when it's missing or isn't JSON. */
async function readJson(file: string): Promise<unknown> {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return null;
  }
}

/** The worktree's suites and their states, as its files have them; what isn't as it should be is left out, as are states of suites it doesn't have. */
export async function readTests(worktree: string): Promise<Tests> {
  const [suitesFile, statesFile] = await Promise.all([readJson(path.join(worktree, SUITES_FILE)), readJson(path.join(worktree, STATES_FILE))]);
  if (!isObject(suitesFile)) return { suites: null, states: {} };
  const suites = Object.fromEntries(
    Object.entries(suitesFile).flatMap(([name, suite]): [string, TestSuite][] =>
      isObject(suite) && typeof suite.description === "string" && Array.isArray(suite.files) && suite.files.every((file) => typeof file === "string")
        ? [[name, { description: suite.description, files: suite.files as string[] }]]
        : [],
    ),
  );
  const saved = isObject(statesFile) ? statesFile : {};
  const states = Object.fromEntries(
    Object.keys(suites).flatMap((name): [string, TestState][] => {
      const state = saved[name];
      if (!isObject(state)) return [];
      if (state.state === "passed") return [[name, { state: "passed" }]];
      if (state.state === "failed" && typeof state.message === "string") return [[name, { state: "failed", message: state.message }]];
      return [];
    }),
  );
  return { suites, states };
}

/** Changes to each worktree's files, one after another, so none is lost to another made at the same time. */
const changing = new Map<string, Promise<unknown>>();

function inTurn<T>(worktree: string, change: () => Promise<T>): Promise<T> {
  const next = (changing.get(worktree) ?? Promise.resolve()).then(change, change);
  changing.set(worktree, next.catch(() => {}));
  return next;
}

/**
 * The worktree's .void folder, whose .gitignore leaves these files out of its changes: they're a
 * cache, and how its tests went here. One that's there already is left as it is.
 */
async function voidFolder(worktree: string): Promise<void> {
  const folder = path.join(worktree, ".void");
  await mkdir(folder, { recursive: true });
  await writeFile(path.join(folder, ".gitignore"), "# Tests mode's: which tests there are, and how each went here.\n.gitignore\ntests.json\ntest-state.json\n", { flag: "wx" }).catch(() => {});
}

/** Written whole or not at all: beside the file, then moved over it. */
async function writeJson(file: string, value: unknown): Promise<void> {
  const temp = `${file}.${process.pid}.tmp`;
  await writeFile(temp, `${JSON.stringify(value, null, 2)}\n`);
  await rename(temp, file);
}

/** Caches which suites the worktree has, in place of what was there: each new one cleared, and the states of ones no longer there dropped. */
export function writeSuites(worktree: string, suites: Record<string, TestSuite>): Promise<void> {
  return inTurn(worktree, async () => {
    const { states } = await readTests(worktree);
    await voidFolder(worktree);
    await writeJson(path.join(worktree, SUITES_FILE), suites);
    await writeJson(path.join(worktree, STATES_FILE), Object.fromEntries(Object.entries(states).filter(([name]) => name in suites)));
  });
}

/** Sets how a suite went; null clears it. The states stay in the suites' order. */
export function writeState(worktree: string, suite: string, state: TestState | null): Promise<void> {
  return inTurn(worktree, async () => {
    const { suites, states } = await readTests(worktree);
    await voidFolder(worktree);
    const next: Record<string, TestState | null> = { ...states, [suite]: state };
    await writeJson(path.join(worktree, STATES_FILE), Object.fromEntries(Object.keys(suites ?? {}).flatMap((name) => (next[name] ? [[name, next[name]]] : []))));
  });
}
