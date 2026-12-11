import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Command } from "cmdk";
import { ChevronLeft, X } from "lucide-react";
import { RadioGroup, Switch } from "radix-ui";
import { useEffect, useState } from "react";
import type { ConnectMethod, ProviderChoice, AiSettings as Settings } from "../../shared/types";
import { api, errorMessage } from "../api";
import { useErrorPopup } from "../ui/ErrorPopups";
import { Picker } from "../Picker";
import { aiSettingsKey as settingsKey } from "../queries";
import { Tip } from "../Tip";
import "./Settings.css";

/** The AI settings, and the one way to change them: every change answers with the new settings. */
function useAiSettingsChange() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: settingsKey, queryFn: api.getAiSettings });
  const change = useMutation({
    mutationFn: (request: () => Promise<Settings>) => request(),
    onSuccess: (next) => client.setQueryData(settingsKey, next),
  });
  useErrorPopup(query.error, "Couldn’t load the AI settings", undefined, "ai-settings");
  useErrorPopup(change.error, "Couldn’t save the change");
  return { settings: query.data, change };
}

/**
 * Settings › Providers: those replies can come from (connected here, found in the environment, or
 * running on this computer), and connecting another, as OpenCode does: any of models.dev's
 * providers, each in its ways of signing in, or any OpenAI-compatible API. While one's being
 * connected, Escape steps back out of it (`onEscapeChange`), not out of Settings.
 */
export function ProviderSettings({
  onUnsavedChange,
  onEscapeChange,
}: {
  onUnsavedChange: (unsaved: boolean) => void;
  /** What Escape does in Settings instead of closing it, while there's that; null once there isn't. */
  onEscapeChange: (escape: (() => void) | null) => void;
}) {
  const { settings, change } = useAiSettingsChange();
  const [connecting, setConnecting] = useState(false);
  if (!settings) return null;
  // With none yet, straight to the list.
  const listing = connecting || settings.providers.length === 0;
  const done = () => {
    setConnecting(false);
    onUnsavedChange(false);
  };
  return (
    <>
      {settings.providers.map((p) => (
        <div key={p.id} className="setting">
          <span className="setting-label">{p.name}</span>
          <span className="provider-how">{p.how}</span>
          <button type="button" className="button" aria-label={`Disconnect ${p.name}`} onClick={() => change.mutateAsync(() => api.disconnectProvider(p.id)).catch(() => {})}>
            Disconnect
          </button>
        </div>
      ))}
      {listing ? (
        <ConnectProvider
          onConnect={(id, method, values) => change.mutateAsync(() => api.connectProvider(id, method, values)).then(done)}
          onCancel={settings.providers.length > 0 ? done : undefined}
          onUnsavedChange={onUnsavedChange}
          onEscapeChange={onEscapeChange}
        />
      ) : (
        <button type="button" className="button connect-another" onClick={() => setConnecting(true)}>
          Connect a provider
        </button>
      )}
    </>
  );
}

interface ConnectProviderProps {
  onConnect: (id: string, method: ConnectMethod, values: Record<string, string>) => Promise<void>;
  /** Back to the providers connected; none with none connected. */
  onCancel?: () => void;
  onUnsavedChange: (unsaved: boolean) => void;
  onEscapeChange: (escape: (() => void) | null) => void;
}

/**
 * The providers to connect, searched, popular ones first, × at the search's right (as Escape) going back to those
 * connected; then the one picked's ways of signing in.
 */
function ConnectProvider({ onConnect, onCancel, onUnsavedChange, onEscapeChange }: ConnectProviderProps) {
  const choices = useQuery({ queryKey: ["provider-choices"], queryFn: api.providerChoices });
  useErrorPopup(choices.error, "Couldn’t load the providers");
  const [chosen, setChosen] = useState<ProviderChoice | null>(null);
  // With none connected, there's nowhere to go back to, and Escape closes Settings; one picked, its form has its own.
  useEffect(() => {
    if (chosen || !onCancel) return;
    onEscapeChange(onCancel);
    return () => onEscapeChange(null);
  }, [chosen, onCancel, onEscapeChange]);
  if (chosen) {
    return (
      <ConnectForm
        key={chosen.id}
        choice={chosen}
        onConnect={(method, values) => onConnect(chosen.id, method, values)}
        onBack={() => {
          setChosen(null);
          onUnsavedChange(false);
        }}
        onUnsavedChange={onUnsavedChange}
        onEscapeChange={onEscapeChange}
      />
    );
  }
  const item = (c: ProviderChoice) => (
    <Command.Item key={c.id} value={c.id} keywords={[c.name]} className="menu-item" onSelect={() => setChosen(c)}>
      <span className="label">{c.name}</span>
    </Command.Item>
  );
  return (
    <div className="connect">
      <Command className="command connect-list" label="Providers">
        <div className="command-search">
          <Command.Input className="command-input" placeholder="Search providers" autoFocus />
          {onCancel && (
            <Tip label="Cancel">
              <button type="button" className="icon-button small" aria-label="Cancel" onClick={onCancel}>
                <X size={12} />
              </button>
            </Tip>
          )}
        </div>
        <Command.List className="command-list">
          {choices.isPending ? <Command.Loading>Loading providers…</Command.Loading> : <Command.Empty className="command-empty">No providers found</Command.Empty>}
          {choices.data && (
            <>
              <Command.Group heading="Coding agents, on your own plan">{choices.data.filter((c) => c.agent).map(item)}</Command.Group>
              <Command.Group heading="Popular">{choices.data.filter((c) => !c.agent && c.popular).map(item)}</Command.Group>
              <Command.Group heading="All providers">{choices.data.filter((c) => !c.agent && !c.popular).map(item)}</Command.Group>
            </>
          )}
        </Command.List>
      </Command>
    </div>
  );
}

