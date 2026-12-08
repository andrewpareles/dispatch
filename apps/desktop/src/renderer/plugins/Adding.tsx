import { useQueryClient } from "@tanstack/react-query";
import { Dialog } from "radix-ui";
import { useState } from "react";
import type { ImportableServer, PluginInfo, PluginInput, RegistryServer } from "../../shared/types";
import { api, errorMessage } from "../api";
import { useConfirm } from "../ConfirmDialog";
import { pluginsKey } from "./data";

/** What's asked before a plugin's added: a registry entry's inputs (and a package's command), keys its server wants, or another app's command. */
type Asking =
  | { kind: "add"; server: RegistryServer }
  | { kind: "keys"; plugin: PluginInfo; inputs: PluginInput[]; error?: string }
  | { kind: "import"; server: ImportableServer };

const aborted = (err: unknown) => err instanceof Error && (err.name === "AbortError" || /cancelled/i.test(err.message));

/** Whether another app's server runs here (a command), not on the web. */
export const runsHere = (server: ImportableServer) => !/^https?:\/\//.test(server.where);

/**
 * Adding plugins, wherever they're listed: Connect and Install ask first for what's needed (and show a package's command),
 * then add it; signing in follows, in the browser, if its server asks, or keys are asked for, if it wants them. `busy`: the
 * registry entries' names and other apps' servers' keys being added.
 */
export function useAdding() {
  const client = useQueryClient();
  const confirm = useConfirm();
  const [asking, setAsking] = useState<Asking | null>(null);
  const [busy, setBusy] = useState<ReadonlySet<string>>(() => new Set());
  const mark = (key: string, on: boolean) =>
    setBusy((all) => {
      const next = new Set(all);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  const report = (title: string, err: unknown) => {
    if (!aborted(err)) void confirm({ title, description: errorMessage(err) });
  };

  /** Signs in, in the browser: its row says how it went (signing in, connected, or why it failed). */
  const signIn = (plugin: PluginInfo) => void api.signInPlugin(plugin.id).catch(() => {});

  /** After it's added, or given keys: signs in, if its server asks; asks for keys, if it wants them. */
  const follow = (plugin: PluginInfo) => {
    void client.invalidateQueries({ queryKey: pluginsKey });
    if (plugin.status.state === "sign-in") signIn(plugin);
    else if (plugin.status.state === "keys") setAsking({ kind: "keys", plugin, inputs: plugin.status.inputs, error: plugin.status.error });
  };

  const addFromRegistry = async (server: RegistryServer, values: Record<string, string>) => {
    mark(server.name, true);
    try {
      follow(await api.addPlugin(server.name, values));
    } catch (err) {
      report(`Couldn’t add ${server.title}`, err);
    } finally {
      mark(server.name, false);
    }
  };

  const bringOver = async (server: ImportableServer) => {
    mark(server.key, true);
    try {
      for (const plugin of await api.importServers([server.key])) follow(plugin);
    } catch (err) {
      report(`Couldn’t add ${server.name}`, err);
    } finally {
      mark(server.key, false);
    }
  };

  const answer = (values: Record<string, string>) => {
    const was = asking;
    setAsking(null);
    if (was?.kind === "add") void addFromRegistry(was.server, values);
    else if (was?.kind === "import") void bringOver(was.server);
    else if (was?.kind === "keys") {
      mark(was.plugin.id, true);
      api
        .setPluginKeys(was.plugin.id, values)
        .then(follow, (err: unknown) => report(`Couldn’t connect ${was.plugin.title}`, err))
        .finally(() => mark(was.plugin.id, false));
    }
  };

  return {
    busy,
    /** Connect, or Install: asked first, if anything's needed or it runs a command here. */
    add: (server: RegistryServer) => (server.add === "package" || server.inputs.some((input) => input.required) ? setAsking({ kind: "add", server }) : void addFromRegistry(server, {})),
    /** Another app's server: its command shown first, if it runs one here. */
    bringOver: (server: ImportableServer) => (runsHere(server) ? setAsking({ kind: "import", server }) : void bringOver(server)),
    signIn,
    keys: (plugin: PluginInfo) => plugin.status.state === "keys" && setAsking({ kind: "keys", plugin, inputs: plugin.status.inputs, error: plugin.status.error }),
    dialog: asking && <AddDialog key={asking.kind === "keys" ? asking.plugin.id : asking.kind === "add" ? asking.server.name : asking.server.key} asking={asking} onCancel={() => setAsking(null)} onAnswer={answer} />,
  };
}

/**
 * Before a plugin's added: an alert with what it needs (its keys, as labeled fields, the required first) and, if it runs here,
 * the command it runs. Its button adds it.
 */
function AddDialog({ asking, onCancel, onAnswer }: { asking: Asking; onCancel(): void; onAnswer(values: Record<string, string>): void }) {
  const [values, setValues] = useState<Record<string, string>>({});
  const inputs = [...(asking.kind === "add" ? asking.server.inputs : asking.kind === "keys" ? asking.inputs : [])].sort((a, b) => Number(b.required) - Number(a.required));
  const command = asking.kind === "add" && asking.server.add === "package" ? (asking.server.command ?? "") : asking.kind === "import" ? asking.server.where : null;
  const title = asking.kind === "import" ? asking.server.name : asking.kind === "keys" ? asking.plugin.title : asking.server.title;
  const given = (input: PluginInput) => !!values[input.id]?.trim();
  // A key's asked for: one of them, at least. Else, what's required.
  const ready = asking.kind === "keys" ? inputs.some(given) : inputs.every((input) => !input.required || given(input));
  const words = command
    ? "It runs on your computer, with this command:"
    : asking.kind === "keys"
      ? (asking.error ?? `${title} asks for a key to connect.`)
      : `${title} needs ${inputs.filter((input) => input.required).length === 1 ? "this" : "these"} to connect.`;
  return (
    <Dialog.Root open onOpenChange={(open) => !open && onCancel()}>
      <Dialog.Portal>
        <Dialog.Overlay className="overlay alert-overlay" />
        <Dialog.Content className="alert">
          <Dialog.Title className="alert-title">{command ? `Install ${title}?` : `Connect ${title}`}</Dialog.Title>
          <Dialog.Description className="alert-description">{words}</Dialog.Description>
          <form
            id="plugin-add"
            className="alert-body"
            onSubmit={(event) => {
              event.preventDefault();
              if (ready) onAnswer(values);
            }}
          >
            {command && <pre className="code">{command}</pre>}
            {inputs.map((input, i) => (
              <label key={input.id} className="field">
                <span className="field-name">
                  {input.name}
                  {!input.required && <span className="field-optional"> (optional)</span>}
                </span>
                {input.description && <span className="field-about">{input.description}</span>}
                <input
                  className="input"
                  type={input.secret ? "password" : "text"}
                  aria-label={input.name}
                  autoFocus={i === 0}
                  autoComplete="off"
                  spellCheck={false}
                  value={values[input.id] ?? ""}
                  onChange={(event) => setValues((all) => ({ ...all, [input.id]: event.target.value }))}
                />
              </label>
            ))}
          </form>
          <div className="alert-buttons">
            <button type="button" className="button" onClick={onCancel}>
              Cancel
            </button>
            <button type="submit" form="plugin-add" className="button primary" disabled={!ready} autoFocus={inputs.length === 0}>
              {command ? "Install" : "Connect"}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
