import { stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { TestEntry, Tests, TestSuite } from "../../shared/types";
import { worktreeChanged } from "../status";
import { readTests, suitePaths, writeState, writeSuites } from "../tests";
import { tool } from "./context";

/** What the agent's told of the worktree's tests: the user sees them in the chat's Tests tab, which it keeps up to date as it runs them; and the suites as they are. */
export function testsPrompt({ suites, states }: Tests): string[] {
  const lines = [
    "The user sees this worktree's test suites in a Tests tab beside the chat: which there are, as .void/tests.json caches them, each with how it went when you last ran it (.void/test-state.json). When you run tests, keep it up to date:",
    "- test_suites(suites): which suites there are, each with a name, a very small description and its test files, or a group of suites a level down; it replaces what's cached",
    "- test_status(suite, passed | failed | cleared, message): as you run each suite (a grouped one as group/suite), how it went: passed, or failed with a message saying briefly what failed; cleared when it hasn't run, or its result no longer holds",
  ];
  if (!suites) return [...lines, "Nothing's cached yet: when you run tests, find them, and record them with test_suites first (none, if there are none)."];
  if (Object.keys(suites).length === 0) return [...lines, "None are cached: the worktree had no tests when they were last looked for."];
  const state = (name: string) => {
    const s = states[name];
    return !s ? "cleared" : s.state === "passed" ? "passed" : `failed: ${s.message}`;
  };
  const line = (indent: string, path: string, suite: TestSuite) => `${indent}- ${path}: ${suite.description} (${suite.files.join(", ")}), ${state(path)}`;
  return [
    ...lines,
    "The suites cached now:",
    ...Object.entries(suites).flatMap(([name, entry]) =>
      "suites" in entry ? [`- ${name}: ${entry.description}`, ...Object.entries(entry.suites).map(([child, suite]) => line("  ", `${name}/${child}`, suite))] : [line("", name, entry)],
    ),
  ];
}

/** Recording which test suites the worktree has, and marking each as the agent runs it, for the chat's Tests tab. */
export function testTools(cwd: string) {
  return {
    test_suites: tool({
      description:
        "Record the project's test suites in .void/tests.json, which caches which tests it has: each suite's name, a very small description, and its test files. It replaces what's cached, so send them all; do it when nothing's cached yet, or it's out of date. Each new suite starts out cleared. With no tests, send none: the user then sees there are none.",
      inputSchema: z.object({
        suites: z
          .array(
            z.object({
              name: z.string().min(1).describe('A short name, e.g. "spec"; no /'),
              description: z.string().describe("A very small description: what it tests, in a few words"),
              files: z.array(z.string()).optional().describe("Its test files, as paths from the worktree; none for a group"),
              suites: z
                .array(
                  z.object({
                    name: z.string().min(1).describe("A short name; no /"),
                    description: z.string().describe("A very small description"),
                    files: z.array(z.string()).min(1).describe("Its test files, as paths from the worktree"),
                  }),
                )
                .optional()
                .describe("For a group: its suites, a level down, each with its files (no deeper)"),
            }),
          )
          .describe("Every suite; none if it has no tests"),
      }),
      execute: async ({ suites }) => {
        const unique = (names: string[]) => new Set(names).size === names.length;
        if (!unique(suites.map((s) => s.name)) || suites.some((s) => s.suites && !unique(s.suites.map((c) => c.name)))) throw new Error("Each suite needs a name of its own.");
        const named = [...suites, ...suites.flatMap((s) => s.suites ?? [])];
        if (named.some((s) => s.name.includes("/"))) throw new Error("A suite's name can't have a / in it.");
        for (const s of suites) {
          if (!!s.files?.length === !!s.suites?.length) throw new Error(`${s.name} needs its test files, or, for a group, its suites: one of them.`);
        }
        for (const file of named.flatMap((s) => s.files ?? [])) {
          const full = path.resolve(cwd, file);
          const inside = !path.relative(cwd, full).startsWith("..");
          if (!inside || !(await stat(full).catch(() => null))?.isFile()) throw new Error(`There's no file ${file} in the worktree.`);
        }
        const entry = (s: (typeof suites)[number]): TestEntry =>
          s.suites?.length
            ? { description: s.description, suites: Object.fromEntries(s.suites.map((c) => [c.name, { description: c.description, files: c.files }])) }
            : { description: s.description, files: s.files ?? [] };
        await writeSuites(cwd, Object.fromEntries(suites.map((s) => [s.name, entry(s)])));
        worktreeChanged(cwd);
        return suites.length > 0 ? "Recorded." : "Recorded that it has no tests.";
      },
    }),
    test_status: tool({
      description:
        "Mark a test suite of .void/tests.json, which the user sees, as you run it: passed; failed, with a message saying briefly what failed; or cleared, when it hasn't run or its result no longer holds (after a change, say).",
      inputSchema: z.object({
        suite: z.string().describe('The suite\'s name; a grouped one\'s as group/suite, e.g. "e2e/spec"'),
        status: z.enum(["passed", "failed", "cleared"]),
        message: z.string().optional().describe("For failed: what failed, briefly"),
      }),
      execute: async ({ suite, status, message }) => {
        const { suites } = await readTests(cwd);
        if (!suites) throw new Error("No suites are cached yet: record them with test_suites first.");
        const paths = suitePaths(suites);
        if (suites[suite] && "suites" in suites[suite]) throw new Error(`${suite} is a group: mark its suites, as ${suite}/<suite>.`);
        if (!paths.includes(suite)) throw new Error(`There's no suite ${suite}. The suites are ${paths.join(", ")}.`);
        const failure = message?.trim();
        if (status === "failed" && !failure) throw new Error("Say briefly what failed, in its message.");
        await writeState(cwd, suite, status === "cleared" ? null : status === "passed" ? { state: "passed" } : { state: "failed", message: failure as string });
        worktreeChanged(cwd);
        return "Shown to the user.";
      },
    }),
  };
}
