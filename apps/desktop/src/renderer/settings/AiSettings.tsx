import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { Switch } from "radix-ui";
import type { AiSettings as Settings, Provider } from "../../shared/types";
import { api, errorMessage } from "../api";
import { Picker } from "../Picker";
import { aiSettingsKey as settingsKey } from "../queries";
import "./Settings.css";

const PROVIDERS: { id: Provider; label: string; placeholder: string }[] = [
  { id: "anthropic", label: "Anthropic", placeholder: "sk-ant-…" },
  { id: "openai", label: "OpenAI", placeholder: "sk-…" },
];

/** The AI settings, and the one way to change them: every change answers with the new settings. */
function useAiSettingsChange() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: settingsKey, queryFn: api.getAiSettings });
  const change = useMutation({
    mutationFn: (request: () => Promise<Settings>) => request(),
    onSuccess: (next) => client.setQueryData(settingsKey, next),
  });
  return { settings: query.data, change, error: change.error ?? query.error };
}

interface ApiKeySettingsProps {
  /** What's typed in each provider's key field and not saved yet. */
  drafts: Partial<Record<Provider, string>>;
  onDraftChange(provider: Provider, draft: string): void;
}

/** Settings › API keys. */
export function ApiKeySettings({ drafts, onDraftChange }: ApiKeySettingsProps) {
  const { settings, change, error } = useAiSettingsChange();
  if (!settings) return error ? <p className="error">{errorMessage(error)}</p> : null;
  return (
    <>
      {PROVIDERS.map((p) => (
        <ApiKey
          key={p.id}
          label={p.label}
          placeholder={p.placeholder}
          hint={settings.keys[p.id]}
          draft={drafts[p.id] ?? ""}
          onDraftChange={(draft) => onDraftChange(p.id, draft)}
          onSave={(key) => change.mutateAsync(() => api.saveApiKey(p.id, key))}
          onClear={() => change.mutateAsync(() => api.clearApiKey(p.id))}
        />
      ))}
      {error && <p className="error">{errorMessage(error)}</p>}
    </>
  );
}

/** Settings › Chat: the default model, and whether to ask before commands and edits. */
export function ChatSettings() {
  const { settings, change, error } = useAiSettingsChange();
  if (!settings) return error ? <p className="error">{errorMessage(error)}</p> : null;
  return (
    <>
      {settings.models.length === 0 ? (
        <p className="empty">Add an API key to choose a model</p>
      ) : (
        <div className="setting">
          <span className="setting-label">Default model</span>
          <Picker
            label="Default model"
            value={settings.model ?? ""}
            groups={PROVIDERS.filter((p) => settings.keys[p.id]).map((p) => ({
              label: p.label,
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
      {error && <p className="error">{errorMessage(error)}</p>}
    </>
  );
}

interface ApiKeyProps {
  label: string;
  placeholder: string;
  /** The saved key's last 4 characters, if there is one. */
  hint: string | undefined;
  /** What's typed in the field, not saved yet. */
  draft: string;
  onDraftChange(draft: string): void;
  onSave(key: string): Promise<unknown>;
  onClear(): Promise<unknown>;
}

/** A saved key shows only its hint and can be cleared; otherwise there's a field to paste one. */
function ApiKey({ label, placeholder, hint, draft, onDraftChange, onSave, onClear }: ApiKeyProps) {
  return (
    <form
      className="setting"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(draft).then(() => onDraftChange(""), () => {});
      }}
    >
      <span className="setting-label">{label}</span>
      {hint ? (
        <>
          <span className="key-hint">••••{hint}</span>
          <button type="button" className="button" aria-label={`Clear ${label} key`} onClick={() => onClear().catch(() => {})}>
            Clear
          </button>
        </>
      ) : (
        <>
          <input
            type="password"
            aria-label={`${label} API key`}
            placeholder={placeholder}
            value={draft}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => onDraftChange(e.target.value)}
          />
          {/* Kept in place while there's nothing to cancel, so the field doesn't change width. */}
          <button
            type="button"
            className={clsx("button", !draft.trim() && "invisible")}
            aria-label={`Cancel ${label} key`}
            onClick={() => onDraftChange("")}
          >
            Cancel
          </button>
          <button type="submit" className="button" aria-label={`Save ${label} key`} disabled={!draft.trim()}>
            Save
          </button>
        </>
      )}
    </form>
  );
}
