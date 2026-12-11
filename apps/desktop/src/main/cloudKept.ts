import { readFileSync, rmSync } from "node:fs";
import path from "node:path";
import type { Team } from "../shared/types";
import { writeJson } from "./store";

/**
 * What the cloud last said (cloud.json): who's signed in, their teams, the team's names and its members' shared tasks. Read
 * as the app starts, before its window, it's what the board first shows, till the cloud's reached and says again: so nothing
 * on it changes as it is (whose a task is, the team switcher, a teammate's tasks), unless the cloud has changed.
 */
export interface Kept<Row> {
  account: string;
  me: { id: string; name: string };
  teams: Team[];
  current: string | null;
  names: [string, string][];
  others: Row[];
  projects: [string, string][];
}

const file = (dir: string) => path.join(dir, "cloud.json");

/** As it was kept; null with none (never signed in here, or signed out since), or one not as it's written. */
export function readKept<Row extends { id: string }>(dir: string): Kept<Row> | null {
  try {
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the app's own file, as keep wrote it (checked just below)
    const read = JSON.parse(readFileSync(file(dir), "utf8")) as Partial<Kept<Row>> | null;
    if (!read?.account || !read.me?.id || !Array.isArray(read.teams) || !Array.isArray(read.names) || !Array.isArray(read.others) || !Array.isArray(read.projects)) return null;
    return { account: read.account, me: read.me, teams: read.teams, current: read.current ?? null, names: read.names, others: read.others, projects: read.projects };
  } catch {
    return null;
  }
}

export const keep = <Row>(dir: string, kept: Kept<Row>): Promise<void> => writeJson(file(dir), kept);

/** Signed out: nothing kept for next time. */
export const forgetKept = (dir: string): void => rmSync(file(dir), { force: true });
