import { serialized } from "./layout";
import type { Encryptor } from "./secrets";
import { readJson, writeJson } from "./store";

/** Project id -> variable name -> its value, encrypted, in base64. */
type Saved = Record<string, Record<string, string>>;

export const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/**
 * Environment variables the user typed in when an agent asked for them, per project: set for
 * the commands its agents run, and never shown to the agents or the page. Encrypted on disk.
 */
export class EnvVars {
  constructor(
    private readonly file: string,
    private readonly encryptor: Encryptor,
  ) {}

  async names(projectId: string): Promise<string[]> {
    return Object.keys((await this.read())[projectId] ?? {}).sort();
  }

  async set(projectId: string, name: string, value: string): Promise<void> {
    if (!ENV_NAME.test(name)) throw new Error("That isn’t a variable name.");
    const encrypted = (await this.encryptor.encrypt(value)).toString("base64");
    await serialized(async () => {
      const saved = await this.read();
      saved[projectId] = { ...saved[projectId], [name]: encrypted };
      await writeJson(this.file, saved);
    });
  }

  async remove(projectId: string, name: string): Promise<void> {
    await serialized(async () => {
      const saved = await this.read();
      if (!saved[projectId]?.[name]) return;
      delete saved[projectId][name];
      await writeJson(this.file, saved);
    });
  }

  /** The values, for the environment of the project's agents' commands. */
  async values(projectId: string): Promise<Record<string, string>> {
    const entries = Object.entries((await this.read())[projectId] ?? {});
    const values = await Promise.all(
      entries.map(async ([name, encrypted]) => [name, (await this.encryptor.decrypt(Buffer.from(encrypted, "base64"))).result] as const),
    );
    return Object.fromEntries(values);
  }

  private async read(): Promise<Saved> {
    return (await readJson<Saved>(this.file)) ?? {};
  }
}

/** `output` with each value in its strings replaced by its variable's name, so command output doesn't show them to the agent. */
export function redact<T>(output: T, env: Record<string, string>): T {
  const secrets = Object.entries(env).filter(([, value]) => value.length >= 4);
  if (secrets.length === 0) return output;
  const hide = (text: string) => secrets.reduce((s, [name, value]) => s.split(value).join(`[${name}]`), text);
  return JSON.parse(JSON.stringify(output), (_key, value: unknown) => (typeof value === "string" ? hide(value) : value)) as T;
}
