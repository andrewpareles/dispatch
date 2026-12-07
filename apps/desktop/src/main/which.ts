import { accessSync, constants } from "node:fs";
import path from "node:path";

const windows = process.platform === "win32";

/** The names a program has on disk: just its own, or on Windows, with each of PATHEXT's extensions (gh.exe, az.cmd) first. */
function names(program: string): string[] {
  if (!windows) return [program];
  const exts = (process.env.PATHEXT || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
  return [...exts.map((ext) => program + ext.toLowerCase()), program];
}

/** Whether there's a file there the user can run (on Windows, any file: it has no such bit). */
function runnable(file: string): boolean {
  try {
    accessSync(file, windows ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** The first `program` in the folders of `PATH` (a PATH variable's value), or null. */
export function onPath(program: string, PATH: string | undefined): string | null {
  for (const dir of (PATH ?? "").split(path.delimiter).filter(Boolean)) {
    for (const name of names(program)) {
      const file = path.join(dir, name);
      if (runnable(file)) return file;
    }
  }
  return null;
}

/** The first of `files` that's there to run, or null. */
export function firstOf(files: (string | null | undefined)[]): string | null {
  return files.find((file): file is string => !!file && runnable(file)) ?? null;
}
