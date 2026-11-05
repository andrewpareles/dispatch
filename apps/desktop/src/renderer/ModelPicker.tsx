import { KeyRound, Sparkles } from "lucide-react";
import type { Provider } from "../shared/types";
import { Picker } from "./Picker";
import { useAiSettings } from "./queries";

const PROVIDER_NAMES: Record<Provider, string> = { anthropic: "Anthropic", openai: "OpenAI" };

interface ModelPickerProps {
  /** A chat's own model; the default model when unset. */
  value?: string;
  onChange(model: string): void;
  onOpenSettings(): void;
}

/** The model replies come from, in a composer. With no API key yet, a way to Settings instead. */
export function ModelPicker({ value, onChange, onOpenSettings }: ModelPickerProps) {
  const settings = useAiSettings();
  if (!settings) return null;
  if (settings.models.length === 0) {
    return (
      <button type="button" className="pill" onClick={onOpenSettings}>
        <KeyRound size={14} />
        Add API key
      </button>
    );
  }
  // A model whose key has been cleared falls back to the default, as its replies do.
  const current = settings.models.some((m) => m.id === value) ? value : settings.model;
  const providers = [...new Set(settings.models.map((m) => m.provider))];
  return (
    <Picker
      label="Model"
      icon={<Sparkles size={14} />}
      value={current ?? ""}
      groups={providers.map((provider) => ({
        label: PROVIDER_NAMES[provider],
        options: settings.models.filter((m) => m.provider === provider).map((m) => ({ value: m.id, label: m.label })),
      }))}
      onChange={onChange}
    />
  );
}
