import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { newId, type Test } from "../shared/model";

const Package = z.object({ scripts: z.record(z.string(), z.string()).default({}) });

const exists = (file: string) =>
  stat(file).then(
    () => true,
    () => false,
  );

/** The tests a repo has of its own, as its package.json's scripts say, or its Makefile's, Cargo's or Go's. The build's found off: it's slow. */
export async function detectTests(repo: string): Promise<Test[]> {
  const found = (name: string, test: { command: string; on?: boolean }): Test => ({ id: newId(), name, command: test.command, on: test.on ?? true });
  const pkg = await readFile(path.join(repo, "package.json"), "utf8").catch(() => "");
  if (pkg) {
    const scripts = Package.catch({ scripts: {} }).parse(JSON.parse(pkg)).scripts;
    const pm = (await exists(path.join(repo, "pnpm-lock.yaml"))) ? "pnpm" : (await exists(path.join(repo, "yarn.lock"))) ? "yarn" : "npm";
    const known: [string, string, boolean][] = [
      ["lint", "Lint", true],
      ["typecheck", "Typecheck", true],
      ["test", "Unit tests", !(scripts.test ?? "").includes("no test specified")],
      ["e2e", "End-to-end tests", true],
      ["build", "Build", false],
    ];
    return known.filter(([script]) => typeof scripts[script] === "string").map(([script, name, on]) => found(name, { command: `${pm} run ${script}`, on }));
  }
  if (await exists(path.join(repo, "Cargo.toml"))) return [found("Clippy", { command: "cargo clippy -- -D warnings" }), found("Cargo test", { command: "cargo test" })];
  if (await exists(path.join(repo, "go.mod"))) return [found("Go vet", { command: "go vet ./..." }), found("Go test", { command: "go test ./..." })];
  const make = await readFile(path.join(repo, "Makefile"), "utf8").catch(() => "");
  return /^test\s*:/m.test(make) ? [found("Tests", { command: "make test" })] : [];
}
