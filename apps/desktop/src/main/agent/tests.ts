import { stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import type { Tests } from "../../shared/types";
import { worktreeChanged } from "../status";
import { readTests, writeState, writeSuites } from "../tests";
import { tool } from "./context";

/** In tests mode, what the agent's told: the user sees the worktree's test suites and how each went, which it records and marks, and the suites as they are. */
export function testsPrompt({ suites, states }: Tests): string[] {
  const lines = [
    "The user is looking at this worktree's tests: its test suites, as .void/tests.json caches which there are, each with how it went when you last ran it (.void/test-state.json). They don't see your replies' text or your other tool calls, only the suites and what you mark them with:",
    "- test_suites(suites): which suites there are, each with a name, a very small description and its test files; it replaces what's cached",
    "- test_status(suite, passed | failed | cleared, message): as you run each suite, how it went: passed, or failed with a message saying briefly what failed; cleared when it hasn't run, or its result no longer holds",
  ];
  if (!suites) return [...lines, "Nothing's cached yet: find the project's tests, and record them with test_suites before anything else."];
  const state = (name: string) => {
    const s = states[name];
    return !s ? "cleared" : s.state === "passed" ? "passed" : `failed: ${s.message}`;
  };
  return [...lines, "The suites cached now:", ...Object.entries(suites).map(([name, suite]) => `- ${name}: ${suite.description} (${suite.files.join(", ")}), ${state(name)}`)];
}

/** In tests mode: recording which test suites the worktree has, and marking each as the agent runs it. */
export function testTools(cwd: string) {
  return {
    test_suites: tool({
      description:
        "Record the project's test suites in .void/tests.json, which caches which tests it has: each suite's name, a very small description, and its test files. It replaces what's cached, so send them all; do it when nothing's cached yet, or it's out of date. Each new suite starts out cleared.",
      inputSchema: z.object({
        suites: z
          .array(
            z.object({
              name: z.string().min(1).describe('A short name, e.g. "spec"'),
              description: z.string().describe("A very small description: what it tests, in a few words"),
              files: z.array(z.string()).min(1).describe("Its test files, as paths from the worktree"),
            }),
          )
          .min(1),
      }),
      execute: async ({ suites }) => {
        if (new Set(suites.map((s) => s.name)).size < suites.length) throw new Error("Each suite needs a name of its own.");
        for (const file of suites.flatMap((s) => s.files)) {
          const full = path.resolve(cwd, file);
          const inside = !path.relative(cwd, full).startsWith("..");
          if (!inside || !(await stat(full).catch(() => null))?.isFile()) throw new Error(`There's no file ${file} in the worktree.`);
        }
        await writeSuites(cwd, Object.fromEntries(suites.map((s) => [s.name, { description: s.description, files: s.files }])));
        worktreeChanged(cwd);
        return "Recorded.";
      },
    }),
    test_status: tool({
      description:
        "Mark a test suite of .void/tests.json, which the user sees, as you run it: passed; failed, with a message saying briefly what failed; or cleared, when it hasn't run or its result no longer holds (after a change, say).",
      inputSchema: z.object({
        suite: z.string().describe("The suite's name"),
        status: z.enum(["passed", "failed", "cleared"]),
        message: z.string().optional().describe("For failed: what failed, briefly"),
      }),
      execute: async ({ suite, status, message }) => {
        const { suites } = await readTests(cwd);
        if (!suites) throw new Error("No suites are cached yet: record them with test_suites first.");
        if (!(suite in suites)) throw new Error(`There's no suite ${suite}. The suites are ${Object.keys(suites).join(", ")}.`);
        const failure = message?.trim();
        if (status === "failed" && !failure) throw new Error("Say briefly what failed, in its message.");
        await writeState(cwd, suite, status === "cleared" ? null : status === "passed" ? { state: "passed" } : { state: "failed", message: failure as string });
        worktreeChanged(cwd);
        return "Shown to the user.";
      },
    }),
  };
}
