import type { SupportedStorage } from "@supabase/supabase-js";
import { app, safeStorage } from "electron";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";

const Items = z.record(z.string(), z.string());

/**
 * Where the sign-in is kept between launches: a file in the app's folder, encrypted by the Mac's keychain, or plain
 * where the keychain isn't to be asked (the tests, which run hidden).
 */
export class Session implements SupportedStorage {
  private items: Promise<Map<string, string>> | null = null;
  private queue: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly file: string,
    private readonly encrypted: boolean,
  ) {}

  async getItem(key: string): Promise<string | null> {
    return (await this.all()).get(key) ?? null;
  }

  setItem(key: string, value: string): Promise<void> {
    return this.change((items) => items.set(key, value));
  }

  removeItem(key: string): Promise<void> {
    return this.change((items) => items.delete(key));
  }

  private all(): Promise<Map<string, string>> {
    this.items ??= this.read();
    return this.items;
  }

  /** What's kept; nothing if there's no file, or it can't be read (the keychain's key changed): signed out, then. */
  private async read(): Promise<Map<string, string>> {
    const raw = await readFile(this.file).catch(() => null);
    if (!raw) return new Map();
    try {
      // The keychain's asked once the app's ready.
      await app.whenReady();
      const text = this.encrypted ? (await safeStorage.decryptStringAsync(raw)).result : raw.toString("utf8");
      return new Map(Object.entries(Items.parse(JSON.parse(text))));
    } catch (error) {
      console.error("The sign-in kept couldn't be read; signed out.", { error });
      return new Map();
    }
  }

  /** Written whole, one change at a time: to a file beside it, then moved over it. */
  private change(edit: (items: Map<string, string>) => unknown): Promise<void> {
    const next = this.queue.then(async () => {
      const items = await this.all();
      edit(items);
      const text = JSON.stringify(Object.fromEntries(items));
      await mkdir(path.dirname(this.file), { recursive: true });
      await writeFile(`${this.file}.tmp`, this.encrypted ? await safeStorage.encryptStringAsync(text) : text);
      await rename(`${this.file}.tmp`, this.file);
    });
    this.queue = next.catch(() => undefined);
    return next;
  }
}