interface ConnectFormProps {
  choice: ProviderChoice;
  onConnect: (method: ConnectMethod, values: Record<string, string>) => Promise<void>;
  onBack: () => void;
  onUnsavedChange: (unsaved: boolean) => void;
  onEscapeChange: (escape: (() => void) | null) => void;
}

/**
 * A provider's ways of signing in (when it has more than one), and what the one picked takes; its back button (as Escape)
 * goes back to the list, what was typed dropped.
 */
function ConnectForm({ choice, onConnect, onBack, onUnsavedChange, onEscapeChange }: ConnectFormProps) {
  useEffect(() => {
    onEscapeChange(onBack);
    return () => onEscapeChange(null);
  }, [onBack, onEscapeChange]);
  const [method, setMethod] = useState(choice.methods[0].method);
  const option = choice.methods.find((m) => m.method === method) ?? choice.methods[0];
  // What's typed, by field; a field starts as what was found for it.
  const [typed, setTyped] = useState<Record<string, string>>({});
  const values = Object.fromEntries(option.fields.map((f) => [f.name, typed[f.name] ?? f.value ?? ""]));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useErrorPopup(error, `Couldn’t connect ${choice.name}`);
  const unsaved = Object.values(typed).some((v) => v.trim());
  useEffect(() => onUnsavedChange(unsaved), [unsaved, onUnsavedChange]);
  // Gone (Settings closed, say), nothing of it is unsaved.
  useEffect(() => () => onUnsavedChange(false), [onUnsavedChange]);
  const missing = option.fields.some((f) => !f.optional && !values[f.name].trim());
  return (
    <form
      className="connect"
      aria-label={`Connect ${choice.name}`}
      onSubmit={(e) => {
        e.preventDefault();
        if (missing || busy) return;
        setBusy(true);
        setError(null);
        onConnect(method, values).then(
          () => setTyped({}),
          (err) => {
            setError(errorMessage(err));
            setBusy(false);
          },
        );
      }}
    >
      <div className="connect-head">
        <button type="button" className="icon-button" aria-label="Back to providers" onClick={onBack}>
          <ChevronLeft size={16} />
        </button>
        <span className="connect-title">{choice.name}</span>
      </div>
      {choice.methods.length > 1 && (
        <RadioGroup.Root className="connect-methods" aria-label="Sign in with" value={method} onValueChange={(m) => setMethod(m as ConnectMethod)}>
          {choice.methods.map((m) => (
            <label key={m.method} className="connect-method">
              <RadioGroup.Item className="radio" value={m.method}>
                <RadioGroup.Indicator className="radio-dot" />
              </RadioGroup.Item>
              <span>{m.label}</span>
            </label>
          ))}
        </RadioGroup.Root>
      )}
      {option.note && <p className="connect-note">{option.note}</p>}
      {option.fields.map((f) => (
        <div key={f.name} className="setting">
          <span className="setting-label">
            {f.label}
            {f.optional && <span className="setting-optional"> (optional)</span>}
          </span>
          {f.options && f.options.length > 0 ? (
            <Picker
              label={`${choice.name} ${f.label}`}
              value={values[f.name]}
              options={f.options.map((o) => ({ value: o, label: o }))}
              onChange={(v) => setTyped((all) => ({ ...all, [f.name]: v }))}
            />
          ) : (
            <input
              type={f.secret ? "password" : "text"}
              aria-label={`${choice.name} ${f.label}`}
              placeholder={f.placeholder ?? ""}
              value={values[f.name]}
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => setTyped((all) => ({ ...all, [f.name]: e.target.value }))}
            />
          )}
        </div>
      ))}
      <div className="connect-buttons">
        <button type="submit" className="button primary" aria-label={`Connect ${choice.name}`} disabled={missing || busy}>
          Connect
        </button>
      </div>
    </form>
  );
}

/** In Settings › Configurations: the default model, and whether to ask before commands and edits. */
export function ChatSettings() {
  const { settings, change } = useAiSettingsChange();
  if (!settings) return null;
  return (
    <>
      {settings.models.length === 0 ? (
        <p className="empty">Connect a provider to choose a model</p>
      ) : (
        <div className="setting">
          <span className="setting-label">Default model</span>
          <Picker
            label="Default model"
            value={settings.model ?? ""}
            groups={settings.providers.map((p) => ({
              label: p.name,
              options: settings.models.filter((m) => m.provider === p.id).map((m) => ({ value: m.id, label: m.label })),
            }))}
            onChange={(model) => void change.mutateAsync(() => api.setModel(model)).catch(() => {})}
          />
        </div>
      )}
      <label className="setting setting-switch">
        <span>Ask before running commands or changing files</span>
        <Switch.Root
          className="switch"
          checked={!settings.autoApprove}
          onCheckedChange={(ask) => void change.mutateAsync(() => api.setAutoApprove(!ask)).catch(() => {})}
        >
          <Switch.Thumb className="switch-thumb" />
        </Switch.Root>
      </label>
    </>
  );
}
