import { serialized } from "./layout";
import type { Encryptor } from "./secrets";
import { readJson, writeJson } from "./store";

/** Project id -> variable name -> its value, encrypted, in base64. */
type Saved = Record<string, Record<string, string>>;

export const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** Typed in when an agent asked for them: set for the commands the project's agents run, never shown to the agents or the page. */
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
    await this.edit((saved) => {
      saved[projectId] = { ...saved[projectId], [name]: encrypted };
    });
  }

  remove(projectId: string, name: string): Promise<void> {
    return this.edit((saved) => {
      delete saved[projectId]?.[name];
    });
  }

  async values(projectId: string): Promise<Record<string, string>> {
    const decrypt = async ([name, encrypted]: [string, string]): Promise<[string, string]> => {
      return [name, (await this.encryptor.decrypt(Buffer.from(encrypted, "base64"))).result];
    };
    return Object.fromEntries(await Promise.all(Object.entries((await this.read())[projectId] ?? {}).map(decrypt)));
  }

  private async read(): Promise<Saved> {
    return (await readJson<Saved>(this.file)) ?? {};
  }

  private edit(change: (saved: Saved) => void): Promise<void> {
    return serialized(async () => {
      const saved = await this.read();
      change(saved);
      await writeJson(this.file, saved);
    });
  }
}

/** Each value in `output`'s strings replaced by its variable's name, so command output doesn't show them to the agent. */
export function redact<T extends object>(output: T, env: Record<string, string>): T {
  const secrets = Object.entries(env).filter(([, value]) => value.length >= 4);
  if (secrets.length === 0) return output;
  const hide = (value: unknown): void => {
    if (typeof value !== "object" || value === null) return;
    for (const [key, item] of Object.entries(value)) {
      if (typeof item === "string") Reflect.set(value, key, secrets.reduce((text, [name, secret]) => text.split(secret).join(`[${name}]`), item));
      else hide(item);
    }
  };
  const copy = structuredClone(output);
  hide(copy);
  return copy;
}
