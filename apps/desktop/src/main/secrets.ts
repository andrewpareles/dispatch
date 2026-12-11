import { safeStorage } from "electron";
import { readJson, writeJson } from "./store";

/** Turns a key into bytes that are safe to keep on disk, and back. */
export interface Encryptor {
  encrypt: (plainText: string) => Promise<Buffer>;
  /** `shouldReEncrypt` is set when the OS key changed; the value should then be saved again. */
  decrypt: (encrypted: Buffer) => Promise<{ result: string; shouldReEncrypt: boolean }>;
}

/** Electron safeStorage: the macOS Keychain, Windows DPAPI or the Linux secret store. */
export const safeStorageEncryptor: Encryptor = {
  async encrypt(plainText) {
    if (!(await safeStorage.isAsyncEncryptionAvailable())) throw new Error("This system can't encrypt the key.");
    return safeStorage.encryptStringAsync(plainText);
  },
  decrypt: (encrypted) => safeStorage.decryptStringAsync(encrypted),
};

/** Not encryption. For automated runs, since the first safeStorage call can raise a Keychain prompt. */
export const fakeEncryptor: Encryptor = {
  encrypt: async (plainText) => Buffer.from(plainText),
  decrypt: async (encrypted) => ({ result: encrypted.toString(), shouldReEncrypt: false }),
};

/** A secret as it's kept: base64 of it encrypted, and its last 4 characters, so it can be shown without decrypting it. */
interface SavedKey {
  encrypted: string;
  hint: string;
}

/**
 * Keys and other secrets, encrypted in a JSON file, by name: a provider's API key by its ID, its other secrets as
 * "<provider>:<field>". Only the main process ever holds them in plain text.
 */
export class Secrets {
  constructor(
    private readonly file: string,
    private readonly encryptor: Encryptor,
  ) {}

  private async read(): Promise<Map<string, SavedKey>> {
    return new Map(Object.entries((await readJson<Record<string, SavedKey>>(this.file)) ?? {}));
  }

  private write(keys: Map<string, SavedKey>): Promise<void> {
    return writeJson(this.file, Object.fromEntries(keys));
  }

  async hints(): Promise<Record<string, string>> {
    return Object.fromEntries([...(await this.read())].map(([name, saved]) => [name, saved.hint]));
  }

  async save(name: string, value: string): Promise<void> {
    const encrypted = (await this.encryptor.encrypt(value)).toString("base64");
    await this.write((await this.read()).set(name, { encrypted, hint: value.slice(-4) }));
  }

  /** Clears `name`, and any whose name starts with one of `prefixes`. */
  async clear(name: string, prefixes: string[] = []): Promise<void> {
    const keys = await this.read();
    const gone = [...keys.keys()].filter((key) => key === name || prefixes.some((p) => key.startsWith(p)));
    if (gone.length === 0) return;
    for (const key of gone) keys.delete(key);
    await this.write(keys);
  }

  async get(name: string): Promise<string | null> {
    const saved = (await this.read()).get(name);
    if (!saved) return null;
    const { result, shouldReEncrypt } = await this.encryptor.decrypt(Buffer.from(saved.encrypted, "base64"));
    if (shouldReEncrypt) await this.save(name, result);
    return result;
  }
}
