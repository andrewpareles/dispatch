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

interface SavedKey {
  /** Base64 of the encrypted key. */
  encrypted: string;
  /** The key's last 4 characters, so it can be shown without decrypting it. */
  hint: string;
}

/**
 * Keys and other secrets, encrypted in a JSON file, by name: a provider's API key by its ID, its
 * other secrets as "<provider>:<field>". Only the main process ever holds them in plain text.
 */
export class Secrets {
  constructor(
    private readonly file: string,
    private readonly encryptor: Encryptor,
  ) {}

  async hints(): Promise<Record<string, string>> {
    return Object.fromEntries(Object.entries(await this.read()).map(([provider, saved]) => [provider, saved.hint]));
  }

  async save(provider: string, key: string): Promise<void> {
    const encrypted = (await this.encryptor.encrypt(key)).toString("base64");
    await writeJson(this.file, { ...(await this.read()), [provider]: { encrypted, hint: key.slice(-4) } });
  }

  /** Clears these, and any whose name starts with one of `prefixes`. */
  async clear(provider: string, prefixes: string[] = []): Promise<void> {
    const keys = await this.read();
    const gone = Object.keys(keys).filter((name) => name === provider || prefixes.some((p) => name.startsWith(p)));
    if (gone.length === 0) return;
    for (const name of gone) delete keys[name];
    await writeJson(this.file, keys);
  }

  async get(provider: string): Promise<string | null> {
    const saved = (await this.read())[provider];
    if (!saved) return null;
    const { result, shouldReEncrypt } = await this.encryptor.decrypt(Buffer.from(saved.encrypted, "base64"));
    if (shouldReEncrypt) await this.save(provider, result);
    return result;
  }

  private async read(): Promise<Record<string, SavedKey>> {
    return (await readJson<Record<string, SavedKey>>(this.file)) ?? {};
  }
}
