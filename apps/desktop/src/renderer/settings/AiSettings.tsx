import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Switch } from "radix-ui";
import { useState } from "react";
import type { AiSettings as Settings, Provider } from "../../shared/types";
import { api, errorMessage } from "../api";
import { Picker } from "../Picker";
import { aiSettingsKey as settingsKey } from "../queries";
import "./AiSettings.css";

const PROVIDERS: { id: Provider; label: string; placeholder: string }[] = [
  { id: "anthropic", label: "Anthropic", placeholder: "sk-ant-…" },
  { id: "openai", label: "OpenAI", placeholder: "sk-…" },
];

/** The API keys and Chat sections of Settings. */
export function AiSettings() {
  const client = useQueryClient();
  const query = useQuery({ queryKey: settingsKey, queryFn: api.getAiSettings });
  // Every change answers with the new settings.
  const change = useMutation({
    mutationFn: (request: () => Promise<Settings>) => request(),
    onSuccess: (next) => client.setQueryData(settingsKey, next),
  });
  const settings = query.data;
  const error = change.error ?? query.error;

  if (!settings) return error ? <p className="error">{errorMessage(error)}</p> : null;

  return (
    <>
      <section className="modal-section ai-settings">
        <h3>API keys</h3>
        {PROVIDERS.map((p) => (
          <ApiKey
            key={p.id}
            label={p.label}
            placeholder={p.placeholder}
            hint={settings.keys[p.id]}
            onSave={(key) => change.mutateAsync(() => api.saveApiKey(p.id, key))}
            onClear={() => change.mutateAsync(() => api.clearApiKey(p.id))}
          />
        ))}
        {error && <p className="error">{errorMessage(error)}</p>}
      </section>
      <section className="modal-section ai-settings">
        <h3>Chat</h3>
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
      </section>
    </>
  );
}

interface ApiKeyProps {
  label: string;
  placeholder: string;
  /** The saved key's last 4 characters, if there is one. */
  hint: string | undefined;
  onSave(key: string): Promise<unknown>;
  onClear(): Promise<unknown>;
}

/** A saved key shows only its hint and can be cleared; otherwise there's a field to paste one. */
function ApiKey({ label, placeholder, hint, onSave, onClear }: ApiKeyProps) {
  const [draft, setDraft] = useState("");
  return (
    <form
      className="setting"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(draft).then(() => setDraft(""), () => {});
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
            onChange={(e) => setDraft(e.target.value)}
          />
          <button type="submit" className="button" aria-label={`Save ${label} key`} disabled={!draft.trim()}>
            Save
          </button>
        </>
      )}
    </form>
  );
}
